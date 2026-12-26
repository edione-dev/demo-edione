// GET /app/mappings/api/structure: one EDIFACT message as the tree the Mappings editor shows (JSON), from the
// structures catalog's directories (pb_hooks/data/edifact/, pb_hooks/lib/structures.js; the edifact-lsp XML).
//   ?dir=D96A&message=ORDERS   any message of any directory in the catalog
//   ?name=ORDERS_D96A          the old names (the editor's dropdown, mappings.target): the same as above
//   ?dir=D96A&codes=1001       one code list of the directory: { id, codes: { "1": "Certificate of analysis", … } }
// The directory and the message are checked against the catalog: they never become a path by themselves.
module.exports = {
  get(ctx) {
    const S = require(__hooks + "/lib/structures.js")
    let dir = String(ctx.req.query("dir") || "")
    let message = String(ctx.req.query("message") || "")
    const old = /^([A-Z0-9]{6})_(D\d\d[A-Z])$/.exec(String(ctx.req.query("name") || ""))
    if (old) [message, dir] = [old[1], old[2]]
    if (!S.directories().includes(dir)) return ctx.res.json(404, { message: "No such directory." })
    const codes = String(ctx.req.query("codes") || "")
    if (codes) {
      const list = S.directory(dir).codes[codes]
      return list ? ctx.res.json(200, { id: codes, codes: list }) : ctx.res.json(404, { message: "No such code list." })
    }
    let tree
    try {
      tree = S.expand(S.directory(dir), message)
    } catch (_) {
      return ctx.res.json(404, { message: "No such message in " + dir + "." })
    }
    return ctx.res.json(200, tree)
  },
}
