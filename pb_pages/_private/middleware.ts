// The app's own middleware for every page and endpoint in pb_pages (pb_pages/+middleware.ts runs it).
// Crawlers stay out for the time being: pages say "noindex, nofollow" (pb_hooks/robots.pb.js does the same for the
// rest, and serves robots.txt; PocketPages' answers don't keep the header set there). Delete both to open the site.
export default (ctx, next) => {
  ctx.res.header("X-Robots-Tag", "noindex, nofollow")
  return next()
}
