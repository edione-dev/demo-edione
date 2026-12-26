/// <reference path="../types.d.ts" />

// The company: the firm's own data (name, address, contact; EDIFACT NAD needs them). One record only: it was the
// tenants table until pb_migrations/1797000000_remove_tenants.js. A second one is refused, from anywhere (admin UI,
// API, MCP, hooks).
onRecordCreate((e) => {
  if (e.app.countRecords("company") > 0) {
    throw new BadRequestError("There is already a company record: change that one.")
  }
  e.next()
}, "company")
