/// <reference path="../../types.d.ts" />

// Checks what an API token may do (its scopes), on both kinds of PocketOne: $scopes since 0.0.1-alpha.18, $apiTokens
// before. PocketHost upgrades by itself, and an app there doesn't start when a hook file fails to load: so this must
// run on both. When every server has alpha.18, the $apiTokens parts can go (also in senders.pb.js and staff.pb.js).
"use strict"

const isNew = () => typeof $scopes !== "undefined"

module.exports = {
  // A route's middleware: 401 without a login, 403 without the scope.
  require: (name) => (isNew() ? $scopes.require(name) : $apiTokens.requireScope(name)),
  // In a handler: may this request use the scope?
  can: (e, name) => (isNew() ? $scopes.can(e.auth, name) : $apiTokens.hasScope(e, name)),
}
