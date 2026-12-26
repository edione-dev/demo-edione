/// <reference path="../types.d.ts" />

// The old form-based flows are gone (2026-12-05, the user's decision): flows are code now (FLOWS.md). This drops
//   - messages.profile and messages.endpoint (the old messages stay, without those links), and the index on them;
//   - messages.createRule: a role (sender) can't create messages through the record API any more; it calls a flow;
//   - the tables partner_profiles and endpoints, with their records.
// Not reversible: the records are gone (they were 4 profiles and 4 endpoints, test data).
migrate(
  (app) => {
    const messages = app.findCollectionByNameOrId("messages")
    messages.createRule = null
    // keep the current indexes, without the ones on the removed fields
    messages.indexes = messages.indexes.filter((i) => !/\b(endpoint|profile)\b/.test(i))
    messages.fields.removeByName("profile")
    messages.fields.removeByName("endpoint")
    app.save(messages)

    app.delete(app.findCollectionByNameOrId("partner_profiles"))
    app.delete(app.findCollectionByNameOrId("endpoints"))
  },
  (app) => {
    throw new Error("1797800000_drop_old_flows can't be undone: the old profiles and endpoints are deleted.")
  },
)
