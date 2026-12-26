/// <reference path="../types.d.ts" />

// Any EDIFACT message of the catalog as a mapping's destination (converter.md, "Structures catalog", step 3;
// 2026-12-06): target was a select of two values (ORDERS_D96A, ORDERS_D01B); now it is text, <MESSAGE>_<DIR>
// (INVOIC_D96A), checked by the API against pb_hooks/data/edifact/. destStructure (edifact:D96A:INVOIC) says the
// same; target stays because the engine, the flows and the old page read it (until step 4).
// The values stay: the field is replaced, so each record's value is read first and written back.
const TABLES = ["mappings", "mapping_versions"]

function retype(app, make) {
  for (const name of TABLES) {
    const values = {}
    for (const r of app.findRecordsByFilter(name, "", "", 0, 0)) values[r.id] = r.getString("target")
    const c = app.findCollectionByNameOrId(name)
    c.fields.removeByName("target")
    app.save(c)
    c.fields.add(make())
    app.save(c)
    for (const r of app.findRecordsByFilter(name, "", "", 0, 0)) {
      r.set("target", values[r.id] || "")
      app.save(r)
    }
  }
}

migrate(
  (app) => retype(app, () => new TextField({ name: "target", required: true, max: 20, pattern: "^[A-Z0-9]{6}_D[0-9]{2}[A-Z]$" })),
  // back: only the two old values fit (a mapping to another message must be deleted first)
  (app) => retype(app, () => new SelectField({ name: "target", required: true, maxSelect: 1, values: ["ORDERS_D96A", "ORDERS_D01B"] })),
)
