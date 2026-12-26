// The chain every flow file is written with (FLOWS.md). A flow file reads like the flow:
//
//   module.exports = flow("AZA order → Globex (test)", { partner: "aza", message: "ORDER", test: true })
//     .start(hook("orders", ["create", "update"], "status = 'released'"), readOrder)
//     .map(toGlobexOrder)
//     .end(post({ test: "mock:globex-orders", live: "https://api.globex.example/orders", credentials: "globex" }))
//     .tests(tests)
//
// The steps (readOrder, toGlobexOrder, …) are plain functions in the flow file, (input, ctx) → output.
//   .start(trigger, read?)   when the flow starts (http, hook), and read(input, ctx) → what map gets.
//                            Without read: the body (http) or the record (hook), as it is.
//   .map(fn?)                → what end gets. Without map: the input, as it is. fn: a function in the flow file,
//                            or mapping("<name>", { version: n }): a mapping of the Mappings page.
//   .validate(rules?)        checks map's output before end: "xrechnung", "en16931", "peppol-order" (official
//                            Schematron rules, lib/schematron.js), or a function fn(output, ctx) that calls
//                            ctx.reject(…). An error → 422 with the findings: end never sends an invalid document.
//   .end(send, answer?)      send(output, ctx): post(…) to a system, or reply() to the caller. answer(res, ctx):
//                            turns what send returned into the caller's answer. Without answer: send's result.
//   .error(fn?)              fn(err, ctx) → the caller's answer when a step throws. Without: JSON.
//   .tests(fn?)              fn() → [{ name, request | record, answer }] (the whole flow) or
//                            [{ name, step: someFunction, input, output }] (one step)
// The platform (lib/flows.js) does the rest: routes, tokens, the message monitor, mocks.
// Plain JS, no P1 globals: it runs in P1 and in node (tests/flows.cjs).

// An error with an HTTP status for the caller: ctx.reject(400, "…") throws one
class FlowError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

// ---- the chain ----

function flow(name, info) {
  const def = { name, info: Object.assign({}, info || {}), trigger: null, read: null, map: null, validate: null, end: null, answer: null, error: null, tests: null }
  const chain = {
    def,
    start(trigger, read) { def.trigger = trigger; def.read = read || null; return chain },
    map(fn) { def.map = fn || null; return chain },
    validate(rules) { def.validate = rules || null; return chain },
    end(send, answer) { def.end = send; def.answer = answer || null; return chain },
    error(fn) { def.error = fn || null; return chain },
    tests(fn) { def.tests = fn || null; return chain },
  }
  return chain
}

// ---- triggers: when a flow starts ----

// A partner (or our ERP) calls us: http("POST", "/api/flows/aza/proact-globex", { auth: "AZA" }).
// auth: "none" (test flows only) or a role's name (Roles page): the caller sends one of its tokens.
// The path must be the file's path: flows/aza/proact-globex.flow.js → /api/flows/aza/proact-globex.
function http(method, path, opts) {
  return { kind: "http", method, path, auth: (opts || {}).auth }
}

// A record is saved: hook("orders", ["create", "update"], "status = 'released'"). The filter (PocketBase syntax) is
// checked by the database; the flow runs after the save, once per record (a delivered message stops a resend).
function hook(collection, events, filter) {
  return { kind: "hook", collection, events: [].concat(events || []), filter: filter || "" }
}

// ---- a mapping from the Mappings page ----

// .map(mapping("ORDERS_ACME2GLOBEX", { version: 3 })): the mapping's rules (saved on the Mappings page, in the
// database) turn the source text (XML or JSON) into EDIFACT. The version is pinned here, so the flow file says what
// runs: a new version on the Mappings page goes live only when the flow names it. Bad input → 422 with the
// mapping's errors. Options: syntax (UNOA/UNOB/UNOC, default UNOC), envelope (UNB/UNZ), newlines.
// Runs only on the instance (the mapping is in the database): node tests/flows.cjs skips its tests.
function mapping(name, opts) {
  const o = Object.assign({}, opts || {})
  const map = function mapping(input, ctx) { return ctx.convert(name, input, o) }
  map.mapping = { name, version: o.version }
  return map
}

