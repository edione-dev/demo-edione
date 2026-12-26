/// <reference path="../types.d.ts" />

// Inbound HTTP endpoints check P1 API tokens now (a `senders` record's token, scope messages:send; the flow names the
// sender), not a key of our own: endpoints.auth gets the value "token", the inbound http endpoints switch to it, and
// their old key hashes are cleared (the column stays for now).
migrate(
  (app) => {
    const c = app.findCollectionByNameOrId("endpoints")
    const auth = c.fields.getByName("auth")
    // values is a Go list: copy it into a JS array first
    const values = []
    for (const v of auth.values) values.push(String(v))
    if (!values.includes("token")) auth.values = values.concat(["token"])
    app.save(c)
    app.db().newQuery("UPDATE endpoints SET auth = 'token', key_hash = '' WHERE kind = 'http' AND direction = 'in'").execute()
  },
  (app) => {
    app.db().newQuery("UPDATE endpoints SET auth = 'api_key' WHERE auth = 'token'").execute()
    const c = app.findCollectionByNameOrId("endpoints")
    const auth = c.fields.getByName("auth")
    const values = []
    for (const v of auth.values) if (String(v) !== "token") values.push(String(v))
    auth.values = values
    app.save(c)
  },
)
