/// <reference path="../types.d.ts" />

// Roles (the "senders" table, Roles page): who may call a flow. A flow names a role in its trigger,
// http(…, { auth: "AZA" }); the caller sends one of that role's P1 API tokens, with the scope messages:send
// (lib/flows.js checks it). The tokens are made on the Roles page.

$apiTokens.registerScope({
  name: "messages:send",
  description: "Send messages (create a messages record), for senders (ERP, partner systems)",
  paths: ["/api/collections/messages/records"],
  methods: ["POST"],
})

// Senders sign in only with API tokens; PocketBase still wants a password on an auth record (as for staff).
onRecordCreateRequest((e) => {
  if (!e.record.getString("password")) e.record.setPassword($security.randomString(48))
  e.next()
}, "senders")
