// The conversion on the server (endpoints.md, plan B step B2), the same steps as the converter's Simulate tab
// (simulate.js), with the same files:
//
//   source text (XML or JSON) --source.js + xsd.js (XML read by minidom.js)--> the data the rules read
//   --engine.js (the mapping version's rules)--> EDIFACT-XML (M_ORDERS, S_BGM, …)
//   [--transliterate (functions.js)--> the values in UNOA/UNOB/UNOC letters]
//
// The last step, EDIFACT-XML -> EDIFACT text, is edifact-write.js: the caller does it (it has the envelope).
//
//   const C = require(".../_private/convert.js")
//   const r = C.toEdifactXml({ text, mapping: { sourceXsd, sourceRoot, rules, target }, structure, syntax,
//                              transliterate: true, runDate })
//     -> { ok, xml, segments, data, warnings: [text], errors: [{ rule, target, message }] }
//        ok is false when the source can't be read (errors[0] says why) or a rule failed (errors)
//   const out = require("./edifact-write.js").write({ xml, structure, envelope, syntax, messageRef, newlines })
//     -> { edifact, segments }
//
// structure: the target's structure as an object (structures/ORDERS_D96A.json).
// A schema destination (an XSD or a JSON Schema; step 4 of the catalog plan) needs no such step:
//   const r = C.toDocument({ text, mapping: { sourceXsd, sourceRoot, destXsd, destRoot, rules }, runDate })
//     -> { ok, output (the XML or JSON text), format: "xml" | "json", records, data, warnings, errors }
//
// Nothing here reads the database, files or the clock (runDate comes from the caller; default: now).
"use strict"

const Xsd = require("./xsd.js")
const SourceData = require("./source.js")
const engine = require("./engine.js")
const lib = require("./functions.js")
const DestTree = require("./desttree.js")

const unxml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
const toxml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
const SYNTAXES = ["UNOA", "UNOB", "UNOC"]

// the XSD's tree for the source root, once per XSD text (a mapping's XSD is the same for every message)
const trees = new Map()
function treeOf(xsdText, rootName) {
  const key = rootName + "\n" + xsdText
  let tree = trees.get(key)
  if (!tree) {
    tree = Xsd.parse(xsdText).tree(rootName)
    if (trees.size > 20) trees.clear()
    trees.set(key, tree)
  }
  return tree
}

// the source document as the object the rules read: { src } or { error }. An EDIFACT source (m.sourceMessage,
// e.g. ORDRSP_D96A) needs its structure from the caller (o.sourceStructure: lib/structures.js targetStructure).
function readSource(text, m, o) {
  try {
    if (m.sourceMessage) {
      if (!o.sourceStructure) return { error: "The source message " + m.sourceMessage + " isn't in the structures catalog." }
      return { src: SourceData.fromEdifact(text, o.sourceStructure) }
    }
    if (text.startsWith("<")) {
      if (!m.sourceXsd || !m.sourceRoot) return { error: "The mapping has no source XSD: it says how to read the XML." }
      return { src: SourceData.fromXml(text, treeOf(m.sourceXsd, m.sourceRoot), m.sourceRoot) }
    }
    return { src: SourceData.fromJson(text) }
  } catch (err) {
    return { error: "Source: " + (err && err.message ? err.message : String(err)) }
  }
}

// a schema destination's tree (desttree.js), once per schema text and root
const dests = new Map()
function destOf(text, rootName) {
  const key = rootName + "\n" + text
  let d = dests.get(key)
  if (!d) {
    const schema = Xsd.parse(text)
    d = DestTree.fromSchema(schema, rootName, Xsd.kindOf(text))
    if (dests.size > 20) dests.clear()
    dests.set(key, d)
  }
  return d
}

// source text → a schema destination's document (XML for an XSD, JSON for a JSON Schema).
// o: { text, mapping: { sourceXsd, sourceRoot | sourceMessage, destXsd, destRoot, rules }, sourceStructure (for an
//      EDIFACT source), runDate, valueMaps, codeLists }
//   -> { ok, output, format: "xml" | "json", records, data, warnings, errors }
function toDocument(o) {
  const text = String(o.text == null ? "" : o.text).replace(/^﻿/, "").trim()
  const m = o.mapping || {}
  const fail = (message) => ({ ok: false, output: "", format: "", records: 0, data: null, warnings: [], errors: [{ message }] })
  if (!text) return fail("The message is empty.")
  if (!m.destXsd || !m.destRoot) return fail("The mapping has no destination schema.")
  const r = readSource(text, m, o)
  if (r.error) return fail(r.error)
  let dest
  try {
    dest = destOf(m.destXsd, m.destRoot)
  } catch (err) {
    return fail("Destination schema: " + (err && err.message ? err.message : String(err)))
  }
  const compiled = engine.compileTree(dest, { rules: m.rules || [] })
  const result = engine.runTree(compiled, r.src.data, { trace: false, runDate: o.runDate, valueMaps: o.valueMaps, codeLists: o.codeLists })
  const errors = result.errors.filter((e) => e.level !== "warn")
  return {
    ok: errors.length === 0,
    output: DestTree.write(dest, result.tree),
    format: dest.kind === "json-schema" ? "json" : "xml",
    records: result.records,
    data: r.src.data,
    warnings: r.src.warnings.concat(result.errors.filter((e) => e.level === "warn").map((e) => e.message)),
    errors,
  }
}

function toEdifactXml(o) {
  const text = String(o.text == null ? "" : o.text).replace(/^﻿/, "").trim()
  const m = o.mapping || {}
  const fail = (message) => ({ ok: false, xml: "", segments: 0, data: null, warnings: [], errors: [{ message }] })
  if (!text) return fail("The message is empty.")
  if (o.syntax && !SYNTAXES.includes(o.syntax)) return fail("syntax: UNOA, UNOB or UNOC.")
  const r = readSource(text, m, o)
  if (r.error) return fail(r.error)
  const src = r.src

  const compiled = engine.compile(o.structure, { rules: m.rules || [] })
  const result = engine.run(compiled, src.data, { trace: false, runDate: o.runDate, valueMaps: o.valueMaps, codeLists: o.codeLists })
  let xml = result.xml
  if (o.transliterate) {
    xml = xml.replace(/>([^<]+)</g, (all, t) => ">" + toxml(lib.transliterate(unxml(t), o.syntax || "UNOC")) + "<")
  }
  const errors = result.errors.filter((e) => e.level !== "warn")
  return {
    ok: errors.length === 0,
    xml,
    segments: result.segments,
    data: src.data,
    warnings: src.warnings.concat(result.errors.filter((e) => e.level === "warn").map((e) => e.message)),
    errors,
  }
}

module.exports = { toEdifactXml, toDocument, destOf }
