# demo_edione

EDI one: an EDI consultant's app on PocketOne (P1), hosted on PocketHost (PH). What it does and how to run it: README.md.
How flows are written: FLOWS.md.

- PH instance: https://demo-edione.pockethost.io (admin: `/_/`); public name: https://demo.edione.dev (Cloudflare).

## Ground rules

- No personal data, keys, tokens or real company names in the repository, not even in examples.
- Tables (collections) are created or changed **only through `pb_migrations`**, then deployed with
  `ph deploy --restart`. Never with the MCP tools (`pb_create_collection`, `pb_update_collection`,
  `pb_import_collections`, `pb_delete_collection`, `pb_run_sql`) or in the admin UI. Records may be read or written
  through MCP.

## UI: SAP Fiori (fundamental-styles)

- Pages under `/app` use SAP Fiori through **fundamental-styles 0.42.0** (CSS only, no UI5): files in
  `pb_pages/fiori/`, loaded by `pb_pages/app/_private/fiori-head.ejs`; the shell (shell bar + side navigation) is
  `_private/nav.ejs`. `fiori/fd.css` holds only the components in use: add a component's `dist/*.css` there first.
- After any change in `pb_pages/fiori/`, raise `v` in `fiori-head.ejs`: Cloudflare caches each URL for 4 hours.
- Skills in `.claude/skills/` (copied from SAP/fundamental-styles, commit 0753390): `component-docs` (HTML examples),
  `layout-patterns`, `component-composition`, `component-guidance-*`, `content-density`, `bem-naming`.
- The `fundamental-styles` MCP server (0.42.0) finds no components (2026-11-29): use the skills instead.

## Background

- PH CLI: `pockethost` 5.x (alias `ph`, Homebrew), built on PocketOne.
