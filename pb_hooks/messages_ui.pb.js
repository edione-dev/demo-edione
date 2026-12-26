/// <reference path="../types.d.ts" />

// GET /app/messages/file/{id}/{part}: a message's input or output file, the bytes unchanged, as a download. For
// the page /app/messages/: the same login as the pages (the app_auth cookie, path /app), or an
// Authorization header; superusers only. Here and not in pb_pages, because a page answer is text (bytes like é in
// UNOC would change). Like /app/as2/payload/{id} in as2.pb.js.
routerAdd("GET", "/app/messages/file/{id}/{part}", (e) => {
  if (!require(`${__hooks}/lib/appuser.js`)(e)) return e.string(401, "Sign in as a superuser (/app/login).\n")
  const part = e.request.pathValue("part")
  if (part !== "input" && part !== "output") return e.string(400, "part: input or output.\n")
  let r
  try {
    r = $app.findRecordById("messages", e.request.pathValue("id"))
  } catch (_) {
    return e.string(404, "No such message.\n")
  }
  const file = r.getString(part)
  if (!file) return e.string(404, "This message has no " + part + " file.\n")
  const vault = require(`${__hooks}/lib/vault.js`)
  const bytes = vault.readFile(r, part)   // opened: the bytes as they came
  let name = part === "input" ? vault.text(r, "filename") || file : file
  name = name.replace(/[^A-Za-z0-9._-]/g, "_")
  e.response.header().set("Content-Disposition", 'attachment; filename="' + name + '"')
  e.response.header().set("Cache-Control", "no-store")
  return e.blob(200, "application/octet-stream", bytes)
})
