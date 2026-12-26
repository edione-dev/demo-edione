/// <reference path="../types.d.ts" />

// partners: the EDI ID with its qualifier is unique inside a tenant (e.g. one GLN = one partner). Only when the
// EDI ID is filled in: many partners have none (no GLN, no EDIFACT), and they don't count. The same company may be
// a partner of two tenants, so the tenant is part of the index.
// Fails if two partners of one tenant already have the same EDI ID and qualifier: fix those first.
migrate(
  (app) => {
    const partners = app.findCollectionByNameOrId("partners")
    partners.addIndex("idx_partners_tenant_edi", true, "tenant, edi_id, edi_qualifier", "edi_id != ''")
    app.save(partners)
  },
  (app) => {
    const partners = app.findCollectionByNameOrId("partners")
    partners.removeIndex("idx_partners_tenant_edi")
    app.save(partners)
  },
)
