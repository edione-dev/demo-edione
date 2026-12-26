/// <reference path="../types.d.ts" />

// AS2, step 3: verify the partner's signature.
// - partners.as2_certificate: the partner's public certificate (PEM), as the partner gave it to us. Incoming signed
//   messages are checked with this copy only (never with the certificate inside the message). When it is set, the
//   partner's messages must be signed (pb_hooks/as2.pb.js).
// - as2_messages.signed: the message came signed and the signature was verified.
migrate(
  (app) => {
    const partners = app.findCollectionByNameOrId("partners")
    partners.fields.add(new TextField({ name: "as2_certificate", max: 20000 }))
    app.save(partners)
    const messages = app.findCollectionByNameOrId("as2_messages")
    messages.fields.add(new BoolField({ name: "signed" }))
    app.save(messages)
  },
  (app) => {
    const partners = app.findCollectionByNameOrId("partners")
    partners.fields.removeByName("as2_certificate")
    app.save(partners)
    const messages = app.findCollectionByNameOrId("as2_messages")
    messages.fields.removeByName("signed")
    app.save(messages)
  },
)
