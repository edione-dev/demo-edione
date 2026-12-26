/// <reference path="../types.d.ts" />

// AS2, step 1: receive plain messages (no signature, no encryption) and answer an unsigned sync MDN.
//
// partners.as2_id: the partner's AS2 ID: the AS2-From of what it sends us, the AS2-To of what we send it. Unique
// inside a tenant (empty = no AS2 yet). Later on partners too: the partner's URL and certificate (steps 3 and up).
//
// as2_messages: one record per AS2 message, in or out (out comes later). The pb_hooks/as2.pb.js route saves an
// incoming message here only when AS2-To is one of our active identities (so the tenant is known); anything else
// is answered and logged, not saved.
// - status: received (saved, MDN "processed"), rejected (known identity, but refused: e.g. unknown partner, signed
//   or encrypted content before steps 3-4, async MDN asked).
// - message_id: the AS2 Message-ID, without < >. A resend of the same message_id from the same partner is not
//   saved again (MDN "processed/warning: duplicate-document").
// - payload: the content as it came (EDIFACT, XML, …), a protected file (superusers only, like the whole table).
// - mdn: the disposition we answered, e.g. "automatic-action/MDN-sent-automatically; processed".
// - headers: the AS2 and MIME headers we got (no body).
// Superusers only: all API rules are null.
migrate(
  (app) => {
    const partners = app.findCollectionByNameOrId("partners")
    partners.fields.add(new TextField({ name: "as2_id", max: 128, pattern: "^[!-~]*$" }))
    partners.addIndex("idx_partners_tenant_as2_id", true, "tenant, as2_id", "as2_id != ''")
    app.save(partners)

    const tenants = app.findCollectionByNameOrId("tenants")
    const identities = app.findCollectionByNameOrId("as2_identities")
    const messages = new Collection({
      type: "base",
      name: "as2_messages",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { type: "relation", name: "tenant", required: true, collectionId: tenants.id, maxSelect: 1, cascadeDelete: false },
        { type: "relation", name: "identity", collectionId: identities.id, maxSelect: 1, cascadeDelete: false },
        { type: "relation", name: "partner", collectionId: partners.id, maxSelect: 1, cascadeDelete: false },
        { type: "select", name: "direction", required: true, maxSelect: 1, values: ["in", "out"] },
        { type: "select", name: "status", required: true, maxSelect: 1, values: ["received", "rejected"] },
        { type: "text", name: "message_id", max: 998 },
        { type: "text", name: "as2_from", max: 128 },
        { type: "text", name: "as2_to", max: 128 },
        { type: "text", name: "subject", max: 998 },
        { type: "text", name: "content_type", max: 255 },
        { type: "text", name: "filename", max: 255 },
        { type: "file", name: "payload", maxSelect: 1, maxSize: 4 * 1024 * 1024, protected: true },
        { type: "number", name: "size", onlyInt: true, min: 0 },
        { type: "text", name: "mdn", max: 500 },
        { type: "text", name: "error", max: 2000 },
        { type: "json", name: "headers", maxSize: 20000 },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
        { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
      ],
      indexes: [
        "CREATE INDEX idx_as2_messages_message_id ON as2_messages (message_id)",
        "CREATE INDEX idx_as2_messages_tenant_created ON as2_messages (tenant, created)",
      ],
    })
    app.save(messages)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId("as2_messages"))
    const partners = app.findCollectionByNameOrId("partners")
    partners.removeIndex("idx_partners_tenant_as2_id")
    partners.fields.removeByName("as2_id")
    app.save(partners)
  },
)
