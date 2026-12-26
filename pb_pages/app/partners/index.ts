// /app: the Partners page (SAP Flexible Column Layout). Superusers only (./+middleware.js).
//   column 1: the partners
//   column 2: one partner (?partner=<id>): its header, then the tabs Overview (picture, notes, who and when) and
//             Flows (its code flows; &tab=flows), or the form to edit it (&mode=edit) or to make a new one (?mode=new)
//   column 3: one of its flows (&flow=<partner>/<name>), read-only: its steps, connectors, tests (run by the browser
//             after the page is shown, through ./api/tests: some take seconds), last
//             messages and links into the debugger (flowDetail below; this was the Flows page)
// The page is rendered here on the server; changes go through ./api/partner (POST), then the page loads again.
module.exports = {
  get(ctx) {
    const app = ctx.app
    // guests of the public demo: no contacts, no emails, no forms, only the prepared messages, no links to the debugger
    const guest = !!ctx.data.guest
    const all = (collection, sort) => app.findRecordsByFilter(collection, "", sort, 0, 0)
    const q = (name) => String(ctx.req.query(name) || "")

    // each partner's flows: the code flows (pb_hooks/flows/**, FLOWS.md) that name its code
    const flows = {}
    const lib = require(__hooks + "/lib/flows.js")
    for (const id of lib.list()) {
      const l = lib.load(id)
      const info = l.info || {}
      const t = l.trigger || {}
      ;(flows[info.partner] = flows[info.partner] || []).push({
        id, name: info.name || id, message: info.message || "", test: !!info.test, error: l.error || "",
        start: t.kind === "http" ? t.method + " " + t.path : t.kind === "hook" ? "hook: " + t.collection : "",
      })
    }

    const partnerOf = (p) => ({
      id: p.id,
      code: p.getString("code"),
      name: p.getString("name"),
      ediId: p.getString("edi_id"),
      ediQualifier: p.getString("edi_qualifier"),
      contactName: guest ? "" : p.getString("contact_name"),
      contactEmail: guest ? "" : p.getString("contact_email"),
      contactPhone: guest ? "" : p.getString("contact_phone"),
      as2Id: p.getString("as2_id"),
      active: p.getBool("active"),
      notes: p.getString("notes"),
      picture: p.getString("picture"), // the file name: it changes with every new picture (cache key)
      created: String(p.getDateTime("created")),
      updated: String(p.getDateTime("updated")),
      createdBy: guest ? "" : p.getString("created_by"),
      updatedBy: guest ? "" : p.getString("updated_by"),
      flows: flows[p.getString("code")] || [],
    })
    const partners = all("partners", "name").map(partnerOf)

    let mode = q("mode") === "new" && !guest ? "new" : ""
    let partner = null
    if (!mode && q("partner")) {
      partner = partners.find((p) => p.id === q("partner")) || null
      if (partner) mode = q("mode") === "edit" && !guest ? "edit" : "view"
    }
    // column 3: a flow of this partner (the URL can't open another partner's flow)
    const flowId = q("flow")
    const flow = mode === "view" && flowId && partner.flows.some((f) => f.id === flowId) ? flowDetail(app, lib, flowId, guest, ctx.data) : null
    const active = flow ? "end" : mode ? "mid" : "begin"
    const page = {
      partners,
      partner,
      mode,                          // "" (only the list) | view | edit | new
      tab: flow || q("tab") === "flows" ? "flows" : "overview",
      flow,                          // column 3, or null
      active,                        // begin | mid | end
      locked: mode === "edit" || mode === "new", // column 2 is a form: column 1 is fully locked (no lost typing)
      missing: !!q("partner") && !partner,
      guest,
      email: ctx.data.user ? ctx.data.user.email() : "",
    }
    return page
  },
}

