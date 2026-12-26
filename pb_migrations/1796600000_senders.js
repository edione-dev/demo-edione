/// <reference path="../types.d.ts" />

// Plan B, step B1 (endpoints.md, section 6): senders send messages with the STANDARD record API.
//
// senders: who may send us messages (the firm's ERP, a partner's system), an auth table. They sign in ONLY with an
// API token (pbt_…) the consultant makes in the admin UI (Settings → API tokens: owner collection "senders", scope
// "messages:send", an expiry). Password login is off. tenant: whose messages; partner: empty = the firm's own
// system, else that partner's system. active: false blocks the sender (all its tokens).
// partner_profiles.sender: who may send this profile's messages (one sender per profile; a sender may have many).
// messages.sender: who sent it. messages.createRule: only an active sender, only for its own profiles. A sender
// can't list, read, change or delete messages (those rules stay null). The other fields are set by the hook
// (pb_hooks/senders.pb.js) from the profile, so a sender can't fake them.
// Resends: external_id is unique per sender (a second one gets 400 "validation_not_unique"); the old index for
// /api/in is now only for messages with an endpoint.
migrate(
  (app) => {
    const tenants = app.findCollectionByNameOrId("tenants")
    const partners = app.findCollectionByNameOrId("partners")

    const senders = new Collection({
      type: "auth",
      name: "senders",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      passwordAuth: { enabled: false },
      fields: [
        { type: "relation", name: "tenant", required: true, collectionId: tenants.id, maxSelect: 1, cascadeDelete: false },
        { type: "relation", name: "partner", collectionId: partners.id, maxSelect: 1, cascadeDelete: false },
        { type: "text", name: "name", max: 200 },
        { type: "bool", name: "active" },
        { type: "autodate", name: "created", onCreate: true, onUpdate: false },
        { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
      ],
    })
    app.save(senders)

    const profiles = app.findCollectionByNameOrId("partner_profiles")
    profiles.fields.add(new RelationField({ name: "sender", collectionId: senders.id, maxSelect: 1, cascadeDelete: false }))
    app.save(profiles)

    const messages = app.findCollectionByNameOrId("messages")
    messages.fields.add(new RelationField({ name: "sender", collectionId: senders.id, maxSelect: 1, cascadeDelete: false }))
    messages.createRule =
      '@request.auth.collectionName = "senders" && @request.auth.active = true && profile.sender = @request.auth.id'
    messages.indexes = [
      "CREATE UNIQUE INDEX idx_messages_endpoint_external_id ON messages (endpoint, external_id) WHERE external_id != '' AND endpoint != ''",
      "CREATE UNIQUE INDEX idx_messages_sender_external_id ON messages (sender, external_id) WHERE external_id != '' AND sender != ''",
      "CREATE INDEX idx_messages_tenant_created ON messages (tenant, created)",
      "CREATE INDEX idx_messages_status_next_try ON messages (status, next_try)",
    ]
    app.save(messages)
  },
  (app) => {
    const messages = app.findCollectionByNameOrId("messages")
    messages.createRule = null
    messages.indexes = [
      "CREATE UNIQUE INDEX idx_messages_endpoint_external_id ON messages (endpoint, external_id) WHERE external_id != ''",
      "CREATE INDEX idx_messages_tenant_created ON messages (tenant, created)",
      "CREATE INDEX idx_messages_status_next_try ON messages (status, next_try)",
    ]
    messages.fields.removeByName("sender")
    app.save(messages)
    const profiles = app.findCollectionByNameOrId("partner_profiles")
    profiles.fields.removeByName("sender")
    app.save(profiles)
    app.delete(app.findCollectionByNameOrId("senders"))
  },
)
