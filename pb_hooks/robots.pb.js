/// <reference path="../types.d.ts" />

// Web crawlers (search engines, AI crawlers) stay out for the time being (the user, 2026-12-12):
// - /robots.txt: "Disallow: /" for every bot (replaces PocketHost's default, which allowed search and AI input)
// - every answer gets "X-Robots-Tag: noindex, nofollow", so a page found anyway is not listed
// Polite bots obey both; rude ones ignore them. Pages under pb_pages set the header in pb_pages/_private/middleware.ts
// (PocketPages does not keep it from here). To open the site to search engines later: delete this file and that line.
routerAdd("GET", "/robots.txt", (e) => {
  e.response.header().set("Cache-Control", "public, max-age=3600")
  return e.string(200, "User-agent: *\nContent-Signal: search=no, ai-input=no, ai-train=no\nDisallow: /\n")
})

routerUse((e) => {
  e.response.header().set("X-Robots-Tag", "noindex, nofollow")
  return e.next()
})
