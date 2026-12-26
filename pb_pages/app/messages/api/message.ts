// /app/messages/api/message?id=<messages id>: one message for the detail panel of /app/messages/.
// Superusers only (../../+middleware.js). → every field with names for the links, the headers, and a text preview of
// input and output (the first 64 KB each; the whole file comes from /app/messages/file/{id}/{part}, a hook in
// pb_hooks/messages_ui.pb.js, so the bytes stay unchanged).
const PREVIEW_BYTES = 64 * 1024

module.exports = {
  get(ctx) {
    const app = ctx.app
    let r
    try {
      r = app.findRecordById("messages", String(ctx.req.query("id") || ""))
    } catch (_) {
      return ctx.res.json(404, { message: "No such message." })
    }
    const guest = !!ctx.data.guest // of the public demo: only the prepared examples and their own tests, without the headers (addresses)
    if (guest && !require(__hooks + "/lib/guest.js").maySee(r, ctx.data.guestHash)) return ctx.res.json(404, { message: "No such message." })
    const find = (collection, id) => {
      if (!id) return null
      try { return app.findRecordById(collection, id) } catch (_) { return null }
    }

    const vault = require(__hooks + "/lib/vault.js")   // the files and some fields are stored encrypted
    const preview = (field) => {
      const file = r.getString(field)
      if (!file) return null
      try {
        const bytes = vault.readFile(r, field)
        const n = Math.min(bytes.length, PREVIEW_BYTES)
        const head = []
        let binary = false
        for (let i = 0; i < n; i++) {
          const b = bytes[i]
          if (b === 0 || (b < 32 && b !== 9 && b !== 10 && b !== 13)) binary = true
          head.push(b)
        }
        // UTF-8 when it decodes cleanly (XML, JSON), else Latin-1 (UNOC EDIFACT): every byte one character
        let text = ""
        if (!binary) {
          const latin1 = head.map((b) => String.fromCharCode(b)).join("")
          try { text = decodeURIComponent(escape(latin1)) } catch (_) { text = latin1 }
        }
        return { file, bytes: bytes.length, truncated: bytes.length > PREVIEW_BYTES, binary, text }
      } catch (err) {
        return { file, error: guest ? "not readable" : String(err) }
      }
    }

    // the firm's own name: "us" in "AZA Group → us"
    const company = app.findRecordsByFilter("company", "", "created", 1, 0)[0] || null
    const partner = find("partners", r.getString("partner"))
    const sender = guest ? null : find("senders", r.getString("sender"))

    return ctx.res.json(200, {
      id: r.id,
      created: r.getString("created"),
      updated: r.getString("updated"),
      direction: r.getString("direction"),
      status: r.getString("status"),
      type: r.getString("message_type"),
      test: r.getBool("test"),
      externalId: r.getString("external_id"),
      contentType: r.getString("content_type"),
      filename: vault.text(r, "filename"),
      size: r.getInt("size"),
      tries: r.getInt("tries"),
      nextTry: r.getString("next_try"),
      error: vault.text(r, "error"),
      headers: guest ? {} : vault.json(r, "headers") || {},
      company: company ? { name: company.getString("name") } : null,
      partner: partner ? { id: partner.id, name: partner.getString("name"), code: partner.getString("code") } : null,
      flow: r.getString("flow"),
      sender: sender ? { id: sender.id, name: sender.getString("name") } : null,
      input: preview("input"),
      output: preview("output"),
    })
  },
}
