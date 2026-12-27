// GET /app/api/version → 200 { version, latest } (latest: "" when there is no newer one). Superusers only
// (../+middleware.js). The shell calls it when a check is due (pb_hooks/lib/version.js: at most once a day).
module.exports = {
  get(ctx) {
    const { version, latest } = require(__hooks + "/lib/version.js").check()
    return ctx.res.json(200, { version, latest })
  },
}
