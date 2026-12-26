/// <reference path="../types.d.ts" />

// The flow model (endpoints.md, section 8), build step 2: an HTTP Start says what the caller gets back:
//   receipt  202 + the message id; the flow goes on alone (what every http start did until now)
//   result   the request mapping's output (or the input, with no mapping): the echo
//   end      the End's answer: we call the End, wait, and pass its answer back (needs the HTTP End, step 3)
// The "reply" End (lib/adapters/reply.js, "HTTP response") goes away: its flows' starts answer with the result,
// the flows lose that End, and the reply endpoints are deleted.
migrate(
  (app) => {
    const c = app.findCollectionByNameOrId("endpoints")
    c.fields.add(new SelectField({ name: "answer", maxSelect: 1, values: ["receipt", "result", "end"] }))
    app.save(c)
    const db = app.db()
    db.newQuery("UPDATE endpoints SET answer = 'receipt' WHERE kind = 'http' AND direction = 'in'").execute()
    db.newQuery(`UPDATE endpoints SET answer = 'result' WHERE id IN (SELECT p.from_endpoint FROM partner_profiles p
      JOIN endpoints e ON e.id IN (p.to_endpoint, p.to_endpoint_test) WHERE e.kind = 'reply')`).execute()
    db.newQuery("UPDATE partner_profiles SET to_endpoint = '' WHERE to_endpoint IN (SELECT id FROM endpoints WHERE kind = 'reply')").execute()
    db.newQuery("UPDATE partner_profiles SET to_endpoint_test = '' WHERE to_endpoint_test IN (SELECT id FROM endpoints WHERE kind = 'reply')").execute()
    db.newQuery("DELETE FROM endpoints WHERE kind = 'reply'").execute()
  },
  (app) => {
    const c = app.findCollectionByNameOrId("endpoints")
    c.fields.removeByName("answer")
    app.save(c)
  },
)
