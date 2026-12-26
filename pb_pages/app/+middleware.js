// Everything under /app is for superusers only (and, on the public demo, a part of it for guests: see below).
// Superusers sign in with their own cookie (app_auth, set by /app/login, path /app), like the hooks debugger does
// under /debug. An Authorization header (e.g. curl) works too.
//
// PocketPages serves static files before any middleware runs, so everything the pages need is in _private/
// (never served): the pages write the CSS and JS into themselves, and the ORDERS structures and the samples come
// from /app/mappings/api/structure and api/sample, which pass through here.
module.exports = (ctx, next) => {
  ctx.res.layout(false)
  ctx.res.header("Cache-Control", "no-store")
  const path = ctx.req.url.pathname
  if (path === "/app/login" || path.startsWith("/app/login/")) return next()

  let user = ctx.auth
  const token = ctx.req.cookie("app_auth")
  if (!user && token) {
    try {
      user = ctx.app.findAuthRecordByToken(token, "auth")
    } catch (_) {}
  }
  // a guest of the public demo (pb_hooks/lib/guest.js): only the pages and parameters listed there
  if (!user) {
    const guests = require(__hooks + "/lib/guest.js")
    let key = guests.enabled() ? ctx.req.cookie(guests.COOKIE) : ""
    if (key) {
      const verdict = guests.allowed(ctx.req.method, path, ctx.req.url.search)
      if (verdict === "ok") {
        // an old or broken cookie: a new key, with the next page
        if (!guests.hashOf(key) && ctx.req.method === "GET" && !path.includes("/api/")) {
          key = guests.newKey()
          ctx.res.cookie(guests.COOKIE, key, { path: "/app", sameSite: "Lax", maxAge: 7 * 24 * 3600 })
        }
        ctx.data.guest = true
        ctx.data.guestKey = guests.hashOf(key) ? key : ""
        ctx.data.guestHash = guests.hashOf(key)
        return next()
      }
      if (path.includes("/api/")) return ctx.res.json(403, { message: "Not in the demo: sign in as a superuser." })
      return ctx.res.redirect(verdict === "query" ? path : "/app/home/")
    }
  }
  if (!user || !user.isSuperuser()) {
    if (path.includes("/api/")) return ctx.res.json(401, { message: "Sign in as a superuser." })
    return ctx.res.redirect("/app/login")
  }
  ctx.data.user = user
  return next()
}
