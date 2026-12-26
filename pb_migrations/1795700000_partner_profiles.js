/// <reference path="../types.d.ts" />

// Partner profiles (like WE20 in SAP): which message types a partner may send to us (inbound) or get from us
// (outbound). A message with no active profile for (partner, direction, message_type) is refused.
// One profile per (partner, direction, message_type). The tenant comes through the partner (partner.tenant).
// version: the EDIFACT directory, e.g. D96A, D01B. mapping: which mapping to use (optional, set later).
// test: sets the test indicator in UNB. A bool field has no default, so active starts false.
// Deleting a partner deletes its profiles; deleting a mapping only clears the link.
// Superusers only for now: all API rules are null.
migrate(
  (app) => {
    const partners = app.findCollectionByNameOrId("partners")
    const mappings = app.findCollectionByNameOrId("converter_mappings")
    const profiles = new Collection({
      type: "base",
      name: "partner_profiles",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { type: "relation", name: "partner", required: true, collectionId: partners.id, maxSelect: 1, cascadeDelete: true },
        { type: "select", name: "direction", required: true, maxSelect: 1, values: ["outbound", "inbound"] },
        { type: "text", name: "message_type", required: true, max: 6, pattern: "^[A-Z]{6}$" },
        { type: "text", name: "version", required: true, max: 4, pattern: "^D[0-9]{2}[A-Z]$" },
        { type: "relation", name: "mapping", collectionId: mappings.id, maxSelect: 1, cascadeDelete: false },
        { type: "bool", name: "test" },
        { type: "bool", name: "active" },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
        { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
      ],
      indexes: [
        "CREATE UNIQUE INDEX idx_partner_profiles_key ON partner_profiles (partner, direction, message_type)",
      ],
    })
    app.save(profiles)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId("partner_profiles"))
  },
)
