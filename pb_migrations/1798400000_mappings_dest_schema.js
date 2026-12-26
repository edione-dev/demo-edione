/// <reference path="../types.d.ts" />

// A schema as a mapping's destination (converter.md, "Structures catalog", step 4; 2026-12-06): an XSD (the engine
// writes XML) or a JSON Schema (JSON), next to the EDIFACT messages. Like the source, the mapping and each version
// keep a copy (a version never changes): destName (the file), destXsd (the schema text), destRoot. destStructure
// points to the catalog entry ("schema:<id>"). An EDIFACT destination keeps target (INVOIC_D96A) and leaves these
// empty; a schema destination leaves target empty, so target isn't required any more (the API checks that a
// mapping has exactly one of the two).
const TABLES = ["mappings", "mapping_versions"]

migrate(
  (app) => {
    for (const name of TABLES) {
      const c = app.findCollectionByNameOrId(name)
      c.fields.add(
        new TextField({ name: "destName", max: 200 }),
        new TextField({ name: "destXsd", max: 5000000 }),
        new TextField({ name: "destRoot", max: 200 }),
      )
      c.fields.getByName("target").required = false
      app.save(c)
    }
  },
  (app) => {
    for (const name of TABLES) {
      const c = app.findCollectionByNameOrId(name)
      for (const f of ["destName", "destXsd", "destRoot"]) c.fields.removeByName(f)
      c.fields.getByName("target").required = true
      app.save(c)
    }
  },
)
