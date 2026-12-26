// /app/flows/: the old Flows page. A flow now opens on the Partners page, in column 3 (its partner in column 2):
//   /app/flows/?flow=aza/echo  ->  /app/partners/?partner=<aza's id>&tab=flows&flow=aza/echo
//   /app/flows/                ->  /app/partners/
// Kept for old links and bookmarks.
module.exports = {
  get(ctx) {
    const id = String(ctx.req.query("flow") || "")
    if (id) {
      try {
        const lib = require(__hooks + "/lib/flows.js")
        const l = lib.load(id)
        const code = (l.info && l.info.partner) || id.split("/")[0]
        const p = ctx.app.findFirstRecordByFilter("partners", "code = {:c}", { c: code })
        return ctx.res.redirect("/app/partners/?partner=" + encodeURIComponent(p.id) + "&tab=flows&flow=" + encodeURIComponent(id))
      } catch (_) {}
    }
    return ctx.res.redirect("/app/partners/")
  },
}
