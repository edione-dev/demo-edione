// AZA's orders → Globex (test). When an AZA order in our "orders" table is released, it goes to Globex as JSON.
// No caller: Globex's answer goes to the monitor. Once per order (a failed one is tried again at the next save).
// The formats are MADE UP (2026-12-05); while in test, Globex is the built-in mock (lib/mocks/globex-orders.js).
// How flows are written: FLOWS.md.
const { flow, hook, post } = require("../../lib/flow.js")

module.exports = flow("AZA order → Globex (test)", { partner: "aza", message: "ORDER", test: true })
  .start(hook("orders", ["create", "update"], "status = 'released' && partner.code = 'aza'"), readOrder)
  .map(toGlobexOrder)
  .end(post({ test: "mock:globex-orders", live: "https://api.globex.example/orders", credentials: "globex" }))
  .tests(tests)

// ---- an example: our order → what Globex gets ----

const ORDER = {
  id: "test", number: "AZA-4711", store_gln: "4045678000001", delivery_date: "2026-12-10 00:00:00.000Z",
  status: "released", lines: [{ ean: "4006381333931", qty: 12 }, { ean: "4006381333948", qty: 3, unit: "BOX" }],
}
const GLOBEX_ORDER = {
  orderNumber: "AZA-4711", deliverTo: "4045678000001", deliveryDate: "2026-12-10",
  items: [{ ean: "4006381333931", quantity: 12, unit: "PCE" }, { ean: "4006381333948", quantity: 3, unit: "BOX" }],
}

// ---- the steps ----

// START: the order must have lines
function readOrder(order, ctx) {
  if (!Array.isArray(order.lines) || !order.lines.length) ctx.reject(400, "Order " + order.number + " has no lines")
  return order
}

// MAP: our order → Globex's order
function toGlobexOrder(order) {
  return {
    orderNumber: order.number,
    deliverTo: order.store_gln,
    deliveryDate: String(order.delivery_date || "").slice(0, 10),
    items: order.lines.map(toGlobexItem),
  }
}

// one order line → one Globex item
function toGlobexItem(line) {
  return {
    ean: String(line.ean),
    quantity: Number(line.qty),
    unit: line.unit || "PCE",
  }
}

// END: post() sends GLOBEX_ORDER to Globex. A 4xx/5xx from Globex marks the message failed.

// ---- tests (node tests/flows.cjs and the Partners page) ----

function tests() {
  return [
    { name: "MAP: the example order → Globex's order", step: toGlobexOrder, input: ORDER, output: GLOBEX_ORDER },
    { name: "the whole flow: Globex accepts", record: ORDER, answer: { status: 201, body: { status: "accepted", orderRef: "Globex-ORD-AZA4711", lines: 2 } } },
    { name: "the whole flow: a bad GLN → Globex refuses", record: { ...ORDER, store_gln: "123" }, answer: { status: 422, body: { status: "rejected", errors: ["deliverTo must be a GLN (13 digits)"] } } },
    { name: "START: no lines → 400", record: { ...ORDER, lines: [] }, answer: { status: 400 } },
  ]
}
