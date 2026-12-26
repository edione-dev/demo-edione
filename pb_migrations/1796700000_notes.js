/// <reference path="../types.d.ts" />

// notes: a small test table for the hooks debugger's "dry run" (pb_hooks/notes.pb.js has the routes). Not part of
// the EDI app. The same name and field as the debugger's demo app, so its default example
// (POST /api/notes {"text": "hello from the debugger"}) works here as it is.
// Superusers only (all rules null): this instance is on the internet.
migrate(
  (app) => {
    const notes = new Collection({
      name: "notes",
      type: "base",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { type: "text", name: "text", required: true, max: 500 },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
        { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
      ],
    })
    app.save(notes)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId("notes"))
  },
)
