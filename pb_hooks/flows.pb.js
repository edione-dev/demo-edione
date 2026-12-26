/// <reference path="../types.d.ts" />

// Flows as code (FLOWS.md): pb_hooks/flows/**/*.flow.js, run by lib/flows.js: the routes /api/flows/<id> (trigger
// http) and the record hooks (trigger hook).
require(`${__hooks}/lib/flows.js`).start()
