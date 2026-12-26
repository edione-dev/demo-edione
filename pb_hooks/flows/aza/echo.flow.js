// AZA echo (test). What AZA posts comes back unchanged, in the same call. No mapping, no auth (a test flow).
// How flows are written: FLOWS.md.
const { flow, http, reply } = require("../../lib/flow.js")

module.exports = flow("AZA echo (test)", { partner: "aza", message: "ECHO", test: true })
  .start(http("POST", "/api/flows/aza/echo", { auth: "none" }), readJson)
  .end(reply({ contentType: "application/json" }))
  .tests(tests)

// ---- the steps ----

// START: the body must be JSON
function readJson(req, ctx) {
  try { JSON.parse(req.body) } catch (_) { ctx.reject(400, "The body isn't valid JSON.") }
  return req.body
}

// END: reply() answers AZA with the body, as it came.

// ---- tests (node tests/flows.cjs and the Partners page) ----

function tests() {
  const order = '{"order":"4711","items":[{"sku":"A1","qty":2}]}'
  return [
    { name: "an order comes back unchanged", request: { body: order }, answer: { status: 200, body: order } },
    { name: "not JSON → 400", request: { body: "hello" }, answer: { status: 400 } },
  ]
}
