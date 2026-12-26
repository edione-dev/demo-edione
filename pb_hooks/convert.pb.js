/// <reference path="../types.d.ts" />

// The conversion on the server: lib/convert.js (flows use it too: mapping(name, { version }) in lib/flow.js).
//
// Test route, superusers only:
//   POST /api/convert { mapping: <mappings id>, version?: n (default: the active one), text: <source>,
//                       syntax?: UNOA|UNOB|UNOC (UNOC), transliterate?: bool (true), envelope?: {…}, newlines?: bool }
//   -> 200 { ok: true, output, format (edifact | xml | json), edifact, segments, xml, data, warnings, version, ms }
//   -> 422 { ok: false, errors: [{ rule?, target?, message }], warnings, xml?, data?, version }
// Nothing is saved.

routerAdd("POST", "/api/convert", async (e) => {
  const b = e.requestInfo().body || {}
  const bad = (message) => e.json(400, { status: 400, message })
  if (typeof b.mapping !== "string" || !b.mapping) return bad("mapping: the id of a converter mapping.")
  if (typeof b.text !== "string" || !b.text.trim()) return bad("text: the source message (XML or JSON).")
  if (b.text.length > 10 * 1024 * 1024) return bad("text: 10 MB at most.")
  if (b.syntax !== undefined && !["UNOA", "UNOB", "UNOC"].includes(b.syntax)) return bad("syntax: UNOA, UNOB or UNOC.")
  const conv = require(`${__hooks}/lib/convert.js`)
  let mapping
  try {
    mapping = conv.mapping({ id: b.mapping }, b.version ? parseInt(b.version, 10) : 0)
  } catch (_) {
    return e.json(404, { status: 404, message: "No such mapping (or version)." })
  }
  const r = await conv.run({
    text: b.text, mapping, syntax: b.syntax, transliterate: b.transliterate, envelope: b.envelope, newlines: b.newlines,
  })
  return e.json(r.ok ? 200 : 422, r)
}, $apis.requireSuperuserAuth())
