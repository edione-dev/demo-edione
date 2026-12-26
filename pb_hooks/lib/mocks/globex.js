// A fake Globex (FLOWS.md: mock: URLs), for testing flows without the real system. ctx.http.post("mock:globex", …) comes
// here; nothing leaves the instance. It acts like Globex's PROACT API might (made up, 2026-12-04):
//   201 { status: "accepted", reference: "Globex-…", lines: n }     a good report
//   422 { status: "rejected", errors: ["…"] }                     a report Globex wouldn't take
//   400 { status: "rejected", errors: ["The body isn't JSON."] }
module.exports = function globex(req) {
  let r = null
  try { r = JSON.parse(req.body) } catch (_) {
    return { status: 400, contentType: "application/json", body: JSON.stringify({ status: "rejected", errors: ["The body isn't JSON."] }) }
  }
  const errors = []
  if (!r.reportId) errors.push("reportId is missing")
  if (!/^\d{13}$/.test(String(r.storeGln || ""))) errors.push("storeGln must be a GLN (13 digits)")
  if (!Array.isArray(r.lines) || !r.lines.length) errors.push("lines: at least one")
  for (const [i, l] of (r.lines || []).entries()) {
    if (!/^\d{8}(\d{5})?$/.test(String(l.ean || ""))) errors.push(`lines[${i}].ean must be an EAN (8 or 13 digits)`)
    if (typeof l.stock !== "number" || l.stock < 0) errors.push(`lines[${i}].stock must be a number ≥ 0`)
  }
  if (errors.length) return { status: 422, contentType: "application/json", body: JSON.stringify({ status: "rejected", errors }) }
  const reference = "Globex-" + String(r.reportId).replace(/[^A-Za-z0-9]/g, "").slice(-10) + "-" + r.lines.length
  return { status: 201, contentType: "application/json", body: JSON.stringify({ status: "accepted", reference, lines: r.lines.length }) }
}
