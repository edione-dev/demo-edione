/// <reference path="../types.d.ts" />

// No more tenants (decided 2026-11-29): one instance per firm, so the tenant layer bought nothing. This migration
//   1. drops the `tenant` field (and the indexes that use it) from every table that has one; the unique indexes that
//      had the tenant in front now hold without it (partner code, AS2 ID, EDI ID + qualifier; mapping name),
//   2. keeps ONE tenant record as the firm's own data (name, address, contact: EDIFACT NAD needs them) and renames the
//      table to `company`, without code and active. The one kept: the tenant with the most partners (the oldest on a
//      tie). The others are deleted; nothing pointed to them any more after step 1.
// It fails (and changes nothing) when two tenants had a partner with the same code, AS2 ID or EDI ID, or a mapping with
// the same name: rename one first. Checked on PH 2026-11-29: no clashes.
// pb_hooks/company.pb.js keeps the company to one record.
const TABLES = ["partners", "converter_mappings", "endpoints", "senders", "as2_identities", "messages", "as2_messages", "staff", "fetch_log"]

// the indexes that replace the ones with the tenant in them
const NEW_INDEXES = {
  partners: [
    "CREATE UNIQUE INDEX idx_partners_code ON partners (code)",
    "CREATE UNIQUE INDEX idx_partners_as2_id ON partners (as2_id) WHERE as2_id != ''",
    "CREATE UNIQUE INDEX idx_partners_edi ON partners (edi_id, edi_qualifier) WHERE edi_id != ''",
  ],
  converter_mappings: ["CREATE UNIQUE INDEX idx_converter_mappings_name ON converter_mappings (name)"],
  messages: ["CREATE INDEX idx_messages_created ON messages (created)"],
  as2_messages: ["CREATE INDEX idx_as2_messages_created ON as2_messages (created)"],
  fetch_log: ["CREATE INDEX idx_fetch_log_created ON fetch_log (created)"],
}

migrate(
  (app) => {
    // the tenant to keep: the most partners, then the oldest
    const tenants = app.findRecordsByFilter("tenants", "", "created", 0, 0)
    let keep = null
    let most = -1
    for (const t of tenants) {
      const n = app.countRecords("partners", $dbx.hashExp({ tenant: t.id }))
      if (n > most) { keep = t; most = n }
    }

    // 1. the tenant fields: the indexes first (SQLite can't drop a column an index uses), then the field
    for (const name of TABLES) {
      const c = app.findCollectionByNameOrId(name)
      if (!c.fields.getByName("tenant")) continue
      c.indexes = c.indexes.filter((ix) => !/\btenant\b/.test(ix)).concat(NEW_INDEXES[name] || [])
      app.save(c)
      c.fields.removeByName("tenant")
      app.save(c)
    }

    // 2. tenants → company: one record
    for (const t of tenants) if (!keep || t.id !== keep.id) app.delete(t)
    const c = app.findCollectionByNameOrId("tenants")
    c.name = "company"
    c.indexes = []
    c.fields.removeByName("code")
    c.fields.removeByName("active")
    app.save(c)
  },
  (app) => {
    // back: tenants again (code + active), and every table points to the one company record again. The old
    // indexes with the tenant in front are not rebuilt.
    const c = app.findCollectionByNameOrId("company")
    c.name = "tenants"
    c.fields.add(new TextField({ name: "code", max: 50, pattern: "^[a-z0-9-]+$" }))
    c.fields.add(new BoolField({ name: "active" }))
    app.save(c)
    const all = app.findRecordsByFilter("tenants", "", "created", 0, 0)
    for (const t of all) {
      t.set("code", t.getString("code") || "main")
      t.set("active", true)
      app.save(t)
    }
    c.indexes = ["CREATE UNIQUE INDEX idx_tenants_code ON tenants (code)", "CREATE UNIQUE INDEX idx_tenants_name ON tenants (name)"]
    app.save(c)
    const main = all[0]
    for (const name of TABLES) {
      const t = app.findCollectionByNameOrId(name)
      t.fields.add(new RelationField({ name: "tenant", collectionId: c.id, maxSelect: 1, cascadeDelete: false }))
      t.indexes = t.indexes.filter((ix) => !(NEW_INDEXES[name] || []).includes(ix))
      app.save(t)
      if (main) app.db().newQuery("UPDATE " + name + " SET tenant = {:t}").bind({ t: main.id }).execute()
    }
  },
)
