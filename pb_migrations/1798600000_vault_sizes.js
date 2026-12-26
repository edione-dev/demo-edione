/// <reference path="../types.d.ts" />

// Messages at rest are encrypted (pb_hooks/lib/vault.js, 2026-12-11): a sealed value is longer than the plain one
// ("enc:v1:" + base64 of nonce, text and tag: about 4/3 of the bytes + 40), and so is a sealed file (base64, 4/3).
// The limits grow so that the same plain values still fit. [field, kind, old, new]: kind max (text: characters),
// maxSize (json, file: bytes).
const SIZES = {
  messages: [
    ["filename", "max", 255, 1500],
    ["error", "max", 2000, 12000],
    ["headers", "maxSize", 20000, 40000],
    ["input", "maxSize", 10485760, 15728640],
    ["output", "maxSize", 10485760, 15728640],
    ["response", "maxSize", 10485760, 15728640],
  ],
  as2_messages: [
    ["filename", "max", 255, 1500],
    ["subject", "max", 998, 4000],
    ["error", "max", 2000, 12000],
    ["headers", "maxSize", 20000, 40000],
    ["payload", "maxSize", 4194304, 6291456],
  ],
  orders: [
    ["store_gln", "max", 13, 200],
    ["lines", "maxSize", 1048576, 1572864],
  ],
  fetch_log: [
    ["filename", "max", 255, 1500],
  ],
}

function apply(app, pick) {
  for (const name of Object.keys(SIZES)) {
    const c = app.findCollectionByNameOrId(name)
    for (const row of SIZES[name]) c.fields.getByName(row[0])[row[1]] = pick(row)
    app.save(c)
  }
}

migrate(
  (app) => apply(app, (row) => row[3]),
  (app) => apply(app, (row) => row[2]),
)
