// Flows as code (FLOWS.md): every pb_hooks/flows/<partner>/<name>.flow.js exports one chain made with lib/flow.js:
// flow(…).start(…).map(…).end(…). This file is the platform's side: it finds the flows, refuses a broken one, and
// runs it. A flow's id is its path without .flow.js, e.g. "aza/echo";
// its URL is /api/flows/<id>.
//
// One call (trigger http): the auth (trigger.http.auth) → the message saved (input, status received) →
//   read(req) → map(input) → output saved → validate(output) → end(output) → answer(res) → the caller's answer (nothing → 202 and
//   the message id) → the message saved (response = the last ctx.http answer; status delivered, or failed when
//   that answer was 4xx/5xx). A step throws → error(err) gives the answer, the message is failed with the error.
// One run (trigger hook): a record of trigger.hook.collection is saved (event create / update) → it matches
//   trigger.hook.filter (the database checks it) → not sent yet (a delivered message for this flow and record)
//   → the message saved (input = the record as JSON, direction outbound) → start(record) → … as above, but there
//   is no caller: the answer is only logged. Runs after the save, so a failing flow never undoes it.
// Route handlers can't see variables outside them (P1 runs them in other VMs): each call loads the flow again
// (require caches it; PH keeps the cache until a restart: deploy with --restart after a flow change).
// No P1 globals at the top: tests/flows.cjs requires this file in node.
const inP1 = typeof __hooks !== "undefined"
const root = () => `${__hooks}/flows`
const lib = (name) => require(inP1 ? `${__hooks}/lib/${name}` : `./${name}`)
const { check, FlowError } = lib("flow.js")
const ID = /^[a-z0-9-]+(\/[a-z0-9-]+)*$/
const MAX_BYTES = 10 * 1024 * 1024
const asText = (v) => (typeof v === "string" ? v : JSON.stringify(v))
// A step may return a promise (mapping(): its last step is a wasm module, async only in P1). Then the run waits
// for it; otherwise everything stays synchronous (the debugger's dry run works only for handlers that aren't async).
const isPromise = (v) => v != null && typeof v.then === "function"
const then = (v, f) => (isPromise(v) ? v.then(f) : f(v))

// every flow id, e.g. ["aza/echo"]
function list() {
  const ids = []
  const walk = (dir, prefix) => {
    let entries = []
    try { entries = $os.readDir(dir) } catch (_) { return }
    for (const d of entries) {
      const name = d.name()
      if (d.isDir()) walk(dir + "/" + name, prefix + name + "/")
      else if (name.endsWith(".flow.js")) ids.push(prefix + name.slice(0, -".flow.js".length))
    }
  }
  walk(root(), "")
  return ids.filter((id) => ID.test(id))
}

// the flow `id`: { def, info, trigger } or { error }. A broken flow is refused, with what's wrong.
function load(id, requireFn) {
  if (!ID.test(String(id || ""))) return { error: "No such flow." }
  let C = null
  try { C = (requireFn || require)(inP1 ? `${root()}/${id}.flow.js` : id) } catch (err) {
    if (/no such file|not found|cannot find/i.test(String(err))) return { error: "No such flow." }
    return { error: "The flow file doesn't load: " + String((err && err.message) || err) }
  }
  const def = C && C.def
  if (!def) return { error: "The file must export a flow: module.exports = flow(…).start(…).map(…).end(…)" }
  const problems = check(def)
  const sets = lib("schematron.js").SETS
  if (typeof def.validate === "string" && !sets[def.validate]) problems.push('validate("' + def.validate + '"): the rule sets are ' + Object.keys(sets).join(", "))
  const path = "/api/flows/" + id
  if (def.trigger && def.trigger.kind === "http" && def.trigger.path !== path) problems.push("http(…, path) is " + def.trigger.path + ", but the file says " + path)
  if (problems.length) return { error: "The flow is broken: " + problems.join("; "), info: def.info }
  return { def, info: Object.assign({ name: def.name }, def.info), trigger: def.trigger }
}

