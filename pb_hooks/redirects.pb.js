/// <reference path="../types.d.ts" />

// Old addresses still work (GET only, with the query, e.g. ?id=; the old API addresses are not kept):
//   /converter…        → /app/mappings…      (the converter moved 2026-11-22, renamed Mappings 2026-12-05)
//   /app/converter…    → /app/mappings…
//   /tenants           → /app/partners/      (the app moved to /app on 2026-11-29; /tenants/ was the Partners page)
//   /tenants/<page>…   → /app/<page>…        (messages, converter, as2, flows, login, debug)
function redirectsTo(e, path) {
  const q = e.request.url.rawQuery
  return e.redirect(302, path + (q ? "?" + q : ""))
}
routerAdd("GET", "/converter", (e) => redirectsTo(e, "/app/mappings/"))
routerAdd("GET", "/converter/{path...}", (e) => redirectsTo(e, "/app/mappings/" + e.request.pathValue("path")))
routerAdd("GET", "/app/converter", (e) => redirectsTo(e, "/app/mappings/"))
routerAdd("GET", "/app/converter/{path...}", (e) => redirectsTo(e, "/app/mappings/" + e.request.pathValue("path")))
routerAdd("GET", "/tenants", (e) => redirectsTo(e, "/app/partners/"))
routerAdd("GET", "/tenants/{path...}", (e) => {
  const rest = e.request.pathValue("path")
  return redirectsTo(e, rest ? "/app/" + rest : "/app/partners/")
})
