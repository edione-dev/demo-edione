// POST /app/mappings/api/edifact { xml, target, envelope?, syntax?, messageRef?, newlines? } -> { edifact, segments, ms }
// EDIFACT-XML (M_ORDERS, G_SG25, S_LIN, …) written as EDIFACT text by ../_private/edifact-write.js.
// The structure gives the positions of every element: target is any EDIFACT message of the structures catalog
// (<MESSAGE>_<DIR>, pb_hooks/lib/structures.js targetStructure).
// Superusers only (../../+middleware.js). Nothing is saved: the interchange reference comes from the caller for now.

module.exports = {
  async post(ctx) {
    const b = ctx.req.body() || {}
    if (typeof b.xml !== "string" || !b.xml) return ctx.res.json(400, { message: "xml is required." })
    if (b.xml.length > 2000000) return ctx.res.json(400, { message: "xml: 2 MB at most." })
    const structure = require(__hooks + "/lib/structures.js").targetStructure(b.target)
    if (!structure) return ctx.res.json(400, { message: "target: a message of the structures catalog, like ORDERS_D96A." })
    if (b.syntax !== undefined && !["UNOA", "UNOB", "UNOC"].includes(b.syntax)) return ctx.res.json(400, { message: "syntax: UNOA, UNOB or UNOC." })
    const started = Date.now()
    try {
      const { write } = require(__hooks + "/../pb_pages/app/mappings/_private/edifact-write.js")
      const out = write({
        xml: b.xml, structure, envelope: b.envelope, syntax: b.syntax,
        messageRef: b.messageRef || undefined, newlines: b.newlines,
      })
      return ctx.res.json(200, Object.assign({}, out, { ms: Date.now() - started }))
    } catch (err) {
      // an EdifactError: code (bad_xml, unknown_element, too_many, bad_char, …), message
      return ctx.res.json(400, { message: err.message, code: err.code, ms: Date.now() - started })
    }
  },
}
