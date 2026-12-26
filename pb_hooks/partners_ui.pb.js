/// <reference path="../types.d.ts" />

// For the Partners page (/app): the partner's picture, and who made / last changed a partner.
// The same login as the pages (the app_auth cookie, path /app) or an Authorization header; superusers only.
// Here and not in pb_pages, because a page answer is text and a picture is bytes (like messages_ui.pb.js).

// GET /app/partners/picture/{id}: the picture, shown in the page (inline). The type comes from the file's
// extension: the field takes only PNG, JPEG, WebP and GIF (pb_migrations/1796900000).
routerAdd("GET", "/app/partners/picture/{id}", (e) => {
  // on the public demo everyone may see the partners' pictures (lib/guest.js)
  if (!require(`${__hooks}/lib/guest.js`).enabled() && !require(`${__hooks}/lib/appuser.js`)(e)) return e.string(401, "Sign in as a superuser (/app/login).\n")
  let r
  try { r = $app.findRecordById("partners", e.request.pathValue("id")) } catch (_) { return e.string(404, "No such partner.\n") }
  const file = r.getString("picture")
  if (!file) return e.string(404, "This partner has no picture.\n")
  const ext = (file.split(".").pop() || "").toLowerCase()
  const type = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" }[ext]
  if (!type) return e.string(415, "Not a picture.\n")
  const fsys = $app.newFilesystem()
  try {
    const reader = fsys.getReader(r.baseFilesPath() + "/" + file)
    const bytes = toBytes(reader)
    reader.close()
    e.response.header().set("Content-Disposition", "inline")
    e.response.header().set("X-Content-Type-Options", "nosniff")
    // private: never kept by Cloudflare; the file name changes with every new picture, so the browser may keep it
    e.response.header().set("Cache-Control", "private, max-age=3600")
    return e.blob(200, type, bytes)
  } finally {
    fsys.close()
  }
})

// POST /app/partners/picture/{id}: a new picture (multipart, field "picture"); DELETE: remove it.
// → 200 { ok: true } or 4xx { message }. Sets updated_by.
function partnersUiSetPicture(e, remove) {
  const user = require(`${__hooks}/lib/appuser.js`)(e)
  if (!user) return e.json(401, { message: "Sign in as a superuser." })
  let r
  try { r = $app.findRecordById("partners", e.request.pathValue("id")) } catch (_) { return e.json(404, { message: "No such partner (deleted?)." }) }
  if (remove) {
    r.set("picture", null)
  } else {
    let files = []
    try { files = e.findUploadedFiles("picture") } catch (err) { return e.json(400, { message: "Send the picture as a file in \"picture\"." }) }
    if (!files || !files.length) return e.json(400, { message: "Send the picture as a file in \"picture\"." })
    r.set("picture", files[0])
  }
  r.set("updated_by", user.email())
  try {
    $app.save(r)
  } catch (err) {
    const text = String((err && err.message) || err).replace(/^Error: /, "")
    const friendly = /mime|type/i.test(text) ? "Use a PNG, JPEG, WebP or GIF picture."
      : /size/i.test(text) ? "The picture is larger than 5 MB." : text
    return e.json(400, { message: friendly })
  }
  return e.json(200, { ok: true })
}
routerAdd("POST", "/app/partners/picture/{id}", (e) => partnersUiSetPicture(e, false), $apis.bodyLimit(6 * 1024 * 1024))
routerAdd("DELETE", "/app/partners/picture/{id}", (e) => partnersUiSetPicture(e, true))

// Who made / last changed a partner, for changes through the admin UI and the REST API (MCP too). The Partners
// page saves with app.save(), which doesn't run these: app/partners/api/partner sets the same fields itself.
onRecordCreateRequest((e) => {
  if (e.auth && e.auth.isSuperuser()) {
    e.record.set("created_by", e.auth.email())
    e.record.set("updated_by", e.auth.email())
  }
  e.next()
}, "partners")
onRecordUpdateRequest((e) => {
  if (e.auth && e.auth.isSuperuser()) e.record.set("updated_by", e.auth.email())
  e.next()
}, "partners")
