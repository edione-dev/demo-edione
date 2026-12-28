/// <reference path="../types.d.ts" />

// Staff read access (endpoints.md: an employee of the firm fetches the original or converted files, e.g. in Excel).
//
// staff: the firm's employees, an auth table. They sign in ONLY with an API token (pbt_…) the consultant makes in
// the admin UI (Settings → API tokens: owner collection "staff", scope "staff:files", an expiry). Password login is
// off. tenant: the business unit whose files the employee may read. active: false blocks the employee (all tokens).
// fetch_log: one record per file fetched (who, which message, which part, from where).
// Superusers only: all API rules are null.
migrate(
  (app) => {
    const tenants = app.findCollectionByNameOrId("tenants")
    const staff = new Collection({
      type: "auth",
      name: "staff",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      passwordAuth: { enabled: false },
      fields: [
        { type: "relation", name: "tenant", required: true, collectionId: tenants.id, maxSelect: 1, cascadeDelete: false },
        { type: "text", name: "name", max: 200 },
        { type: "bool", name: "active" },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
        { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
      ],
    })
    app.save(staff)

    const messages = app.findCollectionByNameOrId("messages")
    const log = new Collection({
      type: "base",
      name: "fetch_log",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { type: "relation", name: "tenant", required: true, collectionId: tenants.id, maxSelect: 1, cascadeDelete: false },
        { type: "relation", name: "staff", required: true, collectionId: staff.id, maxSelect: 1, cascadeDelete: false },
        { type: "relation", name: "message", collectionId: messages.id, maxSelect: 1, cascadeDelete: false },
        { type: "select", name: "part", maxSelect: 1, values: ["input", "output", "list"] },
        { type: "text", name: "filename", max: 255 },
        { type: "number", name: "size", onlyInt: true, min: 0 },
        { type: "text", name: "ip", max: 64 },
        { type: "text", name: "user_agent", max: 255 },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
      ],
      indexes: ["CREATE INDEX idx_fetch_log_tenant_created ON fetch_log (tenant, created)"],
    })
    app.save(log)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId("fetch_log"))
    app.delete(app.findCollectionByNameOrId("staff"))
  },
)
