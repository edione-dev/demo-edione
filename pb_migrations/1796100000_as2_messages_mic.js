/// <reference path="../types.d.ts" />

// AS2, step 2: the signed MDN. Two fields on as2_messages, for the monitor and (later) for checking our own outgoing
// messages' MDNs:
// - mic: the Received-Content-MIC we answered, "base64, alg" (e.g. "kXq…=, sha-256"); empty when no signed MDN
//   was asked.
// - mdn_signed: true when the MDN we answered was signed (S/MIME, multipart/signed).
migrate(
  (app) => {
    const messages = app.findCollectionByNameOrId("as2_messages")
    messages.fields.add(new TextField({ name: "mic", max: 200 }))
    messages.fields.add(new BoolField({ name: "mdn_signed" }))
    app.save(messages)
  },
  (app) => {
    const messages = app.findCollectionByNameOrId("as2_messages")
    messages.fields.removeByName("mic")
    messages.fields.removeByName("mdn_signed")
    app.save(messages)
  },
)
