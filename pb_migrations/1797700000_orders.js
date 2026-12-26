/// <reference path="../types.d.ts" />

// A small orders table, to test flows with a hook trigger (FLOWS.md): e.g. the ERP writes an order through the record
// API; when it is released, the flow aza/order-globex sends it to Globex. Superusers only (no rules) for now.
migrate(
  (app) => {
    const partners = app.findCollectionByNameOrId("partners")
    app.save(new Collection({
      type: "base",
      name: "orders",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { type: "text", name: "number", required: true, max: 35 },
        { type: "relation", name: "partner", collectionId: partners.id, maxSelect: 1, cascadeDelete: false },
        { type: "text", name: "store_gln", max: 13 },
        { type: "date", name: "delivery_date" },
        { type: "json", name: "lines", maxSize: 1024 * 1024 },
        { type: "select", name: "status", required: true, maxSelect: 1, values: ["draft", "released"] },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
        { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
      ],
      indexes: ["CREATE UNIQUE INDEX idx_orders_number ON orders (number)"],
    }))
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId("orders"))
  },
)
