/// <reference path="../types.d.ts" />

// The structures catalog (converter.md, "Structures catalog", step 1; 2026-12-06): the schemas a mapping can use on
// either side, uploaded once and reused. Only the uploaded ones live here (XSD, JSON Schema; later a partner's own
// guide): the EDIFACT messages come from the directories in pb_hooks/data/edifact/ (pb_hooks/lib/structures.js),
// made from the edifact-lsp XML, and are listed next to these on /app/mappings/structures/.
// Superusers only (no API rules), like the mappings.
migrate(
  (app) => {
    const c = new Collection({
      type: "base",
      name: "structures",
      fields: [
        { type: "text", name: "name", required: true, max: 100 },
        { type: "select", name: "kind", required: true, maxSelect: 1, values: ["xsd", "json-schema"] },
        { type: "text", name: "description", max: 2000 },
        { type: "text", name: "fileName", max: 200 },
        { type: "text", name: "content", required: true, max: 5000000 },
        { type: "text", name: "root", max: 200 },
        { type: "text", name: "createdBy", max: 200 },
        { type: "text", name: "updatedBy", max: 200 },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
        { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
      ],
      indexes: ["CREATE UNIQUE INDEX idx_structures_name ON structures (name)"],
    })
    app.save(c)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId("structures"))
  },
)
