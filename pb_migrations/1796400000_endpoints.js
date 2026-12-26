/// <reference path="../types.d.ts" />

// Endpoints, build step 1 (endpoints.md, section 2): the endpoints table, the profiles' "from" / "to" endpoints,
// and the messages table (the business message moving through a flow).
//
// endpoints: how a message comes in or goes out. Owned by the firm (tenant; partner empty, e.g. the ERP) or by a
// partner. direction: in (into P1) / out (from P1); caller: them (they call our URL) / us (we call theirs).
//   in + them  = the ERP pushes to us: POST /api/in/{code} (pb_hooks/endpoints.pb.js)
//   out + us   = we push (later); out + them = a pull mailbox (later); in + us = we poll (later)
// - code: in our URLs (/api/in/{code}); unique; lowercase letters, digits, "-".
// - secret: for when WE call (password, API key, client secret); sealed, write-only (later: refused until then).
// - key_hash: for when THEY call: the SHA-256 (hex) of the key we gave them; the key itself is never stored.
// - test: a test endpoint (its own row, URL and secret; decided 2026-11-26).
// partner_profiles: from_endpoint (where the message comes from), to_endpoint (where it goes),
//   to_endpoint_test (where it goes while the profile is in test). The profile's "test" bool stays (decided).
// messages: one record per business message. status: received → converted → delivered / waiting_pickup →
//   picked_up; or failed. external_id: the sender's own ID (X-Message-Id), unique per endpoint, for resends.
//   input / output: protected files (the original, the converted message).
// Superusers only: all API rules are null.
migrate(
  (app) => {
    const tenants = app.findCollectionByNameOrId("tenants")
    const partners = app.findCollectionByNameOrId("partners")

    const endpoints = new Collection({
      type: "base",
      name: "endpoints",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { type: "relation", name: "tenant", required: true, collectionId: tenants.id, maxSelect: 1, cascadeDelete: false },
        { type: "relation", name: "partner", collectionId: partners.id, maxSelect: 1, cascadeDelete: false },
        { type: "text", name: "code", required: true, max: 64, pattern: "^[a-z0-9][a-z0-9-]*$" },
        { type: "text", name: "name", max: 200 },
        { type: "select", name: "protocol", required: true, maxSelect: 1, values: ["http", "as2"] },
        { type: "select", name: "direction", required: true, maxSelect: 1, values: ["in", "out"] },
        { type: "select", name: "caller", required: true, maxSelect: 1, values: ["them", "us"] },
        { type: "url", name: "url" },
        { type: "select", name: "method", maxSelect: 1, values: ["POST", "PUT", "GET"] },
        { type: "select", name: "format", maxSelect: 1, values: ["json", "xml", "csv", "edifact"] },
        { type: "json", name: "headers", maxSize: 10000 },
        { type: "select", name: "auth", required: true, maxSelect: 1, values: ["none", "basic", "api_key", "bearer", "oauth2", "hmac"] },
        { type: "json", name: "auth_config", maxSize: 10000 },
        { type: "text", name: "secret", max: 10000 },
        { type: "text", name: "key_hash", max: 64, pattern: "^([0-9a-f]{64})?$" },
        { type: "bool", name: "test" },
        { type: "number", name: "timeout_s", onlyInt: true, min: 0, max: 60 },
        { type: "number", name: "max_tries", onlyInt: true, min: 0, max: 100 },
        { type: "bool", name: "active" },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
        { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
      ],
      indexes: [
        "CREATE UNIQUE INDEX idx_endpoints_code ON endpoints (code)",
        "CREATE INDEX idx_endpoints_tenant ON endpoints (tenant)",
      ],
    })
    app.save(endpoints)

    const profiles = app.findCollectionByNameOrId("partner_profiles")
    for (const name of ["from_endpoint", "to_endpoint", "to_endpoint_test"]) {
      profiles.fields.add(new RelationField({ name, collectionId: endpoints.id, maxSelect: 1, cascadeDelete: false }))
    }
    app.save(profiles)

    const messages = new Collection({
      type: "base",
      name: "messages",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { type: "relation", name: "tenant", required: true, collectionId: tenants.id, maxSelect: 1, cascadeDelete: false },
        { type: "relation", name: "partner", collectionId: partners.id, maxSelect: 1, cascadeDelete: false },
        { type: "relation", name: "profile", collectionId: profiles.id, maxSelect: 1, cascadeDelete: false },
        { type: "relation", name: "endpoint", collectionId: endpoints.id, maxSelect: 1, cascadeDelete: false },
        { type: "select", name: "direction", required: true, maxSelect: 1, values: ["inbound", "outbound"] },
        { type: "text", name: "message_type", max: 20 },
        { type: "bool", name: "test" },
        { type: "select", name: "status", required: true, maxSelect: 1,
          values: ["received", "converted", "delivered", "waiting_pickup", "picked_up", "failed"] },
        { type: "text", name: "external_id", max: 255 },
        { type: "text", name: "content_type", max: 255 },
        { type: "text", name: "filename", max: 255 },
        { type: "number", name: "size", onlyInt: true, min: 0 },
        { type: "file", name: "input", maxSelect: 1, maxSize: 10 * 1024 * 1024, protected: true },
        { type: "file", name: "output", maxSelect: 1, maxSize: 10 * 1024 * 1024, protected: true },
        { type: "json", name: "headers", maxSize: 20000 },
        { type: "text", name: "error", max: 2000 },
        { type: "number", name: "tries", onlyInt: true, min: 0 },
        { type: "date", name: "next_try" },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
        { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
      ],
      indexes: [
        "CREATE UNIQUE INDEX idx_messages_endpoint_external_id ON messages (endpoint, external_id) WHERE external_id != ''",
        "CREATE INDEX idx_messages_tenant_created ON messages (tenant, created)",
        "CREATE INDEX idx_messages_status_next_try ON messages (status, next_try)",
      ],
    })
    app.save(messages)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId("messages"))
    const profiles = app.findCollectionByNameOrId("partner_profiles")
    for (const name of ["from_endpoint", "to_endpoint", "to_endpoint_test"]) profiles.fields.removeByName(name)
    app.save(profiles)
    app.delete(app.findCollectionByNameOrId("endpoints"))
  },
)
