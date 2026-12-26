/// <reference path="../types.d.ts" />

// Messages at rest (lib/vault.js): encrypted with the secret DATA_KEY, and kept at most 30 days.
// - Every save of messages, as2_messages, orders, fetch_log (record API, admin UI, hooks): the text and JSON fields
//   named in vault.FIELDS are sealed. API answers (and so the admin UI) show them opened.
// - Cron vault_purge (every day 03:30 UTC): deletes the records older than 30 days, with their files
//   (not the prepared examples of the public demo: the field demo).
// - Cron vault_fix (Sundays 04:30 UTC, or run it from the admin UI → Settings → Crons): seals what is still plain
//   (older records, a file uploaded in the admin UI).

const VAULT_TABLES = ["messages", "as2_messages", "orders", "fetch_log"]

onRecordCreate((e) => {
  require(`${__hooks}/lib/vault.js`).sealRecord(e.record)
  e.next()
}, ...VAULT_TABLES)

onRecordUpdate((e) => {
  require(`${__hooks}/lib/vault.js`).sealRecord(e.record)
  e.next()
}, ...VAULT_TABLES)

onRecordEnrich((e) => {
  require(`${__hooks}/lib/vault.js`).openRecord(e.record)
  e.next()
}, ...VAULT_TABLES)

cronAdd("vault_purge", "30 3 * * *", () => {
  const DAYS = 30
  const cutoff = new Date(Date.now() - DAYS * 86400000).toISOString().replace("T", " ")
  // fetch_log first: it points to messages
  for (const t of ["fetch_log", "messages", "as2_messages", "orders"]) {
    let n = 0
    // the prepared examples of the public demo stay (messages.demo, lib/guest.js)
    const old = "created < {:c}" + (t === "messages" || t === "as2_messages" ? " && demo = false" : "")
    for (;;) {
      const rows = $app.findRecordsByFilter(t, old, "created", 200, 0, { c: cutoff })
      if (!rows.length) break
      for (const r of rows) {
        try { $app.delete(r); n++ } catch (err) { $app.logger().error("Vault: deleting an old record failed", "table", t, "id", r.id, "error", String(err)) }
      }
      if (rows.length < 200) break
    }
    if (n) $app.logger().info("Vault: old records deleted", "table", t, "count", n, "olderThanDays", DAYS)
  }
})

cronAdd("vault_fix", "30 4 * * 0", () => {
  const vault = require(`${__hooks}/lib/vault.js`)
  for (const t of ["messages", "as2_messages", "orders", "fetch_log"]) {
    let n = 0, failed = 0
    for (let offset = 0; ; offset += 200) {
      const rows = $app.findRecordsByFilter(t, "", "created", 200, offset)
      for (const r of rows) {
        try { if (vault.fix(r)) n++ } catch (err) {
          failed++
          $app.logger().error("Vault: sealing an old record failed", "table", t, "id", r.id, "error", String(err))
        }
      }
      if (rows.length < 200) break
    }
    if (n || failed) $app.logger().info("Vault: old records sealed", "table", t, "count", n, "failed", failed)
  }
})
