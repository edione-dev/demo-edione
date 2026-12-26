// GET /app/mappings/api/sample?name=order.xsd: a sample file to try the page with, as a download
// (order.xsd, order.xml, and order-mapping.json: a complete mapping for them, loaded by "— load the sample —";
// order.schema.json and order.json: the same order as JSON, to try a JSON Schema source).
// order-ubl-mapping.json: order.json to UBL Order 2.4 (basic profile), the demo's json2ubl.
// invoice.json, invoice.schema.json, invoice-xrechnung-mapping.json: an invoice to XRechnung (UBL Invoice), the demo.
// order.edi: the same order as EDIFACT ORDERS D.96A (what the ORDERS sample mapping writes), for an EDIFACT source.
// order-edi-mapping.json, desadv.edi, despatch.xsd, desadv-mapping.json, invoic.edi, invoice.xsd, invoic-mapping.json:
// order to cash, EDIFACT to XML (the flows aza/o2c-*).
const NAMES = ["order.xsd", "order.xml", "order-mapping.json", "order.schema.json", "order.json", "order.edi", "order-ubl-mapping.json", "invoice.json", "invoice.schema.json", "invoice-xrechnung-mapping.json",
  "order-edi-mapping.json", "desadv.edi", "despatch.xsd", "desadv-mapping.json", "invoic.edi", "invoice.xsd", "invoic-mapping.json"]

module.exports = {
  get(ctx) {
    const name = String(ctx.req.query("name") || "")
    if (!NAMES.includes(name)) return ctx.res.json(404, { message: "No such sample." })
    ctx.res.header("Content-Type", (name.endsWith(".json") ? "application/json" : name.endsWith(".edi") ? "application/edifact" : "application/xml") + "; charset=utf-8")
    ctx.res.header("Content-Disposition", 'attachment; filename="' + name + '"')
    return ctx.res.text(200, ctx.resolve("samples/" + name, { mode: "raw" }))
  },
}
