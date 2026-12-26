/// <reference path="../types.d.ts" />

// EDIFACT as a mapping's SOURCE (converter.md, "Structures catalog", step 4 part 2; 2026-12-06): inbound messages
// (ORDRSP, DESADV, INVOIC …) read by pb_pages/app/mappings/_private/edifact-read.js with the message's structure
// from the catalog. sourceMessage names it as target does on the other side (ORDRSP_D96A); sourceStructure then
// points to edifact:D96A:ORDRSP. A schema source keeps sourceXsd + sourceRoot, so these aren't required any more
// (the API checks that a mapping has exactly one source).
const TABLES = ["mappings", "mapping_versions"]

migrate(
  (app) => {
    for (const name of TABLES) {
      const c = app.findCollectionByNameOrId(name)
      c.fields.add(new TextField({ name: "sourceMessage", max: 20, pattern: "^[A-Z0-9]{6}_D[0-9]{2}[A-Z]$" }))
      c.fields.getByName("sourceXsd").required = false
      c.fields.getByName("sourceRoot").required = false
      app.save(c)
    }
  },
  (app) => {
    for (const name of TABLES) {
      const c = app.findCollectionByNameOrId(name)
      c.fields.removeByName("sourceMessage")
      c.fields.getByName("sourceXsd").required = true
      c.fields.getByName("sourceRoot").required = true
      app.save(c)
    }
  },
)
