/// <reference path="../types.d.ts" />

// Tenants: the business units, the main table of the app. A tenant creates mappings and sends/receives messages
// (those tables come later and point here with a relation).
// The address is split into parts, because EDIFACT NAD needs them separately; country is an ISO 3166 2-letter code.
// Note: a bool field has no default in PocketBase, so a new tenant starts with active = false.
// Superusers only for now: all API rules are null.
migrate(
  (app) => {
    const tenants = new Collection({
      type: "base",
      name: "tenants",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { type: "text", name: "code", required: true, max: 50, pattern: "^[a-z0-9-]+$" },
        { type: "text", name: "name", required: true, max: 100 },
        { type: "text", name: "street", max: 200 },
        { type: "text", name: "city", max: 100 },
        { type: "text", name: "postal_code", max: 20 },
        { type: "text", name: "country", max: 2, pattern: "^[A-Z]{2}$" },
        { type: "text", name: "contact_name", max: 100 },
        { type: "email", name: "contact_email" },
        { type: "text", name: "contact_phone", max: 50 },
        { type: "bool", name: "active" },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
        { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
      ],
      indexes: [
        "CREATE UNIQUE INDEX idx_tenants_code ON tenants (code)",
        "CREATE UNIQUE INDEX idx_tenants_name ON tenants (name)",
      ],
    })
    app.save(tenants)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId("tenants"))
  },
)
