// /app/mappings/structures/: the structures catalog (converter.md, "Structures catalog", step 1). An SAP Flexible
// Column Layout, like Partners and Mappings (v1). Superusers only (../../+middleware.js).
//   column 1: the catalog: the EDIFACT messages (from pb_hooks/data/edifact/, the edifact-lsp XML; read-only) and
//             the uploaded schemas (the table structures: XSD, JSON Schema), with search and Create (upload)
//   column 2: one structure (?id=edifact:D96A:ORDERS, or a schema's record id), tabs Structure (its tree, drawn in
//             the browser) | Code lists (EDIFACT) or Source (a schema's text) | Where used; or ?mode=new: upload
// "Where used": the mappings whose sourceStructure or destStructure is this entry (step 2), and the older versions
// that still point to it.

// the mappings that use a catalog entry (ref), on either side: [{ id, name, version, side, newest, old: [n…] }]
// newest: their newest version uses it; old: the older versions that use it (shown only when the newest doesn't)
function usedBy(app, ref) {
  const out = new Map()
  const entry = (m) => {
    if (!out.has(m.id)) out.set(m.id, { id: m.id, name: m.getString("name"), version: m.getInt("activeVersion"), sides: new Set(), newest: false, old: [] })
    return out.get(m.id)
  }
  for (const m of app.findRecordsByFilter("mappings", "sourceStructure = {:r} || destStructure = {:r}", "name", 0, 0, { r: ref })) {
    const e = entry(m)
    e.newest = true
    if (m.getString("sourceStructure") === ref) e.sides.add("source")
    if (m.getString("destStructure") === ref) e.sides.add("destination")
  }
  for (const v of app.findRecordsByFilter("mapping_versions", "sourceStructure = {:r} || destStructure = {:r}", "version", 0, 0, { r: ref })) {
    const m = app.findRecordById("mappings", v.getString("mapping"))
    const e = entry(m)
    if (v.getInt("version") !== m.getInt("version")) e.old.push(v.getInt("version"))
    if (v.getString("sourceStructure") === ref) e.sides.add("source")
    if (v.getString("destStructure") === ref) e.sides.add("destination")
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name)).map((e) => Object.assign(e, { side: [...e.sides].join(", ") }))
}

module.exports = {
  get(ctx) {
    const app = ctx.app
    const guest = !!ctx.data.guest // of the public demo: no emails, no upload, only the names of the EDIFACT messages
    const S = require(__hooks + "/lib/structures.js")
    const q = (name) => String(ctx.req.query(name) || "")
    const dirLabel = (v) => v.replace(/^D:/, "D.")

    const edifact = S.list().map((e) => ({
      id: `edifact:${e.directory}:${e.message}`,
      kind: "edifact",
      name: `${e.message} ${dirLabel(e.version)}`,
      message: e.message,
      directory: e.directory,
      version: e.version,
      agency: e.agency,
    }))
    const schemas = app.findRecordsByFilter("structures", "", "name", 0, 0).map((r) => ({
      id: r.id,
      kind: r.getString("kind"),
      name: r.getString("name"),
      description: r.getString("description"),
      fileName: r.getString("fileName"),
      root: r.getString("root"),
      created: r.getString("created").slice(0, 16),
      createdBy: guest ? "" : r.getString("createdBy"),
      updated: r.getString("updated").slice(0, 16),
      updatedBy: guest ? "" : r.getString("updatedBy"),
    }))
    const directories = S.directories().map((dir) => {
      const d = S.directory(dir)
      return { dir, version: dirLabel(d.version), source: d.source, messages: Object.keys(d.messages).length, codeLists: Object.keys(d.codes).length }
    })

    const mode = q("mode") === "new" && !guest ? "new" : ""
    let item = null
    if (!mode && q("id")) {
      item = edifact.find((e) => e.id === q("id")) || schemas.find((s) => s.id === q("id")) || null
    }
    if (item && item.kind === "edifact" && guest) item.namesOnly = true
    else if (item && item.kind === "edifact") {
      const d = S.directory(item.directory)
      const tree = S.expand(d, item.message)
      // the code lists of the elements this message uses (the codes themselves are fetched when a list is opened)
      const used = new Map()
      let nodes = 0, segments = 0
      const walk = (list) => {
        for (const n of list) {
          nodes++
          if (n.type === "segment") segments++
          if (n.type === "element" && d.codes[n.id] && !used.has(n.id)) used.set(n.id, { id: n.id, title: n.name, count: Object.keys(d.codes[n.id]).length })
          if (n.children) walk(n.children)
        }
      }
      walk(tree.tree)
      const dir = directories.find((x) => x.dir === item.directory)
      Object.assign(item, {
        source: d.source,
        nodes,
        segments,
        codeLists: [...used.values()].sort((a, b) => a.id.localeCompare(b.id)),
        directoryHasCodes: dir.codeLists > 0,
      })
    }
    if (item) item.used = usedBy(app, item.kind === "edifact" ? item.id : "schema:" + item.id)
    const tab = ["codes", "source", "used"].includes(q("tab")) ? q("tab") : "structure"
    return {
      edifact,
      schemas,
      directories,
      item,
      mode, // "" | new
      tab,
      missing: !!q("id") && !item,
      email: ctx.data.user ? ctx.data.user.email() : "",
    }
  },
}
