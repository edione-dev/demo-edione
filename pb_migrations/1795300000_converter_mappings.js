/// <reference path="../types.d.ts" />

// /converter's mappings, as in the edi_converter repo (mappings + mapping_versions): each Save is a new version with
// its author and note. A mapping keeps its source XSD (the user uploads it), the global element it starts from, the
// target structure (ORDERS_D96A / ORDERS_D01B) and the rules in the repo's format (see pb_pages/converter).
// Superusers only: all API rules are null; the page saves through /converter/api/mappings.
migrate(
  (app) => {
    const superuserOnly = { listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null }

    const mappings = new Collection(Object.assign({
      type: "base",
      name: "converter_mappings",
      fields: [
        { type: "text", name: "name", required: true, max: 100 },
        { type: "text", name: "sourceName", max: 200 },
        { type: "text", name: "sourceXsd", required: true, max: 5000000 },
        { type: "text", name: "sourceRoot", required: true, max: 200 },
        { type: "select", name: "target", required: true, maxSelect: 1, values: ["ORDERS_D96A", "ORDERS_D01B"] },
        { type: "json", name: "rules", maxSize: 2000000 },
        { type: "number", name: "version", min: 0, onlyInt: true },
        { type: "text", name: "updatedBy", max: 200 },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
        { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
      ],
      indexes: ["CREATE UNIQUE INDEX idx_converter_mappings_name ON converter_mappings (name)"],
    }, superuserOnly))
    app.save(mappings)

    // every saved version in full, so History can load any of them (the XSD may change between versions)
    const versions = new Collection(Object.assign({
      type: "base",
      name: "converter_mapping_versions",
      fields: [
        { type: "relation", name: "mapping", required: true, collectionId: mappings.id, maxSelect: 1, cascadeDelete: true },
        { type: "number", name: "version", required: true, min: 1, onlyInt: true },
        { type: "text", name: "sourceName", max: 200 },
        { type: "text", name: "sourceXsd", required: true, max: 5000000 },
        { type: "text", name: "sourceRoot", required: true, max: 200 },
        { type: "select", name: "target", required: true, maxSelect: 1, values: ["ORDERS_D96A", "ORDERS_D01B"] },
        { type: "json", name: "rules", maxSize: 2000000 },
        { type: "text", name: "author", max: 200 },
        { type: "text", name: "note", max: 500 },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
      ],
      indexes: ["CREATE UNIQUE INDEX idx_converter_mapping_versions ON converter_mapping_versions (mapping, version)"],
    }, superuserOnly))
    app.save(versions)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId("converter_mapping_versions"))
    app.delete(app.findCollectionByNameOrId("converter_mappings"))
  },
)
