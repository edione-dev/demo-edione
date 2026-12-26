// The signed-in superuser of a request to the app's own hook routes (pictures, files, payloads), or null: the
// Authorization header (e.auth), else the pages' app_auth cookie (path /app, set by /app/login). In a handler:
//   const user = require(`${__hooks}/lib/appuser.js`)(e)
module.exports = (e) => {
  let user = e.auth
  if (!user) {
    try {
      const c = e.request.cookie("app_auth")
      if (c && c.value) user = $app.findAuthRecordByToken(c.value, "auth")
    } catch (_) {}
  }
  return user && user.isSuperuser() ? user : null
}