// One flow, for column 3: its chain (start, map, validate, end, error), its connectors, how many tests it has (they
// run later, from the browser: ./api/tests), its last 10 messages, and links into the debugger (the file, each step's line)
function flowDetail(app, flows, id, guest, who) {
  const l = flows.load(id)
  let source = ""
  try { source = toString($os.readFile(`${__hooks}/flows/${id}.flow.js`)) } catch (_) {}
  // links into the debugger (/app/debug/ passes filter, open and line on to it): the file, or one line of it
  const dbg = (line) => guest ? "" : "/app/debug/?filter=" + encodeURIComponent("flows/" + id) + "&open=" + encodeURIComponent("flows/" + id + ".flow.js") + (line ? "&line=" + line : "")
  const lines = source.split("\n")
  const lineOf = (re) => { const i = lines.findIndex((t) => re.test(t)); return i < 0 ? 0 : i + 1 }
  const fnLine = (fn) => (fn && fn.name ? lineOf(new RegExp("^\\s*function\\s+" + fn.name + "\\s*\\(")) : 0)
  const flow = { id, error: l.error || "", debug: dbg(0) }
  if (!l.error) {
    const def = l.def
    const info = def.info
    const t = def.trigger
    const target = def.end.target
    const { endLabel } = require(__hooks + "/lib/flow.js")
    flow.name = def.name
    flow.message = info.message || ""
    flow.test = !!info.test
    flow.chainLine = dbg(lineOf(/module\.exports\s*=\s*flow\(/))
    flow.trigger = [
      ...(t.kind === "http" ? [
        ["Start", t.method + " " + t.path, true],
        ["Auth", t.auth === "none" ? "none (test flow)" : "a token of role " + t.auth],
      ] : [
        ["Start", "hook: " + t.collection + " " + t.events.join(", ") + (t.filter ? " · " + t.filter : ""), true],
        ["Auth", "none: the platform starts it, after the save"],
      ]),
      ...(def.map && def.map.mapping ? [["Map", "mapping " + def.map.mapping.name + ", version " + def.map.mapping.version]] : []),
      ...(typeof def.validate === "string" ? [["Validate", "the official rules " + def.validate + " (Schematron): an error stops the flow (422)"]] : []),
      ["End", endLabel(def), !!target],
      ...(target && target.credentials ? [["Credentials", target.credentials + " (a name in the credentials table)"]] : []),
    ]
    // the steps of the chain: the flow's own function (green, a link to its line) or the platform's default (grey)
    const step = (label, icon, fn, what, none) => {
      const n = fnLine(fn)
      return { label, icon, state: fn ? "positive" : "neutral", title: fn ? what + (fn.name ? " · " + fn.name + "()" : "") : none, debug: n ? dbg(n) : "" }
    }
    flow.steps = [
      step("Start", "world", def.read, t.kind === "http" ? "http" : "hook", t.kind === "http" ? "the body" : "the record"),
      def.map && def.map.mapping ? mappingStep(app, def.map.mapping) : step("Map", def.map ? "switch-views" : "forward", def.map, "map", "as it is"),
      ...(typeof def.validate === "string"
        ? [{ label: "Validate", icon: "validate", state: "positive", title: "rules · " + def.validate, debug: "" }]
        : def.validate ? [step("Validate", "validate", def.validate, "validate", "")] : []),
      Object.assign(step("End", "outbox", def.answer, def.end.target ? "post" : "reply", def.end.target ? "post" : "reply"), { state: "positive" }),
      step("Error", "error", def.error, "error", "default: JSON"),
    ]
    // the tests: only how many; the browser runs them through ./api/tests once the column is shown
    let count = 0
    try { count = ((def.tests && def.tests()) || []).length } catch (_) {}
    flow.testCount = count
    // a guest of the public demo: how to send a test that they then see (lib/guest.js)
    if (guest && who.guestKey && t.kind === "http" && t.auth === "none") {
      let sample = null
      try { sample = def.tests().map((x) => x.request).find((r) => r && r.body) } catch (_) {}
      const body = sample ? (typeof sample.body === "string" ? sample.body : JSON.stringify(sample.body)) : "…"
      const type = (sample && sample.contentType) || (body.trim().startsWith("<") ? "application/xml" : /^[{[]/.test(body.trim()) ? "application/json" : "text/plain")
      flow.trial = { header: require(__hooks + "/lib/guest.js").HEADER, key: who.guestKey, method: t.method, path: t.path, type, body }
    }
    const mine = guest ? require(__hooks + "/lib/guest.js").visible(who.guestHash) : null
    flow.messages = app.findRecordsByFilter("messages", "flow = {:f}" + (mine ? " && " + mine.pb : ""), "-created", 10, 0, Object.assign({ f: id }, mine ? mine.params : {})).map((m) => ({
      id: m.id, created: m.getString("created").slice(0, 19), status: m.getString("status"),
      size: m.getInt("size"), responseStatus: m.getInt("response_status"), error: require(__hooks + "/lib/vault.js").text(m, "error"),
    }))
  }
  return flow
}

// the Map step when the mapper is mapping(name, { version }): a link to it on the Mappings page
function mappingStep(app, m) {
  let id = ""
  try { id = app.findFirstRecordByFilter("mappings", "name = {:n}", { n: m.name }).id } catch (_) {}
  return {
    label: "Map", icon: "switch-views", state: id ? "positive" : "negative",
    title: "mapping · " + m.name + " v" + m.version + (id ? "" : " (not found)"),
    debug: id ? "/app/mappings/?id=" + encodeURIComponent(id) + "&tab=mapping" : "", hint: "Open the mapping on the Mappings page",
  }
}
