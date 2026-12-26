// /app/as2/api/messages: the newest AS2 messages for the monitor page. Superusers only (../../+middleware.js).
// GET ?status=received|rejected&direction=in|out&q=<text in message id, AS2 IDs, file name, error>&limit=1..500&page=1..
// → { now, items: [...], counts: { today: { received, rejected }, total, received, rejected }, page, pages, total },
// newest first. One page of `limit` messages; total = the messages with every filter (status too).
// counts.received / counts.rejected (all time, with the direction and search filters, not the status) feed the
// status tabs. No payloads here: the
// page asks /app/as2/api/message?id= for one message.
module.exports = {
  get(ctx) {
    const app = ctx.app
    const q = { get: (name) => String(ctx.req.query(name) || "") }
    const limit = Math.min(Math.max(parseInt(q.get("limit") || "100", 10) || 100, 1), 500)

    const parts = []
    const params = {}
    // guests of the public demo: the prepared examples only
    const guest = !!ctx.data.guest
    if (guest) parts.push("demo = true")
    const status = q.get("status") || ""
    if (status === "received" || status === "rejected") { parts.push("status = {:status}"); params.status = status }
    const direction = q.get("direction") || ""
    if (direction === "in" || direction === "out") { parts.push("direction = {:direction}"); params.direction = direction }
    const text = (q.get("q") || "").trim().slice(0, 100)
    if (text) {
      // file name, error and subject are stored encrypted (lib/vault.js): not searchable
      parts.push("(message_id ~ {:q} || as2_from ~ {:q} || as2_to ~ {:q})")
      params.q = text
    }
    // the same filters as SQL, without the status: the counts on the status tabs
    const sql = guest ? ["demo = TRUE"] : []
    if (params.direction) sql.push("direction = {:direction}")
    if (text) sql.push("(" + ["message_id", "as2_from", "as2_to"].map((c) => c + " LIKE {:like} ESCAPE '\\'").join(" OR ") + ")")
    const sqlParams = { direction: params.direction || "", like: "%" + text.replace(/[\\%_]/g, "\\$&") + "%" }
    const countStatus = (st) => app.countRecords("as2_messages",
      $dbx.exp(sql.concat("status = '" + st + "'").join(" AND "), sqlParams))

    // the page: total (with the status filter) from the counts, so a page past the end shows the last one
    const total = status === "received" || status === "rejected" ? countStatus(status) : countStatus("received") + countStatus("rejected")
    const pages = Math.max(1, Math.ceil(total / limit))
    const page = Math.min(Math.max(parseInt(q.get("page") || "1", 10) || 1, 1), pages)
    const records = app.findRecordsByFilter("as2_messages", parts.join(" && "), "-created", limit, (page - 1) * limit, params)

    const names = {}
    const nameOf = (collection, id, field) => {
      if (!id) return ""
      const key = collection + ":" + id
      if (!(key in names)) {
        try { names[key] = app.findRecordById(collection, id).getString(field) } catch (_) { names[key] = "" }
      }
      return names[key]
    }

    const vault = require(__hooks + "/lib/vault.js")   // some fields are stored encrypted
    const items = records.map((r) => ({
      id: r.id,
      created: r.getString("created"),
      direction: r.getString("direction"),
      status: r.getString("status"),
      as2From: r.getString("as2_from"),
      as2To: r.getString("as2_to"),
      messageId: r.getString("message_id"),
      filename: vault.text(r, "filename"),
      size: r.getInt("size"),
      mdn: r.getString("mdn"),
      mdnSigned: r.getBool("mdn_signed"),
      signed: r.getBool("signed"),
      encrypted: r.getBool("encrypted"),
      error: vault.text(r, "error"),
      hasPayload: !!r.getString("payload"),
      partner: nameOf("partners", r.getString("partner"), "name"),
    }))

    // "today" in UTC, as PocketBase stores the dates
    const today = new Date().toISOString().slice(0, 10) + " 00:00:00.000Z"
    const count = (filter, p) => app.countRecords("as2_messages", $dbx.exp(filter + (guest ? " AND demo = TRUE" : ""), p))
    const counts = {
      today: {
        received: count("status = 'received' AND created >= {:d}", { d: today }),
        rejected: count("status = 'rejected' AND created >= {:d}", { d: today }),
      },
      total: count("1 = 1", {}),
      received: countStatus("received"),
      rejected: countStatus("rejected"),
    }
    return ctx.res.json(200, { now: new Date().toISOString(), items, counts, page, pages, total })
  },
}
