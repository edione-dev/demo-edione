/// <reference path="../types.d.ts" />

// AS2 identities: our own side of an AS2 connection, usually one per tenant. With it we sign what we send and
// decrypt what we receive; partners get the certificate (the private key never leaves the instance).
// as2_id: the AS2-From of what we send and the AS2-To of what we receive (RFC 4130: 1-128 printable ASCII; here
// without spaces). It is unique on the instance, because an incoming message finds its identity by AS2-To.
// certificate: X.509 in PEM (public). private_key: PKCS#8 in PEM ("BEGIN PRIVATE KEY"), write-only: hidden, and
// pb_hooks/as2.pb.js removes it from every API answer (also for superusers) and checks both fields.
// Later: the private key encrypted with a master key from an environment secret (see as2.md, Open).
// A tenant that still has identities can't be deleted (no cascade).
// Superusers only: all API rules are null.
migrate(
  (app) => {
    const tenants = app.findCollectionByNameOrId("tenants")
    const identities = new Collection({
      type: "base",
      name: "as2_identities",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        { type: "relation", name: "tenant", required: true, collectionId: tenants.id, maxSelect: 1, cascadeDelete: false },
        { type: "text", name: "as2_id", required: true, max: 128, pattern: "^[!-~]+$" },
        { type: "text", name: "name", max: 100 },
        { type: "text", name: "certificate", required: true, max: 20000 },
        { type: "text", name: "private_key", required: true, max: 20000, hidden: true },
        { type: "bool", name: "active" },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
        { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
      ],
      indexes: ["CREATE UNIQUE INDEX idx_as2_identities_as2_id ON as2_identities (as2_id)"],
    })
    app.save(identities)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId("as2_identities"))
  },
)
