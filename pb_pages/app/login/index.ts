// Superuser sign-in for the app under /app: sets app_auth (HttpOnly, path /app), and dbg_auth (path
// /debug) so the debugger in the menu opens without a second sign-in.
// The button "View the demo" posts guest=1: a cookie that marks a guest, no account (pb_hooks/lib/guest.js).
module.exports = {
  get() {
    return { guests: require(__hooks + "/lib/guest.js").enabled() }
  },
  post(ctx) {
    const { email, password, guest } = ctx.req.body()
    const guests = require(__hooks + "/lib/guest.js")
    if (guest) {
      if (!guests.enabled()) return { error: "This app has no public demo." }
      ctx.res.cookie(guests.COOKIE, guests.newKey(), { path: "/app", sameSite: "Lax", maxAge: 7 * 24 * 3600 })
      return ctx.res.redirect("/app/home/")
    }
    try {
      const user = ctx.app.findAuthRecordByEmail("_superusers", String(email || ""))
      if (!user.validatePassword(String(password || ""))) throw new Error("wrong password")
      ctx.res.cookie("app_auth", user.newAuthToken(), { path: "/app", sameSite: "Strict", maxAge: 7 * 24 * 3600 })
      ctx.res.cookie("dbg_auth", user.newAuthToken(), { path: "/debug", sameSite: "Strict", maxAge: 7 * 24 * 3600 })
      ctx.res.clearCookie(guests.COOKIE, { path: "/app" })
      return ctx.res.redirect("/app/home/")
    } catch (_) {
      return { error: "Wrong email or password.", email: String(email || ""), guests: guests.enabled() }
    }
  },
}
