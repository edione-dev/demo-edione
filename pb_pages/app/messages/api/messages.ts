// /app/messages/api/messages: the messages list for /app/messages/. Superusers only (../../+middleware.js).
// GET ?partner=&direction=inbound|outbound&status=&type=&env=test|prod&period=24h|7d|30d|all&q=&limit=1..500&page=1..
// → { now, items: [...], counts: { <status>: n, all: n }, options: { partners, types }, page, pages, total }, newest
// first. One page of `limit` messages; total = the messages with every filter (status too).
// counts use every filter except status, so the status chips show what each one would give.
// No file contents here: the page asks api/message?id= for one message.
const STATUSES = ["received", "converted", "delivered", "waiting_pickup", "picked_up", "failed"]
const PERIODS = { "24h": 1, "7d": 7, "30d": 30 }

module.exports = {
  get(ctx) {
    const app = ctx.app
    const q = (name) => String(ctx.req.query(name) || "").trim()
    const limit = Math.min(Math.max(parseInt(q("limit") || "200", 10) || 200, 1), 500)

    // Names for the ids (small tables: read once)
    const byId = (collection, sort, pick) => {
      const out = {}
      for (const r of app.findRecordsByFilter(collection, "", sort, 0, 0)) out[r.id] = pick(r)
      return out
    }
    const partners = byId("partners", "name", (r) => ({ id: r.id, code: r.getString("code"), name: r.getString("name") }))
    const senders = byId("senders", "name", (r) => r.getString("name"))

    // The filter, twice: PocketBase syntax for the list, SQL for the counts (the same columns)
    const pb = []
    const sql = []
    const params = {}
    const add = (pbPart, sqlPart, name, value) => { pb.push(pbPart); sql.push(sqlPart); params[name] = value }

    // guests of the public demo: the prepared examples, however old they are, and their own tests
    const guest = !!ctx.data.guest
    const mine = guest ? require(__hooks + "/lib/guest.js").visible(ctx.data.guestHash) : null
    if (mine) { pb.push(mine.pb); sql.push(mine.sql); Object.assign(params, mine.params) }

    const partner = q("partner")
    if (partners[partner]) add("partner = {:partner}", "[[partner]] = {:partner}", "partner", partner)
    const direction = q("direction")
    if (direction === "inbound" || direction === "outbound") add("direction = {:direction}", "[[direction]] = {:direction}", "direction", direction)
    const type = q("type").toUpperCase().slice(0, 20)
    if (type) add("message_type = {:type}", "[[message_type]] = {:type}", "type", type)
    const env = q("env")
    if (env === "test") { pb.push("test = true"); sql.push("[[test]] = TRUE") }
    if (env === "prod") { pb.push("test = false"); sql.push("[[test]] = FALSE") }
    const period = q("period") || "7d"
    if (PERIODS[period] && !guest) {
      const since = new Date(Date.now() - PERIODS[period] * 86400000).toISOString().replace("T", " ")
      add("created >= {:since}", "[[created]] >= {:since}", "since", since)
    }
    const text = q("q").slice(0, 100)
    if (text) {
      // file name and error are stored encrypted (lib/vault.js): the search finds the external id and the id only
      pb.push("(external_id ~ {:q} || id = {:qid})")
      sql.push("([[external_id]] LIKE {:ql} OR [[id]] = {:qid})")
      params.q = text
      params.ql = "%" + text.replace(/[\\%_]/g, (c) => "\\" + c) + "%"
      params.qid = text
    }

    const counts = { all: 0 }
    for (const s of STATUSES) {
      const where = sql.concat("[[status]] = {:st}").join(" AND ")
      counts[s] = app.countRecords("messages", $dbx.exp(where, Object.assign({}, params, { st: s })))
      counts.all += counts[s]
    }

    const status = q("status")
    if (STATUSES.includes(status)) { pb.push("status = {:status}"); params.status = status }
    // the page: total from the counts, so a page past the end shows the last one
    const total = STATUSES.includes(status) ? counts[status] : counts.all
    const pages = Math.max(1, Math.ceil(total / limit))
    const page = Math.min(Math.max(parseInt(q("page") || "1", 10) || 1, 1), pages)
    const records = app.findRecordsByFilter("messages", pb.join(" && "), "-created", limit, (page - 1) * limit, params)

    const vault = require(__hooks + "/lib/vault.js")
    const items = records.map((r) => {
      const p = partners[r.getString("partner")]
      return {
        id: r.id,
        created: r.getString("created"),
        direction: r.getString("direction"),
        status: r.getString("status"),
        type: r.getString("message_type"),
        test: r.getBool("test"),
        partner: p ? p.name : "",
        externalId: r.getString("external_id"),
        filename: vault.text(r, "filename"),
        size: r.getInt("size"),
        via: r.getString("flow") ? "flow " + r.getString("flow") : guest ? "" : senders[r.getString("sender")] || "",
        hasInput: !!r.getString("input"),
        hasOutput: !!r.getString("output"),
        tries: r.getInt("tries"),
        error: vault.text(r, "error"),
      }
    })

    // The choices for the filters: every partner, and the message types seen so far
    const types = []
    try {
      const rows = arrayOf(new DynamicModel({ t: "" }))
      app.db().newQuery("SELECT DISTINCT message_type AS t FROM messages WHERE message_type != ''" + (mine ? " AND " + mine.sql : "") + " ORDER BY t").bind(mine ? mine.params : {}).all(rows)
      for (const row of rows) types.push(row.t)
    } catch (_) {}

    return ctx.res.json(200, {
      now: new Date().toISOString(),
      items,
      counts,
      page,
      pages,
      total,
      options: {
        partners: Object.values(partners),
        types,
      },
    })
  },
}
