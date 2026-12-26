// POST /app/logout: forgets the sign-in, the debugger's too.
module.exports = {
  post(ctx) {
    ctx.res.clearCookie("app_auth", { path: "/app" })
    ctx.res.clearCookie("app_guest", { path: "/app" })
    ctx.res.clearCookie("dbg_auth", { path: "/debug" })
    return ctx.res.redirect("/app/login")
  },
}
