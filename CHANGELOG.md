# Changes

What is new in each version. How to update your copy: [INSTALL.md](INSTALL.md#a-new-version).

A version is `major.minor.patch`. While it starts with 0, a new minor version (0.**2**.0) may need a step by hand; it is
then written here. A patch (0.1.**1**) never does.

## 0.3.0 (2026-12-30)

The app now needs PocketOne 0.0.1-alpha.18 or later. Tested with alpha.19.

**By hand:** on your own computer, run `node tools/setup.cjs local` after `git pull`: it gets the new PocketOne. On
alpha.17 or older the app doesn't start. PocketHost upgrades PocketOne by itself.

- The code for PocketOne before alpha.18 (`$apiTokens`) is removed.
- The login page and the shell bar have links to the code on GitHub.

## 0.2.0 (2026-12-28)

For PocketOne 0.0.1-alpha.18, which replaced `$apiTokens` with `$scopes`. It also runs on alpha.17.

**By hand:** the scope for employees is now `staff:files` (it was `files:read`, a name PocketOne now uses itself). Make a
new token with `staff:files` for each employee, and revoke the old ones.

- A token limited to `messages:send` can now call a flow (`/api/flows/…`). Before, it was refused.
- The validation (XRechnung, EN 16931) also runs on your own computer.

## 0.1.0 (2026-12-27)

The first version with a number. Tested with PocketOne 0.0.1-alpha.17.

- The user menu shows the version, and tells you when a newer one is published.
- Your own copy with a few commands, on your computer or on PocketHost ([INSTALL.md](INSTALL.md)).
- A new database has the partner AZA, its example flows and their mappings.
- `tools/rules.cjs` gets the validation rules (XRechnung, EN 16931).
- Every morning GitHub tests the app on the newest PocketOne.
