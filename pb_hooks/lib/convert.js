// The mappings (Mappings page) on the server (P1 only): a mapping version from the database, and source text → EDIFACT.
// Used by the route POST /api/convert (convert.pb.js) and by flows: mapping(name, { version }) (lib/flow.js).
// The steps and files are the Mappings page's own (pb_pages/app/mappings/_private: convert.js → source.js, xsd.js,
// minidom.js, jsonschema.js, engine.js, functions.js), then edifact-write.js.
const CONV_DIR = __hooks + "/../pb_pages/app/mappings/_private"

// a mapping's version: { id, name, version, sourceXsd, sourceRoot, target, destName, destXsd, destRoot, rules }
// (target: an EDIFACT message; or destXsd: a schema destination, XML or JSON). by: { id } or { name };
// n: the version (empty: the active one). Throws when there is no such mapping or version.
function mapping(by, n) {
  const m = by.id ? $app.findRecordById("mappings", by.id) : $app.findFirstRecordByFilter("mappings", "name = {:n}", { n: by.name })
  const version = n || m.getInt("activeVersion")
  const v = $app.findFirstRecordByFilter("mapping_versions", "mapping = {:id} && version = {:n}", { id: m.id, n: version })
  return {
    id: m.id, name: m.getString("name"), version, sourceXsd: v.getString("sourceXsd"), sourceRoot: v.getString("sourceRoot"),
    sourceMessage: v.getString("sourceMessage"),
    target: v.getString("target"), destName: v.getString("destName"), destXsd: v.getString("destXsd"), destRoot: v.getString("destRoot"),
    rules: JSON.parse(JSON.stringify(v.get("rules") || [])),
  }
}

// source text + mapping version → EDIFACT. o: { text, mapping (from mapping()), syntax, transliterate, envelope,
// newlines, messageRef, runDate }. Never throws for bad input: { ok: false, errors } instead.
// → { ok, output, format: "edifact" | "xml" | "json", edifact, segments, xml, data, warnings, errors, version,
//     ms: { read, write } }   (output: the document, whatever the format; edifact and xml: EDIFACT only)
async function run(o) {
  const C = require(CONV_DIR + "/convert.js")
  // an EDIFACT source (inbound: ORDRSP …): its structure from the catalog, for edifact-read.js
  const sourceStructure = o.mapping.sourceMessage ? require(__hooks + "/lib/structures.js").targetStructure(o.mapping.sourceMessage) : null
  // a schema destination (XSD → XML, JSON Schema → JSON)
  if (o.mapping.destXsd) {
    const t0 = Date.now()
    const r = C.toDocument({ text: o.text, mapping: o.mapping, sourceStructure, runDate: o.runDate })
    return Object.assign(r, { version: o.mapping.version, segments: r.records, ms: { read: Date.now() - t0, write: 0 } })
  }
  // the destination: any EDIFACT message of the structures catalog (pb_hooks/data/edifact/)
  const structure = require(__hooks + "/lib/structures.js").targetStructure(o.mapping.target)
  if (!structure) return { ok: false, errors: [{ message: "The destination " + o.mapping.target + " isn't in the structures catalog." }], warnings: [], version: o.mapping.version, ms: { read: 0, write: 0 } }
  const syntax = o.syntax || "UNOC"
  const t0 = Date.now()
  const r = C.toEdifactXml({
    text: o.text, mapping: o.mapping, structure, sourceStructure, syntax,
    transliterate: o.transliterate !== false, runDate: o.runDate,
  })
  const ms = { read: Date.now() - t0, write: 0 }
  const base = { version: o.mapping.version, warnings: r.warnings, data: r.data, xml: r.xml, ms }
  if (!r.ok) return Object.assign(base, { ok: false, errors: r.errors })
  const t1 = Date.now()
  try {
    const out = require(CONV_DIR + "/edifact-write.js").write({
      xml: r.xml, structure, syntax, envelope: o.envelope, messageRef: o.messageRef || undefined, newlines: o.newlines,
    })
    ms.write = Date.now() - t1
    return Object.assign(base, { ok: true, output: out.edifact, format: "edifact", edifact: out.edifact, segments: out.segments })
  } catch (err) {
    ms.write = Date.now() - t1
    // an EdifactError: code (bad_xml, unknown_element, too_many, bad_char, …) and message
    return Object.assign(base, { ok: false, errors: [{ message: "EDIFACT (" + (err.code || "error") + "): " + (err.message || String(err)) }] })
  }
}

module.exports = { mapping, run }