// ---- ends: where the output goes ----

// Post the output to a system: post({ test: "mock:globex", live: "https://…", credentials: "globex" }). While the flow is
// a test, the test URL (a mock: nothing leaves the instance); credentials: a NAME, never the key.
// → the system's answer { status, contentType, body }
function post(target) {
  const send = function post(output, ctx) {
    return ctx.http.post(ctx.test ? target.test : target.live, output, {
      contentType: typeof output === "string" ? "text/plain" : "application/json",
      credentials: ctx.test ? undefined : target.credentials,
    })
  }
  send.target = target
  return send
}

// Answer the caller with the output itself: reply({ contentType: "application/json" })
function reply(opts) {
  const o = opts || {}
  const send = function reply(output) {
    return { status: o.status || 200, contentType: o.contentType, body: output }
  }
  send.reply = true
  return send
}

// ---- the platform's checks: what's wrong with a flow ([] = fine) ----

function check(def) {
  const p = []
  if (!def.name) p.push('the flow needs a name: flow("AZA order → Globex", { … })')
  if (!def.info.partner) p.push("the flow needs a partner: flow(name, { partner: \"aza\" })")
  const t = def.trigger
  if (!t) p.push("start(trigger) is missing: .start(http(…)) or .start(hook(…))")
  else if (t.kind === "http") {
    if (!["POST", "PUT"].includes(t.method)) p.push("http(method, …): POST or PUT")
    if (!/^\/api\/flows\/[a-z0-9-]+\/[a-z0-9-]+$/.test(String(t.path || ""))) p.push('http(…, path): "/api/flows/<partner>/<name>", the file\'s path')
    if (!t.auth) p.push('http(…, { auth }): "none" or a role\'s name')
    if (t.auth === "none" && !def.info.test) p.push('auth "none" only in a test flow ({ test: true })')
  } else if (t.kind === "hook") {
    if (!/^[a-z][a-z0-9_]*$/.test(String(t.collection || ""))) p.push('hook(collection, …): a table\'s name, e.g. "orders"')
    if (t.collection === "messages") p.push("hook(\"messages\"): not allowed (a flow saves messages: it would start itself)")
    if (!t.events.length || t.events.some((x) => !["create", "update"].includes(x))) p.push('hook(…, events): "create", "update" or ["create", "update"]')
  } else p.push("start(trigger): http(…) or hook(…)")
  const m = def.map && def.map.mapping
  if (m && !m.name) p.push('mapping(name, …): the mapping\'s name, as on the Mappings page')
  if (m && !(Number.isInteger(m.version) && m.version > 0)) p.push('mapping("' + m.name + '", { version: n }): pin the version')
  if (def.validate !== null && typeof def.validate !== "function" && typeof def.validate !== "string") p.push('validate(rules): a rule set\'s name, e.g. "xrechnung", or a function')
  if (typeof def.end !== "function") p.push("end(send) is missing: .end(post({ … })) or .end(reply())")
  for (const k of ["read", "map", "answer", "error", "tests"]) {
    if (def[k] !== null && typeof def[k] !== "function") p.push(k + " must be a function")
  }
  return p
}

// what the flow's column (Partners page) writes for the end: "mock:globex (test; live: https://…)" or "the caller (reply)"
function endLabel(def) {
  const t = def.end && def.end.target
  if (t) return def.info.test ? t.test + " (test; live: " + t.live + ")" : t.live
  return def.end && def.end.reply ? "the caller: reply()" : (def.end && def.end.name) || "?"
}

module.exports = { flow, http, hook, mapping, post, reply, check, endLabel, FlowError }
