/// <reference path="../types.d.ts" />

// Partners: the trading partners of a tenant (the companies it sends messages to or receives them from).
// A partner belongs to one tenant; its code is unique inside that tenant (two tenants may both have "metro").
// edi_id / edi_qualifier: the partner's ID in the UNB segment, e.g. a GLN with qualifier 14.
// A tenant that still has partners can't be deleted (no cascade), so partners are not lost by mistake.
// Note: a bool field has no default in PocketBase, so a new partner starts with active = false.
// Superusers only for now: all API rules are null.
migrate(
  (app) => {
    const tenants = app.findCollectionByNameOrId("tenants")
    const partners = new Collection({
      type: "base",
      name: "partners",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { type: "relation", name: "tenant", required: true, collectionId: tenants.id, maxSelect: 1, cascadeDelete: false },
        { type: "text", name: "code", required: true, max: 50, pattern: "^[a-z0-9-]+$" },
        { type: "text", name: "name", required: true, max: 100 },
        { type: "text", name: "edi_id", max: 35 },
        { type: "text", name: "edi_qualifier", max: 4 },
        { type: "text", name: "contact_name", max: 100 },
        { type: "email", name: "contact_email" },
        { type: "text", name: "contact_phone", max: 50 },
        { type: "bool", name: "active" },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
        { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
      ],
      indexes: ["CREATE UNIQUE INDEX idx_partners_tenant_code ON partners (tenant, code)"],
    })
    app.save(partners)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId("partners"))
  },
)
