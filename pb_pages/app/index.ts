// /app/: opens the Home page, as the shell bar's brand does (_private/nav.ejs).
module.exports = {
  get(ctx) {
    return ctx.res.redirect("/app/home/")
  },
}
