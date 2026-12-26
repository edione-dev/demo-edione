/// <reference path="../types.d.ts" />

// messages.guest_key: which guest of the public demo sent this test (lib/guest.js), so that only they see it: the
// SHA-256 of the guest's random key, never the key. Empty for every other message. Hidden: no API answer shows it.
migrate(
  (app) => {
    const c = app.findCollectionByNameOrId("messages")
    c.fields.add(new TextField({ name: "guest_key", max: 64, hidden: true }))
    app.save(c)
  },
  (app) => {
    const c = app.findCollectionByNameOrId("messages")
    c.fields.removeByName("guest_key")
    app.save(c)
  },
)
