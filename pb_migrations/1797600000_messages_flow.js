/// <reference path="../types.d.ts" />

// Flows as code (FLOWS.md): a message says which flow file ran it, e.g. "aza/echo" (empty for the older flows,
// which have a partner profile instead).
migrate(
  (app) => {
    const c = app.findCollectionByNameOrId("messages")
    c.fields.add(new TextField({ name: "flow", max: 200 }))
    app.save(c)
  },
  (app) => {
    const c = app.findCollectionByNameOrId("messages")
    c.fields.removeByName("flow")
    app.save(c)
  },
)
