/// <reference path="../types.d.ts" />

// Test routes for the hooks debugger's "dry run" (the notes table: pb_migrations/1796700000_notes.js).
// With "dry run" on, a route runs inside a database transaction that is rolled back at the end: you get the real
// answer (the new id, the new total), but GET /api/notes shows that nothing was saved. With "dry run" off, it saves.
// Every route is for superusers only: tick "as superuser" in the debugger's "Send a request".
//
//   POST   /api/notes        {"text": "..."}   create (the onRecordCreate below capitalizes the text)
//   GET    /api/notes                          the newest 20 notes and the total: check here after a dry run
//   PATCH  /api/notes/{id}   {"text": "..."}   change one ({id} = "newest": the newest note)
//   DELETE /api/notes/{id}                     delete one ({id} = "newest": the newest note)
//   DELETE /api/notes                          delete all (reset)
//   POST   /api/notes/backup                   writes all notes to pb_data/notes-backup.json and makes one HTTP
//                                              call: a dry run shows "Not undone by the dry run: 1 HTTP call,
//                                              1 file change" (a rollback only undoes the database)
//
// Ready examples for the debugger's Import button: ../debugger-examples/notes-requests.json
//
// The handlers are not async on purpose: the debugger refuses a dry run of an async handler.

routerAdd("POST", "/api/notes", (e) => {
  const text = String(e.requestInfo().body.text || "").trim()
  if (!text) return e.json(400, { error: "text is required" })
  const record = new Record(e.app.findCollectionByNameOrId("notes"))
  record.set("text", text)
  e.app.save(record) // runs the onRecordCreate below: a recording inside this one
  return e.json(201, {
    id: record.id,
    text: record.getString("text"),
    total: e.app.countRecords("notes"),
  })
}, $apis.requireSuperuserAuth())

routerAdd("GET", "/api/notes", (e) => {
  const records = e.app.findRecordsByFilter("notes", "", "-created", 20, 0)
  return e.json(200, {
    total: e.app.countRecords("notes"),
    items: records.map((r) => ({ id: r.id, text: r.getString("text"), created: r.getString("created"), updated: r.getString("updated") })),
  })
}, $apis.requireSuperuserAuth())

// {id}, or "newest" for the newest note (so saved examples work without copying an id)
function findNote(app, id) {
  try {
    if (id === "newest") return app.findRecordsByFilter("notes", "", "-created", 1, 0)[0] || null
    return app.findRecordById("notes", id)
  } catch (_) {
    return null
  }
}

routerAdd("PATCH", "/api/notes/{id}", (e) => {
  const record = findNote(e.app, e.request.pathValue("id"))
  if (!record) return e.json(404, { error: "no such note" })
  const text = String(e.requestInfo().body.text || "").trim()
  if (!text) return e.json(400, { error: "text is required" })
  const before = record.getString("text")
  record.set("text", text)
  e.app.save(record)
  return e.json(200, { id: record.id, before, after: record.getString("text") })
}, $apis.requireSuperuserAuth())

routerAdd("DELETE", "/api/notes/{id}", (e) => {
  const record = findNote(e.app, e.request.pathValue("id"))
  if (!record) return e.json(404, { error: "no such note" })
  e.app.delete(record)
  return e.json(200, { deleted: record.id, total: e.app.countRecords("notes") })
}, $apis.requireSuperuserAuth())

routerAdd("DELETE", "/api/notes", (e) => {
  const records = e.app.findRecordsByFilter("notes", "", "", 0, 0)
  for (const r of records) e.app.delete(r)
  return e.json(200, { deleted: records.length, total: e.app.countRecords("notes") })
}, $apis.requireSuperuserAuth())

// Writes every note to pb_data/notes-backup.json and asks example.com for its status (as if it told another system).
// Both happen for real even in a dry run: the debugger lists them under "Not undone by the dry run".
// pb_data is inside the instance's folder (on PocketHost $os file calls stay there) and deploys never touch it.
routerAdd("POST", "/api/notes/backup", (e) => {
  const records = e.app.findRecordsByFilter("notes", "", "-created", 0, 0)
  const notes = records.map((r) => ({ id: r.id, text: r.getString("text"), created: r.getString("created") }))
  const file = e.app.dataDir() + "/notes-backup.json"
  $os.writeFile(file, JSON.stringify({ at: new Date().toISOString(), notes }, null, 2), 0o644)
  const res = $http.send({ url: "https://example.com", method: "GET", timeout: 10 })
  return e.json(200, { saved: notes.length, file: "pb_data/notes-backup.json", notified: res.statusCode })
}, $apis.requireSuperuserAuth())

// Capitalizes the first letter of a new note. It runs inside e.app.save() above, so the debugger shows it as its own
// recording, and a dry run rolls back what it did too.
onRecordCreate((e) => {
  const text = e.record.getString("text")
  e.record.set("text", text.charAt(0).toUpperCase() + text.slice(1))
  return e.next()
}, "notes")
