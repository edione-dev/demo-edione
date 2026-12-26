// /app/debug/: the hooks debugger (/debug/) inside the app's menu. Superusers only (../+middleware.js).
// The debugger has its own cookie (dbg_auth, path /debug). Since this user is already signed in here, the page
// sets that cookie too, so the debugger in the frame opens without a second sign-in.
module.exports = {
  get(ctx) {
    const user = ctx.data.user
    ctx.res.cookie("dbg_auth", user.newAuthToken(), { path: "/debug", sameSite: "Strict", maxAge: 7 * 24 * 3600 })
    // a link from another page (e.g. Flows: "Open in the debugger") passes filter, open and line on to the frame
    const q = ["filter", "open", "line"].filter((k) => ctx.req.query(k)).map((k) => k + "=" + encodeURIComponent(String(ctx.req.query(k))))
    return { email: user.email(), src: "/debug/" + (q.length ? "?" + q.join("&") : "") }
  },
}
