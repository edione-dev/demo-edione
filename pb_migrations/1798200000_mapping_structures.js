/// <reference path="../types.d.ts" />

// Mappings point to the structures catalog (converter.md, "Structures catalog", step 2; 2026-12-06).
// Each side of a mapping (and of each version) gets a reference to its structure, one text field per side:
//   sourceStructure, destStructure = "schema:<structures id>"  (an uploaded XSD / JSON Schema)
//                                  | "edifact:<DIR>:<MESSAGE>"  (a message of pb_hooks/data/edifact/<DIR>.json)
// Text, not a relation: the EDIFACT messages are files, not records, and one field per side keeps both kinds alike.
// The copies stay (sourceXsd, sourceRoot, target): the engine and the flows still read them, and a version never
// changes. They go when the editor reads both sides from the catalog (steps 3 and 4).
// Existing data:
//   - each mapping's source schema goes into the catalog, unless the same text is there already (found by content);
//     a new entry is named after the file (order.xsd), with " (2)", " (3)" … when the name is taken;
//   - a version points to the catalog only when its text is there (it keeps its copy anyway): old versions don't
//     fill the catalog with their drafts;
//   - target ORDERS_D96A → edifact:D96A:ORDERS (the same for D01B).
const FIELDS = ["sourceStructure", "destStructure"]
const destOf = (target) => {
  const m = /^([A-Z0-9]{6})_(D\d\d[A-Z])$/.exec(target || "")
  return m ? `edifact:${m[2]}:${m[1]}` : ""
}

migrate(
  (app) => {
    for (const name of ["mappings", "mapping_versions"]) {
      const c = app.findCollectionByNameOrId(name)
      for (const f of FIELDS) c.fields.add(new TextField({ name: f, max: 120 }))
      app.save(c)
    }

    const structures = app.findCollectionByNameOrId("structures")
    const byContent = {}
    const names = new Set()
    for (const s of app.findRecordsByFilter("structures", "", "", 0, 0)) {
      byContent[s.getString("content")] = s.id
      names.add(s.getString("name"))
    }
    const uniqueName = (base) => {
      let n = base, i = 2
      while (names.has(n)) n = `${base} (${i++})`
      names.add(n)
      return n
    }

    for (const m of app.findRecordsByFilter("mappings", "", "created", 0, 0)) {
      const text = m.getString("sourceXsd")
      if (text && !byContent[text]) {
        const s = new Record(structures)
        const fileName = m.getString("sourceName")
        s.set("name", uniqueName(fileName || m.getString("name")))
        s.set("kind", text.trimStart().startsWith("{") ? "json-schema" : "xsd")
        s.set("description", `Moved from the mapping "${m.getString("name")}" (step 2 of the catalog plan).`)
        s.set("fileName", fileName)
        s.set("content", text)
        s.set("root", m.getString("sourceRoot"))
        s.set("createdBy", m.getString("updatedBy"))
        s.set("updatedBy", m.getString("updatedBy"))
        app.save(s)
        byContent[text] = s.id
      }
      m.set("sourceStructure", text ? "schema:" + byContent[text] : "")
      m.set("destStructure", destOf(m.getString("target")))
      app.save(m)
    }

    for (const v of app.findRecordsByFilter("mapping_versions", "", "", 0, 0)) {
      const id = byContent[v.getString("sourceXsd")]
      v.set("sourceStructure", id ? "schema:" + id : "")
      v.set("destStructure", destOf(v.getString("target")))
      app.save(v)
    }
  },
  (app) => {
    // the catalog entries made above stay (they are ordinary uploads now)
    for (const name of ["mappings", "mapping_versions"]) {
      const c = app.findCollectionByNameOrId(name)
      for (const f of FIELDS) c.fields.removeByName(f)
      app.save(c)
    }
  },
)
