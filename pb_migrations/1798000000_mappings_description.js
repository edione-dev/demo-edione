/// <reference path="../types.d.ts" />

// The new Mappings page (/app/mappings/v1/, 2026-12-06): a mapping has a description (what it is for, in a few
// lines), shown and edited in its Description tab. Not versioned: it describes the mapping, not one version.
migrate(
  (app) => {
    const c = app.findCollectionByNameOrId("mappings")
    c.fields.add(new TextField({ name: "description", max: 2000 }))
    app.save(c)
  },
  (app) => {
    const c = app.findCollectionByNameOrId("mappings")
    c.fields.removeByName("description")
    app.save(c)
  },
)
