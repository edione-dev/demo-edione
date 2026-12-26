// /app/roles/: the roles. A role is a `senders` record: a system that may call us (AZA, BIBI, our ERP…). Roles are
// global: any flow may name any role in its trigger, http(…, { auth: "AZA" }). A role owns its P1 API tokens
// (pbt_…, scope messages:send); a call with one of them is "this role". Superusers only (../+middleware.js).
// The page is rendered here; changes go through ./api/role (POST), then the page loads again. The tokens are read
// and revoked in the browser through P1's own token API (_private/roles.js).
module.exports = {
  get(ctx) {
    const app = ctx.app
    const partners = {}
    for (const p of app.findRecordsByFilter("partners", "", "name", 0, 0)) partners[p.id] = p.getString("name")

    // which code flows name each role (by its name) in their trigger
    const usedBy = {}
    const flows = require(__hooks + "/lib/flows.js")
    for (const id of flows.list()) {
      const t = flows.load(id).trigger
      if (t && t.kind === "http" && t.auth && t.auth !== "none") (usedBy[t.auth] = usedBy[t.auth] || []).push(id)
    }

    const roles = app.findRecordsByFilter("senders", "", "name", 0, 0).map((r) => ({
      id: r.id,
      name: r.getString("name") || r.id,
      madeFor: r.getString("partner") ? partners[r.getString("partner")] || "?" : "",
      active: r.getBool("active"),
      flows: usedBy[r.getString("name")] || [],
      created: String(r.getDateTime("created")).slice(0, 10),
    }))
    return { roles, email: ctx.data.user ? ctx.data.user.email() : "" }
  },
}
