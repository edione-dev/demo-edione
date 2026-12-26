/// <reference path="../types.d.ts" />

// The flow model (endpoints.md, section 8), build step 1: a message keeps three files for the monitor:
//   input     what the caller sent us
//   output    what the request mapping made (or the input, with no mapping): what we gave the End
//   response  what the End answered (e.g. Globex's answer to our POST), before the response mapping
// response_status: the End's HTTP status (0 = no answer yet, or the End isn't HTTP); response_content_type: its
// Content-Type. All three stay empty until a flow's End answers (the HTTP End, build step 3).
migrate(
  (app) => {
    const c = app.findCollectionByNameOrId("messages")
    c.fields.add(new FileField({ name: "response", maxSelect: 1, maxSize: 10 * 1024 * 1024, protected: true }))
    c.fields.add(new NumberField({ name: "response_status", onlyInt: true, min: 0, max: 999 }))
    c.fields.add(new TextField({ name: "response_content_type", max: 255 }))
    app.save(c)
  },
  (app) => {
    const c = app.findCollectionByNameOrId("messages")
    for (const name of ["response", "response_status", "response_content_type"]) c.fields.removeByName(name)
    app.save(c)
  },
)
