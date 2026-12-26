// /app/as2/api/message?id=<as2_messages id>: one AS2 message for the monitor's detail view. Superusers only
// (../../+middleware.js). → every field, the headers, and a text preview of the payload (the first 64 KB; the
// whole file comes from /app/as2/payload/{id}, a hook in pb_hooks/as2.pb.js, so the bytes stay unchanged).
const PREVIEW_BYTES = 64 * 1024

module.exports = {
  get(ctx) {
    const app = ctx.app
    const id = String(ctx.req.query("id") || "")
    let r
    try {
      r = app.findRecordById("as2_messages", id)
    } catch (_) {
      return ctx.res.json(404, { message: "No such message." })
    }
    const guest = !!ctx.data.guest // of the public demo: only the prepared examples, without the headers (addresses)
    if (guest && !r.getBool("demo")) return ctx.res.json(404, { message: "No such message." })
    const nameOf = (collection, rid, field) => {
      if (!rid) return ""
      try { return app.findRecordById(collection, rid).getString(field) } catch (_) { return "" }
    }

    const vault = require(__hooks + "/lib/vault.js")   // the payload and some fields are stored encrypted
    let preview = null
    const file = r.getString("payload")
    if (file) {
      try {
        const bytes = vault.readFile(r, "payload")
        const head = []
        const n = Math.min(bytes.length, PREVIEW_BYTES)
        let binary = false
        for (let i = 0; i < n; i++) {
          const b = bytes[i]
          if (b === 0 || (b < 32 && b !== 9 && b !== 10 && b !== 13)) binary = true
          head.push(b)
        }
        preview = {
          bytes: bytes.length,
          truncated: bytes.length > PREVIEW_BYTES,
          binary,
          // Latin-1 view: every byte is one character, so UNOC (ISO 8859-1) and plain ASCII both read right
          text: binary ? "" : head.map((b) => String.fromCharCode(b)).join(""),
        }
      } catch (err) {
        preview = { error: guest ? "not readable" : String(err) }
      }
    }

    return ctx.res.json(200, {
      id: r.id,
      created: r.getString("created"),
      updated: r.getString("updated"),
      direction: r.getString("direction"),
      status: r.getString("status"),
      as2From: r.getString("as2_from"),
      as2To: r.getString("as2_to"),
      messageId: r.getString("message_id"),
      subject: vault.text(r, "subject"),
      contentType: r.getString("content_type"),
      filename: vault.text(r, "filename"),
      size: r.getInt("size"),
      mdn: r.getString("mdn"),
      mdnSigned: r.getBool("mdn_signed"),
      signed: r.getBool("signed"),
      encrypted: r.getBool("encrypted"),
      mic: r.getString("mic"),
      error: vault.text(r, "error"),
      headers: guest ? {} : vault.json(r, "headers") || {},
      partner: { id: r.getString("partner"), name: nameOf("partners", r.getString("partner"), "name") },
      identity: { id: r.getString("identity"), name: nameOf("as2_identities", r.getString("identity"), "as2_id") },
      preview,
    })
  },
}
