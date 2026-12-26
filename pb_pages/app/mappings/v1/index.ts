// /app/mappings/v1/: the trial address of the Mappings page (2026-12-06). The page is /app/mappings/ now; this
// keeps old links and bookmarks working (the query, e.g. ?id=…&tab=mapping, goes along).
module.exports = {
  get(ctx) {
    const q = ctx.req.url.search || ""
    return ctx.res.redirect("/app/mappings/" + q)
  },
}
