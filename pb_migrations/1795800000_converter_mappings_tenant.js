/// <reference path="../types.d.ts" />

// A mapping belongs to a tenant (decided with the user 2026-11-22). The partner is NOT on the mapping: partners use
// a mapping through partner_profiles.mapping (like WE20 → process code), so one mapping can serve many partners.
//   - converter_mappings.tenant: relation → tenants, required; a tenant that still has mappings can't be deleted;
//   - the mapping name is unique per tenant (it was unique in the whole app);
//   - the existing mappings go to the tenant "acme" (made here if it doesn't exist yet, so a fresh instance works).
// converter_mapping_versions is unchanged: a version belongs to its mapping, so the tenant comes through it.
// pb_hooks/tenants.pb.js checks that a partner profile's mapping has the same tenant as its partner.
migrate(
  (app) => {
    const tenants = app.findCollectionByNameOrId("tenants")
    const c = app.findCollectionByNameOrId("converter_mappings")
    c.fields.add(new RelationField({ name: "tenant", collectionId: tenants.id, maxSelect: 1, cascadeDelete: false }))
    app.save(c)

    const existing = app.findRecordsByFilter("converter_mappings", "", "", 0, 0)
    if (existing.length) {
      let acme
      try {
        acme = app.findFirstRecordByFilter("tenants", "code = 'acme'")
      } catch (_) {
        acme = new Record(tenants)
        acme.set("code", "acme")
        acme.set("name", "ACME")
        acme.set("active", true)
        app.save(acme)
      }
      for (const r of existing) {
        r.set("tenant", acme.id)
        app.save(r)
      }
    }

    c.fields.getByName("tenant").required = true
    c.indexes = ["CREATE UNIQUE INDEX idx_converter_mappings_name ON converter_mappings (tenant, name)"]
    app.save(c)
  },
  (app) => {
    const c = app.findCollectionByNameOrId("converter_mappings")
    c.indexes = ["CREATE UNIQUE INDEX idx_converter_mappings_name ON converter_mappings (name)"]
    c.fields.removeByName("tenant")
    app.save(c)
  },
)
