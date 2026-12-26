// /app/roles/api/role: changes a role (a `senders` record, see ../index.ts). Superusers only (../../+middleware.js).
// POST JSON:
//   { action: "create", name }          → 200 { id }        a new active role
//   { action: "rename", id, name }      → 200 { id }
//   { action: "active", id, value }     → 200 { id }        false = blocked: its tokens get 403 (lib/flows.js)
//   { action: "delete", id }            → 200 { ok: true }  only when no flow names it
//   { action: "token", id }             → 200 { auth, request: { url, body } }   prepares a new P1 API token
//   { action: "auth" }                  → 200 { auth }      for reading / revoking tokens
// "token" and "auth" give the browser a superuser token that lives 2 minutes: the browser calls P1's own token API
// (/api/_c/api-tokens/v1) with it. P1 doesn't let the app call its own address (tested 2026-11-29: a timeout).
// Errors → 400/404 { message, fields: { name: <text> } }.
module.exports = {
  post(ctx) {
    const app = ctx.app
    const b = ctx.req.body() || {}
    const fail = (status, message, fields) => ctx.res.json(status, { message, fields: fields || {} })
    const user = ctx.data.user
    const shortAuth = () => user.newStaticAuthToken(120 * 1000000000) // 2 minutes (a Go duration, in nanoseconds)

    if (b.action === "auth") return ctx.res.json(200, { auth: shortAuth() })

    // the name: required, at most 100 characters, not the same as another role's (case ignored)
    const nameError = (name, id) => {
      if (!name) return "Enter a name."
      if (name.length > 100) return "At most 100 characters."
      const same = app.findRecordsByFilter("senders", "name ~ {:n} && id != {:id}", "", 0, 0, { n: name, id: id || "" })
        .some((x) => x.getString("name").toLowerCase() === name.toLowerCase())
      return same ? "Another role has this name." : ""
    }

    if (b.action === "create") {
      const name = String(b.name || "").trim()
      const error = nameError(name, "")
      if (error) return fail(400, error, { name: error })
      const r = new Record(app.findCollectionByNameOrId("senders"))
      r.set("name", name)
      r.set("active", true)
      // a role signs in only with API tokens; P1 still wants an email and a password on an auth record: a
      // placeholder under the reserved .invalid domain (it can never receive mail) and a random password
      r.set("email", "role-" + $security.randomString(12).toLowerCase() + "@senders.invalid")
      r.setPassword($security.randomString(48))
      app.save(r)
      app.logger().info("Roles: created", "role", r.id, "name", name, "by", user.email())
      return ctx.res.json(200, { id: r.id })
    }

    let r = null
    try { r = app.findRecordById("senders", String(b.id || "")) } catch (_) {}
    if (!r) return fail(404, "No such role (deleted?).")

    if (b.action === "rename") {
      const name = String(b.name || "").trim()
      const error = nameError(name, r.id)
      if (error) return fail(400, error, { name: error })
      r.set("name", name)
      app.save(r)
      return ctx.res.json(200, { id: r.id })
    }

    if (b.action === "active") {
      if (typeof b.value !== "boolean") return fail(400, "The value must be true or false.")
      r.set("active", b.value)
      app.save(r)
      app.logger().info(b.value ? "Roles: unblocked" : "Roles: blocked", "role", r.id, "by", user.email())
      return ctx.res.json(200, { id: r.id })
    }

    if (b.action === "delete") {
      const lib = require(__hooks + "/lib/flows.js")
      const flows = lib.list().filter((id) => { const t = lib.load(id).trigger; return t && t.auth === r.getString("name") })
      if (flows.length) return fail(400, `A flow uses this role (${flows.join(", ")}): change its auth there first.`)
      if (app.findRecordsByFilter("messages", "sender = {:s}", "", 1, 0, { s: r.id }).length) {
        return fail(400, "Messages were sent with this role: block it instead (the messages keep who sent them).")
      }
      app.delete(r)
      app.logger().info("Roles: deleted", "role", r.id, "name", r.getString("name"), "by", user.email())
      return ctx.res.json(200, { ok: true })
    }

    if (b.action === "token") {
      if (!r.getBool("active")) return fail(400, "This role is blocked: unblock it first.")
      const expires = new Date(Date.now() + 365 * 86400000).toISOString().replace(/\.\d+Z$/, "Z")
      app.logger().info("Roles: token prepared", "role", r.id, "by", user.email())
      return ctx.res.json(200, {
        auth: shortAuth(),
        request: {
          url: "/api/_c/api-tokens/v1",
          body: { name: (r.getString("name") || r.id).slice(0, 100), ownerCollection: "senders", owner: r.id, scopes: ["messages:send"], expires },
        },
      })
    }

    return fail(400, "Unknown action.")
  },
}
