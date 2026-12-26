/// <reference path="../types.d.ts" />

// endpoints.kind: which adapter runs the endpoint (pb_hooks/lib/adapters/<kind>.js), e.g. "http". Empty: no
// adapter yet (AS2, polling, delivery come later). The existing "they send to us over HTTP" endpoints become http.
// (On PH this ran first with "http_push": 1797200000 renames it.)
migrate(
  (app) => {
    const c = app.findCollectionByNameOrId("endpoints")
    c.fields.add(new TextField({ name: "kind", max: 50, pattern: "^[a-z0-9_]*$" }))
    app.save(c)
    app.db().newQuery("UPDATE endpoints SET kind = 'http', method = 'POST' WHERE protocol = 'http' AND direction = 'in' AND caller = 'them'").execute()
  },
  (app) => {
    const c = app.findCollectionByNameOrId("endpoints")
    c.fields.removeByName("kind")
    app.save(c)
  },
)
