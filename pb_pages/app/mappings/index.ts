// /app/mappings/: the Mappings page (on trial at /app/mappings/v1/ until 2026-12-06, then it replaced the old page).
// An SAP Flexible Column Layout, like the Partners page. Superusers only (../+middleware.js).
//   column 1: the mappings (search, Create)
//   column 2: one mapping (?id=<id>), an object page with the tabs Description (what it's for, its resources, who
//             made it and when, its versions), Where used (the flows that run it) and Mapping (the editor,
//             _private/editor.ejs); or a new one (?mode=new: the editor, with illustrated messages on the empty
//             trees). &tab=used | mapping opens that tab.
// The editor saves through ./api/mappings; the description too (action "describe").
// Both sides come from the structures catalog (sourceStructure, destStructure: step 2; lib/structures.js describe).

// a rule of the engine (_private/engine.js) as one line of text: "SG2[NAD.3035=BY].NAD.C082.3039", "formatDate(…)"
function ruleText(r) {
  const text = (e) => {
    if (e === null || typeof e !== "object") return JSON.stringify(e)
    if (Array.isArray(e)) return e.map(text).join(", ")
    let s = e.src !== undefined ? e.src : e.fn ? e.fn + "(" + (e.args || []).map(text).join(", ") + ")" : e.map !== undefined ? "each " + e.map + ": " + text(e.expr) : e.expr !== undefined ? text(e.expr) : JSON.stringify(e)
    for (const p of e.pipe || []) s += " → " + p.fn + "(" + (p.args || []).map(text).join(", ") + ")"
    return s
  }
  return [
    r.forEach !== undefined ? "one for each " + r.forEach : "", r.context !== undefined ? "from " + r.context : "",
    r.expr !== undefined ? text(r.expr) : "", r.when !== undefined ? "only when " + text(r.when) : "",
  ].filter(Boolean).join(", ")
}

module.exports = {
  get(ctx) {
    const app = ctx.app
    // guests of the public demo: no emails, no new mapping; the editor (read-only) only without EDIFACT structures
    const guest = !!ctx.data.guest
    const q = (name) => String(ctx.req.query(name) || "")
    const lockOf = (r) => (r.getString("lockToken") && r.getInt("lockUntil") > Date.now() ? { by: guest ? "" : r.getString("lockedBy") } : null)
    const S = require(__hooks + "/lib/structures.js")
    const described = {}
    const side = (ref) => (described[ref] = described[ref] || S.describe(app, ref))

    // which flows run each mapping: .map(mapping("<name>", { version: n })) (FLOWS.md)
    const usedBy = {}
    const flows = require(__hooks + "/lib/flows.js")
    const partnerIds = {}
    for (const p of app.findRecordsByFilter("partners", "", "", 0, 0)) partnerIds[p.getString("code")] = { id: p.id, name: p.getString("name") }
    for (const id of flows.list()) {
      const l = flows.load(id)
      const m = l.def && l.def.map && l.def.map.mapping
      if (!m) continue
      const info = l.info || {}
      const partner = partnerIds[info.partner] || { id: "", name: info.partner || "?" }
      ;(usedBy[m.name] = usedBy[m.name] || []).push({
        id, name: l.def.name || id, version: m.version, test: !!info.test, partner: partner.name,
        // the flow on the Partners page (column 3)
        href: partner.id ? "/app/partners/?partner=" + encodeURIComponent(partner.id) + "&tab=flows&flow=" + encodeURIComponent(id) : "",
      })
    }

    const mappings = app.findRecordsByFilter("mappings", "", "name", 0, 0).map((r) => ({
      id: r.id,
      name: r.getString("name"),
      description: r.getString("description"),
      source: side(r.getString("sourceStructure")), // { kind, name, href }
      dest: side(r.getString("destStructure")),
      sourceName: r.getString("sourceName"),
      version: r.getInt("version"),
      activeVersion: r.getInt("activeVersion"),
      lock: lockOf(r),
      used: usedBy[r.getString("name")] || [],
    }))

    let mode = q("mode") === "new" && !guest ? "new" : ""
    let mapping = null
    if (!mode && q("id")) {
      mapping = mappings.find((m) => m.id === q("id")) || null
      if (mapping) mode = "view"
    }
    if (mapping) {
      const r = app.findRecordById("mappings", mapping.id)
      const versions = app.findRecordsByFilter("mapping_versions", "mapping = {:id}", "-version", 0, 0, { id: mapping.id }).map((v) => ({
        version: v.getInt("version"),
        author: guest ? "" : v.getString("author"),
        note: v.getString("note"),
        created: v.getString("created").slice(0, 16),
        active: v.getInt("version") === mapping.activeVersion,
      }))
      const first = versions[versions.length - 1]
      Object.assign(mapping, {
        sourceRoot: r.getString("sourceRoot"),
        created: r.getString("created").slice(0, 16),
        createdBy: first ? first.author : "",
        updated: r.getString("updated").slice(0, 16),
        updatedBy: guest ? "" : r.getString("updatedBy"),
        versions,
      })
    }
    // An EDIFACT mapping for a guest: only its rules, as a table. They are our own work and name only the segments and
    // qualifiers they use; the structure with its names (UN/CEFACT's data) stays out.
    let rules = null
    if (guest && mapping && [mapping.source, mapping.dest].some((x) => x.kind === "EDIFACT")) {
      try {
        const v = app.findFirstRecordByFilter("mapping_versions", "mapping = {:id} && version = {:n}", { id: mapping.id, n: mapping.activeVersion })
        rules = JSON.parse(v.getString("rules") || "[]").map((r) => ({ target: r.target, text: ruleText(r) }))
      } catch (_) {}
    }
    const edifact = !!mapping && [mapping.source, mapping.dest].some((x) => x.kind === "EDIFACT")
    const editor = !guest || (!!mapping && !edifact)
    const tab = mode === "new" ? "mapping" : q("tab") === "used" || (q("tab") === "mapping" && editor) ? q("tab") : "description"
    return {
      mappings,
      mapping,
      mode, // "" (only the list) | view | new
      editor, // the tab Mapping is there
      rules, // [{ target, text }] | null
      tab, // description | used | mapping
      missing: !!q("id") && !mapping,
      email: ctx.data.user ? ctx.data.user.email() : "",
    }
  },
}
