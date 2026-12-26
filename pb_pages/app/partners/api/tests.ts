// GET /app/partners/api/tests?flow=<partner>/<name> → 200 { tests: [{ name, ok, skipped?, got, want }] }
// Runs one flow's tests (the same runner as node tests/flows.cjs: lib/flows.js runTests). The Partners page
// (_private/partners.js) calls it after column 3 is shown: tests that use mapping() or validate() take seconds
// (wasm modules), and the column shouldn't wait for them. Superusers only (../../+middleware.js). Nothing is saved.
module.exports = {
  async get(ctx) {
    const lib = require(__hooks + "/lib/flows.js")
    const id = String(ctx.req.query("flow") || "")
    const l = lib.load(id)
    if (l.error) return ctx.res.json(l.error === "No such flow." ? 404 : 400, { message: l.error })
    try {
      return ctx.res.json(200, { tests: await lib.runTests(l.def, id) })
    } catch (err) {
      return ctx.res.json(500, { message: "The tests didn't run: " + String((err && err.message) || err) })
    }
  },
}