// a file extension from a Content-Type, else from the text itself
function extOf(contentType, text) {
  const ct = String(contentType || "").toLowerCase()
  if (ct.includes("json")) return "json"
  if (ct.includes("xml")) return "xml"
  if (ct.includes("csv")) return "csv"
  if (ct.includes("edifact")) return "edi"
  if (ct.includes("x12")) return "x12"
  const t = String(text || "").trim()
  if (/^[{[]/.test(t)) return "json"
  if (t.startsWith("<")) return "xml"
  if (/^UN[AB]/.test(t)) return "edi"
  if (/^ISA/.test(t)) return "x12"
  return "txt"
}

// What the steps get as `ctx` (FLOWS.md):
//   ctx.messageId, ctx.test, ctx.role     the message's id, whether it's a test flow, the caller's role ("" = none)
//   ctx.log(text)                         a line in the P1 logs
//   ctx.reject(status, text)              throws: the caller gets that status (via error())
//   ctx.xml(text) / ctx.xml.escape(v)     read XML (lib/xml.js) / write a value into XML
//   ctx.http.post(url, body, opts?)       → { status, contentType, body (text) }; also put(), get(url, opts?)
//       body: text, or an object (sent as JSON). opts: { contentType, headers, credentials (a name), timeout (s) }
//       "mock:<name>": answered by lib/mocks/<name>.js, nothing leaves the instance. The last answer is the
//       message's "response" in the monitor.
//   ctx.convert(mapping, text, { version, syntax?, envelope?, newlines? })   → the document (a promise): EDIFACT text,
//       or XML / JSON text when the mapping's destination is a schema; a mapping
//       of the Mappings page (lib/convert.js). mapping() in lib/flow.js calls it. Errors → 422.
//   ctx.validate(rules, text)             → a promise of { valid, errors, warnings, … }: the official rule set
//       (xrechnung, en16931, peppol-order; lib/schematron.js) on the XML text. Errors → 422 with the findings;
//       warnings only logged. .validate("<set>") in the chain calls it.
function makeCtx(o) {
  const ctx = {
    messageId: o.messageId || "", test: !!o.test, role: o.role || "", trigger: o.trigger || "http", lastResponse: null,
    log: (text) => { if (inP1 && !o.quiet) $app.logger().info("Flow " + o.who + ": " + text) },
    reject: (status, text) => { throw new FlowError(status, text) },
  }
  ctx.xml = (text) => lib("xml.js").parse(text)
  ctx.xml.escape = (v) => lib("xml.js").escape(v)
  const send = (method, url, body, opt) => {
    opt = opt || {}
    const json = body != null && typeof body !== "string"
    const req = {
      method, url: String(url || ""), body: body == null ? "" : asText(body),
      headers: Object.assign({}, opt.headers || {}, { "Content-Type": opt.contentType || (json ? "application/json" : "text/plain") }),
    }
    const mock = /^mock:([a-z0-9-]+)$/.exec(req.url)
    let res
    if (mock) {
      res = lib("mocks/" + mock[1] + ".js")(req)
      res = { status: res.status || 200, contentType: res.contentType || "", body: asText(res.body == null ? "" : res.body) }
    } else {
      if (!/^https:\/\//.test(req.url)) throw new Error("ctx.http: the URL must start with https:// (or mock:)")
      if (opt.credentials) throw new Error("ctx.http: credentials \"" + opt.credentials + "\" can't be used yet (the credentials table isn't built)")
      if (!inP1) throw new Error("ctx.http: no real calls in local tests (use a mock: URL)")
      const r = $http.send({ url: req.url, method, body: req.body, headers: req.headers, timeout: opt.timeout || 20 })
      const ct = (r.headers && (r.headers["Content-Type"] || r.headers["content-type"])) || []
      res = { status: r.statusCode, contentType: ct[0] || "", body: toString(r.body) }
    }
    ctx.log(method + " " + req.url + " → " + res.status)
    ctx.lastResponse = res
    return res
  }
  ctx.convert = (name, input, opt) => {
    opt = opt || {}
    if (!inP1) throw Object.assign(new Error("mapping(): runs only on the instance (the Partners page runs this test, in the flow's column)"), { skip: true })
    const conv = lib("convert.js")
    let mapping
    try { mapping = conv.mapping({ name }, opt.version) } catch (_) {
      throw new FlowError(500, "no mapping \"" + name + "\" version " + opt.version + " on the Mappings page")
    }
    const text = typeof input === "string" ? input : JSON.stringify(input)
    return conv.run({ text, mapping, syntax: opt.syntax, envelope: opt.envelope, newlines: opt.newlines, runDate: o.runDate }).then((r) => {
      ctx.log("mapping " + name + " v" + mapping.version + " → " + (r.ok ? r.segments + (r.format === "edifact" ? " segments" : " records, " + r.format) : "errors"))
      if (!r.ok) throw new FlowError(422, "mapping " + name + " v" + mapping.version + ": " + r.errors.map((x) => (x.target ? x.target + ": " : "") + x.message).join("; "))
      return r.output
    })
  }
  ctx.validate = (rules, text) => {
    if (!inP1) throw Object.assign(new Error("validate(): runs only on the instance (the Partners page runs this test, in the flow's column)"), { skip: true })
    const xml = typeof text === "string" ? text : JSON.stringify(text)
    const fail = (why) => { throw new FlowError(422, "validation " + rules + ": " + why) }
    return lib("schematron.js").validate(xml, rules).then((r) => {
      ctx.log("validation " + rules + " → " + r.errors.length + " errors, " + r.warnings.length + " warnings, " + r.ms + " ms")
      for (const w of r.warnings) ctx.log("validation warning " + w.id + ": " + w.text)
      if (!r.valid) fail(r.errors.length + " error" + (r.errors.length > 1 ? "s" : "") + ": " + r.errors.slice(0, 10).map((x) => x.id + ": " + String(x.text || "").slice(0, 200)).join("; ") + (r.errors.length > 10 ? "; …" : ""))
      return r
    }, (err) => {
      const why = String((err && err.message) || err)
      if (err && err.code === "bad_xml") fail("the output isn't well-formed XML: " + why)
      // our side, not the document: 503, and nothing is sent
      throw new FlowError(503, "validation " + rules + ": the rules didn't run: " + why)
    })
  }
  ctx.http = {
    post: (url, body, opt) => send("POST", url, body, opt),
    put: (url, body, opt) => send("PUT", url, body, opt),
    get: (url, opt) => send("GET", url, null, opt),
  }
  return ctx
}

// an answer from end() / error(): { status, contentType, body (text) }; nothing → null (a receipt)
function answerOf(a, fallbackType) {
  if (a == null) return null
  if (typeof a !== "object" || (a.status === undefined && a.body === undefined)) a = { body: a }
  const json = a.body != null && typeof a.body !== "string"
  return {
    status: a.status || 200,
    contentType: a.contentType || (json ? "application/json" : fallbackType || "text/plain"),
    body: a.body == null ? "" : asText(a.body),
  }
}

// start → map → validate → end (→ error): one run, without P1 (the route, the hook and the tests use it).
// → { output, answer, response, error }, or a promise of it when a step returned a promise
function run(def, req, ctx) {
  let output = null
  const steps = () =>
    then(def.read ? def.read(req, ctx) : ctx.trigger === "hook" ? req : req.body, (input) =>
      then(def.map ? def.map(input, ctx) : input, (out) => {
        output = out == null ? "" : asText(out)
        const checked = typeof def.validate === "string" ? ctx.validate(def.validate, output) : def.validate ? def.validate(out, ctx) : null
        return then(checked, () =>
          then(def.end(out, ctx), (res) =>
            then(def.answer ? def.answer(res, ctx) : res, (a) => ({ output, answer: answerOf(a, req && req.contentType), response: ctx.lastResponse, error: null }))))
      }))
  const failed = (err) => {
    let answer = null
    try { answer = answerOf(def.error ? def.error(err, ctx) : defaultError(err, ctx)) } catch (e2) {
      answer = answerOf({ status: 500, body: { status: 500, message: "error() failed: " + String(e2 && e2.message), id: ctx.messageId } })
    }
    return { output, answer: answer || answerOf({ status: (err && err.status) || 500, body: { message: String(err && err.message) } }), response: ctx.lastResponse, error: err }
  }
  let r
  try { r = steps() } catch (err) { return failed(err) }
  return isPromise(r) ? r.then(null, failed) : r
}

// the caller's answer when a step throws and the flow has no error(): JSON { status, message, id }
function defaultError(err, ctx) {
  const status = (err && err.status) || 500
  return { status, contentType: "application/json", body: { status, message: String((err && err.message) || err), id: ctx.messageId } }
}

// The flow's tests (node tests/flows.cjs and the Partners page): [{ name, ok, got, want }]
//   { name, request: { body, contentType? }, answer: { status?, contentType?, body? } }   the whole flow (mocks only)
//   { name, record: { … }, answer: { … } }                                                  the same, trigger hook
//   { name, step: someFunction, input, output }                                             one step (any function)
//   → [{ name, ok, skipped?, got, want }], or a promise of it when a test waits (mapping())
// Tests run with a fixed date (2026-01-01), so a mapping's runDate gives the same output every day.
function runTests(def, id) {
  const results = ((def.tests && def.tests()) || []).map((t) => {
    const ctx = makeCtx({ who: id + " (test)", messageId: "test", test: true, quiet: true, trigger: def.trigger.kind, runDate: "2026-01-01T12:00:00Z" })
    const want = asText(t.step ? t.output : t.answer || {})
    const failed = (err) => (err && err.skip
      ? { name: t.name, ok: true, skipped: true, got: String(err.message), want }
      : { name: t.name, ok: false, got: "error: " + String((err && err.message) || err), want })
    try {
      if (t.step) {
        if (typeof t.step !== "function") throw new Error("step must be one of the flow's functions, e.g. step: toGlobexOrder")
        const r = then(t.step(t.input, ctx), (got) => ({ name: t.name, ok: asText(got) === want, got: asText(got), want }))
        return isPromise(r) ? r.then(null, failed) : r
      }
      const req = t.record ? t.record : Object.assign({ contentType: "", headers: {} }, t.request, { body: asText((t.request || {}).body) })
      return then(run(def, req, ctx), (r) => {
        if (r.error && r.error.skip) return failed(r.error)
        const got = asText(pick(r.answer || { status: 202 }, t.answer || {}))
        return { name: t.name, ok: got === want, got, want }
      })
    } catch (err) {
      return failed(err)
    }
  })
  return results.some(isPromise) ? Promise.all(results) : results
}
// the keys of `want` from `got` (a test names only what it cares about); a JSON body is compared as an object
function pick(got, want) {
  const out = {}
  for (const k of Object.keys(want || {})) {
    let v = got ? got[k] : undefined
    if (k === "body" && typeof want.body !== "string" && typeof v === "string") { try { v = JSON.parse(v) } catch (_) {} }
    out[k] = v
  }
  return out
}

// POST|PUT /api/flows/{id...}
function http(e) {
  const id = String(e.request.pathValue("id") || "").replace(/\/+$/, "")
  const fail = (status, message, extra) => e.json(status, Object.assign({ status, message }, extra || {}))
  const loaded = load(id)
  if (loaded.error) return fail(loaded.error === "No such flow." ? 404 : 500, loaded.error)
  const { def, info } = loaded
  const h = loaded.trigger
  if (h.kind !== "http") return fail(404, "Flow " + id + " isn't started over HTTP (its trigger: " + h.kind + ").")
  if (e.request.method !== h.method) return fail(405, "Use " + h.method + " for flow " + id + ".")

  // the trigger's auth: none (test flows) or the named role, with a token holding messages:send
  let role = null
  if (h.auth !== "none") {
    const s = e.auth
    if (!s || s.collection().name !== "senders") return fail(401, "Send a token of the role " + h.auth + ": Authorization: Bearer pbt_…")
    if (s.getString("name") !== h.auth) return fail(403, "This token's role may not call flow " + id + ".")
    if (!s.getBool("active")) return fail(403, "This role is blocked.")
    if (!require(`${__hooks}/lib/scopes.js`).can(e, "messages:send")) return fail(403, "The token lacks the scope messages:send.")
    role = s
  }

  // anyone may call a flow without auth: only so often, and nothing big (lib/limit.js)
  const limit = h.auth === "none" ? require(`${__hooks}/lib/limit.js`) : null
  const refused = (no) => {
    if (no.wait) e.response.header().set("Retry-After", String(no.wait))
    return fail(no.status, no.message)
  }
  const no = limit && limit.check(e)
  if (no) return refused(no)

  const bytes = toBytes(e.request.body)
  if (limit && bytes.length > limit.LIMITS.bytes && !(e.auth && e.auth.isSuperuser())) return refused(limit.tooBig())
  if (!bytes.length) return fail(400, "The body is empty.")
  const body = toString(bytes)
  const get = (n) => e.request.header.get(n) || ""
  const headers = {}
  for (const n of ["Content-Type", "Content-Length", "User-Agent", "X-Message-Id", "Date"]) if (get(n)) headers[n] = get(n)

  // the message, as it came in
  let partner = null
  try { partner = $app.findFirstRecordByFilter("partners", "code = {:c}", { c: info.partner }) } catch (_) {}
  const m = new Record($app.findCollectionByNameOrId("messages"))
  const base = id.replace(/\//g, "-") + "-" + new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "")
  m.load({
    partner: partner ? partner.id : "", flow: id, sender: role ? role.id : "", direction: "inbound",
    message_type: String(info.message || "").slice(0, 20), test: !!info.test, status: "received",
    external_id: get("X-Message-Id").slice(0, 255), content_type: get("Content-Type").slice(0, 255),
    filename: base + "." + extOf(get("Content-Type"), body), size: bytes.length, headers, tries: 0,
  })
  m.set("input", require(`${__hooks}/lib/vault.js`).file(bytes, m.getString("filename")))
  // a guest of the public demo sent it with their key: they may see it (lib/guest.js)
  const guests = require(`${__hooks}/lib/guest.js`)
  if (h.auth === "none" && guests.enabled()) m.set("guest_key", guests.hashOf(get(guests.HEADER)))
  $app.save(m)
  e.response.header().set("X-Flow-Message", m.id)

  const ctx = makeCtx({ who: id + " " + m.id, messageId: m.id, test: !!info.test, role: role ? role.getString("name") : "" })
  const req = { body, contentType: get("Content-Type"), headers, method: e.request.method }
  return then(run(def, req, ctx), (r) => {
    finish(m, base, r, id)
    if (!r.answer) return e.json(202, { id: m.id })
    return e.blob(r.answer.status, r.answer.contentType, toBytes(r.answer.body))
  })
}

// the monitor, after a run: output, the End's response, the status
// (files and text are stored encrypted: lib/vault.js)
function finish(m, base, r, id) {
  const vault = require(`${__hooks}/lib/vault.js`)
  if (r.output != null) m.set("output", vault.file(toBytes(r.output), base + "-out." + extOf("", r.output)))
  if (r.response) {
    m.set("response", vault.file(toBytes(r.response.body), base + "-response." + extOf(r.response.contentType, r.response.body)))
    m.set("response_status", r.response.status || 0)
    m.set("response_content_type", String(r.response.contentType || "").slice(0, 255))
  }
  const endFailed = r.response && r.response.status >= 400
  m.set("status", r.error || endFailed ? "failed" : "delivered")
  const error = r.error ? String((r.error && r.error.message) || r.error).slice(0, 2000) : endFailed ? "The End answered " + r.response.status + "." : ""
  if (error) m.set("error", error)
  $app.save(m)
  if (error) $app.logger().error("Flow failed", "flow", id, "message", m.id, "error", error)
}

// the flows with a hook trigger: [{ id, collection, events, filter }]. Read once per VM: flows change only with a
// deploy --restart (PH keeps require() cached anyway).
let hookFlows = null
function hooks() {
  if (hookFlows) return hookFlows
  hookFlows = []
  for (const id of list()) {
    const l = load(id)
    if (l.error || l.trigger.kind !== "hook") continue
    const k = l.trigger
    hookFlows.push({ id, collection: k.collection, events: k.events, filter: k.filter })
  }
  return hookFlows
}

// a record was saved (event "create" / "update"): run every flow whose hook trigger fits. Never throws: the save
// is already done; a problem is logged (and saved as a failed message, once the message exists).
function hook(e, event) {
  const name = e.record.collection().name
  for (const f of hooks()) {
    if (f.collection !== name || !f.events.includes(event)) continue
    const logged = (err) => $app.logger().error("Flow failed", "flow", f.id, "record", e.record.id, "error", String((err && err.message) || err))
    try {
      const r = hookRun(f, e.record, event)
      if (isPromise(r)) r.then(null, logged)
    } catch (err) { logged(err) }
  }
}

function hookRun(f, record, event) {
  // the filter: the database checks it on the saved record
  if (f.filter) {
    try { $app.findFirstRecordByFilter(f.collection, "id = {:id} && (" + f.filter + ")", { id: record.id }) } catch (_) { return }
  }
  // once per record: a delivered message for this flow and record → nothing to do (a failed one: try again)
  try {
    $app.findFirstRecordByFilter("messages", "flow = {:f} && external_id = {:r} && status = 'delivered'", { f: f.id, r: record.id })
    return
  } catch (_) {}

  const loaded = load(f.id)
  if (loaded.error) throw new Error(loaded.error)
  const { def, info } = loaded
  const data = require(`${__hooks}/lib/vault.js`).plainData(record)   // the record's fields, as the API shows them (opened)
  const body = JSON.stringify(data, null, 2)
  let partner = null
  try { partner = $app.findFirstRecordByFilter("partners", "code = {:c}", { c: info.partner }) } catch (_) {}
  const m = new Record($app.findCollectionByNameOrId("messages"))
  const base = f.id.replace(/\//g, "-") + "-" + new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "")
  m.load({
    partner: partner ? partner.id : "", flow: f.id, direction: "outbound",
    message_type: String(info.message || "").slice(0, 20), test: !!info.test, status: "received",
    external_id: record.id, content_type: "application/json", filename: base + ".json", size: body.length,
    headers: { Trigger: "hook " + f.collection + " " + event }, tries: 0,
  })
  m.set("input", require(`${__hooks}/lib/vault.js`).file(body, base + ".json"))
  $app.save(m)

  const ctx = makeCtx({ who: f.id + " " + m.id, messageId: m.id, test: !!info.test, trigger: "hook" })
  return then(run(def, data, ctx), (r) => {
    finish(m, base, r, f.id)
    if (r.answer) ctx.log("answer " + r.answer.status + " (no caller: only logged)")
  })
}

function start() {
  routerAdd("POST", "/api/flows/{id...}", (e) => require(`${__hooks}/lib/flows.js`).http(e), $apis.bodyLimit(MAX_BYTES))
  routerAdd("PUT", "/api/flows/{id...}", (e) => require(`${__hooks}/lib/flows.js`).http(e), $apis.bodyLimit(MAX_BYTES))
  // hook triggers: one handler per table and event that a flow names
  const seen = {}
  for (const f of hooks()) {
    for (const ev of f.events) {
      if (seen[f.collection + " " + ev]) continue
      seen[f.collection + " " + ev] = true
      if (ev === "create") onRecordAfterCreateSuccess((e) => { e.next(); require(`${__hooks}/lib/flows.js`).hook(e, "create") }, f.collection)
      if (ev === "update") onRecordAfterUpdateSuccess((e) => { e.next(); require(`${__hooks}/lib/flows.js`).hook(e, "update") }, f.collection)
    }
  }
}

module.exports = { list, load, makeCtx, run, runTests, http, hook, start }
