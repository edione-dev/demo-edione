// /: the site's root opens the app (demo.edione.dev → /app → Home, or the login page).
module.exports = {
  get(ctx) {
    return ctx.res.redirect("/app/")
  },
}
