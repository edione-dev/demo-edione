/// <reference path="../types.d.ts" />

// /converter, versions (decided with the user 2026-11-22):
//   - one ACTIVE version per mapping: converter_mappings.activeVersion (one number, so never two active ones);
//     Save makes a new inactive version, Activate is a separate action; the first version is active;
//   - every version is kept (nothing is deleted); a comment is required for new versions (checked by the API);
//   - an EDIT LOCK: one editor at a time (lockedBy, lockToken = the editing browser tab, lockUntil = ms, renewed every
//     30 s by the page, free again 2 minutes after the last renewal); the others see the mapping read-only and who
//     is editing it.
// Existing mappings: their newest version becomes the active one.
migrate(
  (app) => {
    const c = app.findCollectionByNameOrId("converter_mappings")
    c.fields.add(
      new NumberField({ name: "activeVersion", min: 0, onlyInt: true }),
      new TextField({ name: "lockedBy", max: 200 }),
      new TextField({ name: "lockToken", max: 100 }),
      new NumberField({ name: "lockUntil", min: 0, onlyInt: true }),
    )
    app.save(c)
    for (const r of app.findRecordsByFilter("converter_mappings", "", "", 0, 0)) {
      r.set("activeVersion", r.getInt("version"))
      app.save(r)
    }
  },
  (app) => {
    const c = app.findCollectionByNameOrId("converter_mappings")
    for (const name of ["activeVersion", "lockedBy", "lockToken", "lockUntil"]) c.fields.removeByName(name)
    app.save(c)
  },
)
