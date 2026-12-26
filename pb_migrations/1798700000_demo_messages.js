/// <reference path="../types.d.ts" />

// messages.demo and as2_messages.demo: a prepared example that guests of the public demo may see (lib/guest.js).
// false for every message that comes in; a superuser sets it in the admin UI. Such a message isn't deleted after 30
// days (pb_hooks/vault.pb.js).
const TABLES = ["messages", "as2_messages"]
migrate(
  (app) => {
    for (const name of TABLES) {
      const c = app.findCollectionByNameOrId(name)
      c.fields.add(new BoolField({ name: "demo" }))
      app.save(c)
    }
  },
  (app) => {
    for (const name of TABLES) {
      const c = app.findCollectionByNameOrId(name)
      c.fields.removeByName("demo")
      app.save(c)
    }
  },
)
