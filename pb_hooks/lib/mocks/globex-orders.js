// A fake Globex order API (FLOWS.md: mock: URLs), for the flow aza/order-globex. ctx.http.post("mock:globex-orders", …)
// comes here; nothing leaves the instance. Made up (2026-12-05):
//   201 { status: "accepted", orderRef: "Globex-ORD-…", lines: n }   a good order
//   422 { status: "rejected", errors: ["…"] }                       an order Globex wouldn't take
//   400 { status: "rejected", errors: ["The body isn't JSON."] }
module.exports = function obiOrders(req) {
  let o = null
  try { o = JSON.parse(req.body) } catch (_) {
    return { status: 400, contentType: "application/json", body: JSON.stringify({ status: "rejected", errors: ["The body isn't JSON."] }) }
  }
  const errors = []
  if (!o.orderNumber) errors.push("orderNumber is missing")
  if (!/^\d{13}$/.test(String(o.deliverTo || ""))) errors.push("deliverTo must be a GLN (13 digits)")
  if (!Array.isArray(o.items) || !o.items.length) errors.push("items: at least one")
  for (const [i, it] of (o.items || []).entries()) {
    if (!/^\d{8}(\d{5})?$/.test(String(it.ean || ""))) errors.push(`items[${i}].ean must be an EAN (8 or 13 digits)`)
    if (!(it.quantity > 0)) errors.push(`items[${i}].quantity must be more than 0`)
  }
  if (errors.length) return { status: 422, contentType: "application/json", body: JSON.stringify({ status: "rejected", errors }) }
  const orderRef = "Globex-ORD-" + String(o.orderNumber).replace(/[^A-Za-z0-9]/g, "").slice(-10)
  return { status: 201, contentType: "application/json", body: JSON.stringify({ status: "accepted", orderRef, lines: o.items.length }) }
}
