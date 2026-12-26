// /app/mappings/api/structures: the structures catalog's uploaded schemas (the table structures; the EDIFACT messages
// are read-only, from pb_hooks/data/edifact/). Superusers only (../../+middleware.js).
//   GET             the whole catalog, for the editor's "Choose from the catalog" (no contents):
//                   { schemas: [{ ref, id, name, kind, fileName, root, description }],
//                     edifact: [{ ref, target, directory, version, message }] }   (target: INVOIC_D96A, the editor's name)
//   GET ?profiles=1 the profiles a big schema can be saved with (pb_hooks/data/profiles/*.json, our own files):
//                   { profiles: [{ id, name, description, for, root, keep, required }] }   (for: a regex on the main file's name)
//   GET ?id=X       one schema, with its content: { id, name, kind, description, fileName, content, root }
//   POST { name, kind, description, fileName, content, root }        a new one: { id }
//   POST { id, description }                                         changes its description
// content: the schema's text; an XSD in several files (UBL) is a bundle, one JSON text with them all (xsd.js).
// A schema's content never changes after the upload (mappings will point to it, step 2): upload a new one instead.
// The browser checks that it parses (xsd.js / jsonschema.js) and picks the root before it sends it.
const KINDS = ["xsd", "json-schema"]

module.exports = {
  get(ctx) {
    if (ctx.req.query("profiles")) {
      return ctx.res.json(200, { profiles: require(__hooks + "/lib/structures.js").profiles() })
    }
    if (!ctx.req.query("id")) {
      const S = require(__hooks + "/lib/structures.js")
      return ctx.res.json(200, {
        schemas: ctx.app.findRecordsByFilter("structures", "", "name", 0, 0).map((r) => ({
          ref: "schema:" + r.id, id: r.id, name: r.getString("name"), kind: r.getString("kind"), fileName: r.getString("fileName"),
          root: r.getString("root"), description: r.getString("description"),
        })),
        edifact: S.list().map((e) => ({
          ref: `edifact:${e.directory}:${e.message}`, target: `${e.message}_${e.directory}`, directory: e.directory,
          version: e.version.replace(/^D:/, "D."), message: e.message,
        })),
      })
    }
    try {
      const r = ctx.app.findRecordById("structures", String(ctx.req.query("id") || ""))
      return ctx.res.json(200, {
        id: r.id, name: r.getString("name"), kind: r.getString("kind"), description: r.getString("description"),
        fileName: r.getString("fileName"), content: r.getString("content"), root: r.getString("root"),
      })
    } catch (_) {
      return ctx.res.json(404, { message: "No such schema." })
    }
  },

  post(ctx) {
    const b = ctx.req.body() || {}
    const who = ctx.data.user ? ctx.data.user.email() : ""
    const str = (v, max) => typeof v === "string" && v.length <= max
    if (!str(b.description || "", 2000)) return ctx.res.json(400, { message: "description: at most 2000 characters." })

    if (b.id) {
      let r
      try {
        r = ctx.app.findRecordById("structures", String(b.id))
      } catch (_) {
        return ctx.res.json(404, { message: "No such schema." })
      }
      r.set("description", (b.description || "").trim())
      r.set("updatedBy", who)
      ctx.app.save(r)
      return ctx.res.json(200, { id: r.id })
    }

    const errors = []
    const name = str(b.name, 100) ? b.name.trim() : ""
    if (!name) errors.push("name: 1 to 100 characters.")
    if (!KINDS.includes(b.kind)) errors.push("kind: xsd or json-schema.")
    if (!str(b.content, 5000000) || !b.content.trim()) errors.push("content: the schema is required (at most 5 MB).")
    if (!str(b.fileName || "", 200)) errors.push("fileName: at most 200 characters.")
    if (!str(b.root || "", 200)) errors.push("root: at most 200 characters.")
    if (b.kind === "json-schema" && str(b.content, 5000000)) {
      try { JSON.parse(b.content) } catch (_) { errors.push("content: not JSON.") }
    }
    // an XSD in several files: one JSON text { xsdBundle: 1, main, files: { path: text } } (xsd.js, bundle)
    if (b.kind === "xsd" && str(b.content, 5000000) && /^\s*\{/.test(b.content)) {
      let ok = false
      try {
        const x = JSON.parse(b.content)
        ok = x && x.xsdBundle && typeof x.main === "string" && x.files && typeof x.files[x.main] === "string" &&
          Object.values(x.files).every((t) => typeof t === "string")
      } catch (_) {}
      if (!ok) errors.push("content: an XSD in several files must be a bundle: { xsdBundle, main, files }.")
    }
    if (errors.length) return ctx.res.json(400, { message: "The schema can't be saved.", errors })
    try {
      ctx.app.findFirstRecordByFilter("structures", "name = {:n}", { n: name })
      return ctx.res.json(400, { message: `There is already a structure named "${name}".` })
    } catch (_) {}
    const r = new Record(ctx.app.findCollectionByNameOrId("structures"))
    for (const k of ["kind", "fileName", "content", "root"]) r.set(k, b[k] || "")
    r.set("name", name)
    r.set("description", (b.description || "").trim())
    r.set("createdBy", who)
    r.set("updatedBy", who)
    ctx.app.save(r)
    return ctx.res.json(200, { id: r.id })
  },
}
