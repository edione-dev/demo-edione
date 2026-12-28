/// <reference path="../types.d.ts" />

// Roles (the "senders" table, Roles page): who may call a flow. A flow names a role in its trigger,
// http(…, { auth: "AZA" }); the caller sends one of that role's P1 API tokens, with the scope messages:send
// (lib/flows.js checks it). The tokens are made on the Roles page.

// Declared here, not in lib/scopes.js: alpha.18 keeps only one call of $scopes.declare per file.
{
  const name = "messages:send"
  const label = "Send messages (call a flow or create a messages record), for senders (ERP, partner systems)"
  const paths = ["/api/collections/messages/records", "/api/flows/"]
  const methods = ["POST"]
  if (typeof $scopes !== "undefined") $scopes.declare({ [name]: { label, for: ["senders"], paths, methods } })
  else $apiTokens.registerScope({ name, description: label, paths, methods }) // before alpha.18
}

// Senders sign in only with API tokens; PocketBase still wants a password on an auth record (as for staff).
onRecordCreateRequest((e) => {
  if (!e.record.getString("password")) e.record.setPassword($security.randomString(48))
  e.next()
}, "senders")
