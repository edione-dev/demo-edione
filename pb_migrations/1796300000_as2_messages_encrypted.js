/// <reference path="../types.d.ts" />

// AS2, step 4: decrypt. as2_messages.encrypted: the message came encrypted (S/MIME enveloped-data) and was
// decrypted with our identity's sealed key; the payload is saved decrypted (protected, superusers only).
migrate(
  (app) => {
    const messages = app.findCollectionByNameOrId("as2_messages")
    messages.fields.add(new BoolField({ name: "encrypted" }))
    app.save(messages)
  },
  (app) => {
    const messages = app.findCollectionByNameOrId("as2_messages")
    messages.fields.removeByName("encrypted")
    app.save(messages)
  },
)
