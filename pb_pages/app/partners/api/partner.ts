// /app/partners/api/partner: makes or changes a partner, for the Partners page (/app). Superusers only
// (../+middleware.js). POST JSON:
//   { action: "create", fields }        → 200 { id }
//   { action: "update", id, fields }    → 200 { id }
//   { action: "active", id, value }     → 200 { id }   (value: true = activate, false = deactivate)
// fields: name, code, edi_id, edi_qualifier, contact_name, contact_email, contact_phone, as2_id, notes. A partner is
// never deleted here: its messages point to it.
// Errors → 400/404 { message, fields: { <field>: <text> } }, so the form can mark each field.
const FIELDS = ["name", "code", "edi_id", "edi_qualifier", "contact_name", "contact_email", "contact_phone", "as2_id", "notes"]

module.exports = {
  post(ctx) {
    const app = ctx.app
    const b = ctx.req.body() || {}
    const action = String(b.action || "")
    const fail = (status, message, fields) => ctx.res.json(status, { message, fields: fields || {} })

    let r = null
    if (action === "create") {
      r = new Record(app.findCollectionByNameOrId("partners"))
      r.set("active", true)
    } else if (action === "update" || action === "active") {
      try { r = app.findRecordById("partners", String(b.id || "")) } catch (_) {}
      if (!r) return fail(404, "No such partner (deleted?).")
    } else {
      return fail(400, "Unknown action.")
    }

    if (action === "active") {
      if (typeof b.value !== "boolean") return fail(400, "The value must be true or false.")
      r.set("active", b.value)
    } else {
      const f = b.fields || {}
      for (const k of FIELDS) if (k in f) r.set(k, k === "notes" ? String(f[k] == null ? "" : f[k]).replace(/\s+$/, "") : String(f[k] == null ? "" : f[k]).trim())
      // the checks the form shows next to the fields (the table's own rules say the same, in less friendly words)
      const errors = {}
      if (!r.getString("name")) errors.name = "Enter the partner's name."
      if (!/^[a-z0-9-]+$/.test(r.getString("code"))) errors.code = "Small letters, digits and - only, e.g. aza-group."
      if (Object.keys(errors).length) return fail(400, "Check the marked fields.", errors)
    }

    // who: app.save() doesn't run the request hooks of pb_hooks/partners_ui.pb.js, so it is set here
    const who = ctx.data.user ? ctx.data.user.email() : ""
    if (action === "create") r.set("created_by", who)
    r.set("updated_by", who)
    // the picture is sent on its own: POST /app/partners/picture/{id} (pb_hooks/partners_ui.pb.js)

    try {
      app.save(r)
    } catch (err) {
      const fields = fieldErrors(err)
      // the unique index (edi_id, edi_qualifier) names both columns: say what it's about
      if (fields.edi_id && fields.edi_qualifier) {
        fields.edi_id = "Another partner has this EDI ID and qualifier."
        fields.edi_qualifier = "See the EDI ID."
      }
      return fail(400, Object.keys(fields).length ? "Check the marked fields." : messageOf(err), fields)
    }
    return ctx.res.json(200, { id: r.id })
  },
}

// A failed save's field messages: { field: text }. The error comes as text, "code: Value must be unique."
// (checked locally 2026-11-29), so it is read from there; friendlier words for the usual ones.
const FRIENDLY = [
  [/unique/i, "Already used by another partner."],
  [/valid email/i, "Enter a valid email address, e.g. edi@example.com."],
  [/cannot be blank|required/i, "This field is needed."],
]
function fieldErrors(err) {
  const out = {}
  for (const part of messageOf(err).split(/;\s*/)) {
    const m = /^([a-z_0-9]+):\s*(.+?)\.?$/.exec(part.trim())
    if (!m) continue
    const hit = FRIENDLY.find(([re]) => re.test(m[2]))
    out[m[1]] = hit ? hit[1] : m[2]
  }
  return out
}
function messageOf(err) {
  return String((err && err.message) || err).replace(/^Error: /, "")
}
