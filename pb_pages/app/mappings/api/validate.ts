// POST /app/mappings/api/validate { xml, rules } -> { valid, errors, warnings, runs: [{ rules, fired, ms }], ms }
// Runs official validation rules (Schematron compiled to XSLT) on a document: pb_hooks/lib/schematron.js (the rule
// sets: xrechnung, en16931, peppol-order) (converter.md sections 23, 27). 400: bad XML; 503: the rules didn't run.
// Flows use the same through .validate("<set>") (FLOWS.md).
// Superusers only (../../+middleware.js). Nothing is saved.
module.exports = {
  async post(ctx) {
    const S = require(__hooks + "/lib/schematron.js")
    const b = ctx.req.body() || {}
    if (typeof b.xml !== "string" || !b.xml) return ctx.res.json(400, { message: "xml is required." })
    if (b.xml.length > 2000000) return ctx.res.json(400, { message: "xml: 2 MB at most." })
    if (!S.SETS[b.rules]) return ctx.res.json(400, { message: "rules: " + Object.keys(S.SETS).join(", ") + "." })
    const started = Date.now()
    try {
      return ctx.res.json(200, await S.validate(b.xml, b.rules))
    } catch (err) {
      // code (bad_xml, bad_rules, rules_failed, …), message
      return ctx.res.json(err.code === "bad_xml" ? 400 : 503, { message: err.message, code: err.code, rules: err.rules, ms: Date.now() - started })
    }
  },
}
