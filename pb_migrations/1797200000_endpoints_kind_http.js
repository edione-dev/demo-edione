/// <reference path="../types.d.ts" />

// The adapter "http_push" became "http" (one adapter for HTTP; the flow's box gives the role, the method who calls).
// Only PH has http_push endpoints (1797100000 ran there first with that name); the method was empty there.
migrate(
  (app) => {
    app.db().newQuery("UPDATE endpoints SET kind = 'http', method = CASE WHEN method = '' THEN 'POST' ELSE method END WHERE kind = 'http_push'").execute()
  },
  (app) => {},
)
