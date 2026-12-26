// EDIFACT-XML -> EDIFACT text: the last step of a mapping with an EDIFACT destination. Plain JavaScript, for P1 and
// Node (it replaces the Rust module wasm/edifact: the same input, output, error codes and messages).
//
//   const { write } = require(".../_private/edifact-write.js")
//   write({ xml, structure, envelope?, syntax?, messageRef?, newlines? }) -> { edifact, segments }
//     envelope: { syntax?, syntaxVersion?, sender: { id, qualifier? }, recipient: { id, qualifier? }, date, time,
//                 reference, test?, una? }
//   Throws an Error with a `code`: bad_input, bad_xml, unknown_element, too_many, bad_char.
//
// The XML uses engine.js's names: M_ORDERS (message), G_SG25 (group), S_LIN (segment), C_C212 (composite), D_7140
// (data element). Consecutive repeats of the same child are one name (FTX C_C108 with D_4440 x5); a later, separate
// repeat gets a suffix (D_1131_2). The XML leaves out empty positions; the structure ({ message, version, agency,
// tree }) gives every position, so BGM without C002 is written BGM++PO+9. Trailing empty positions are dropped.
//
// UNH is written from the structure unless the XML has S_UNH; UNT is always counted here. With `envelope`, the
// interchange gets UNA (unless una: false), UNB and UNZ. Every value is checked against the character set of the
// envelope's syntax, or of `syntax` without an envelope (UNOA, UNOB, UNOC; default UNOC), and escaped with '?'.
//
// No files, no network, no clock: the caller gives the interchange reference and the date.
"use strict"

const MiniDom = require("./minidom.js")

function fail(code, message) {
  const err = new Error(message)
  err.name = "EdifactError"
  err.code = code
  throw err
}

/* names */

const PREFIX = { group: "G_", segment: "S_", composite: "C_" }
const baseName = (n) => (PREFIX[n.type] || "D_") + ((n.type === "segment" ? n.tag : n.id) || "")

// a parent's children by name, in order: Map name -> [node per position] (consecutive repeats merged).
// `cache` (one per write): the same segment comes back for every line of an order.
function particles(parent, cache) {
  let parts = cache.get(parent)
  if (parts) return parts
  parts = new Map()
  const seen = new Map()
  let last = null
  let nodes = null
  for (const n of parent.children || []) {
    const base = baseName(n)
    if (base !== last) {
      const k = (seen.get(base) || 0) + 1
      seen.set(base, k)
      nodes = []
      parts.set(k > 1 ? base + "_" + k : base, nodes)
      last = base
    }
    nodes.push(n)
  }
  cache.set(parent, parts)
  return parts
}

/* values: character set and escaping */

const NOT_ALLOWED = {
  UNOA: /[^A-Z0-9 .,\-()/='+:?!"%&*;<>]/u,
  UNOB: /[^ -~]/u,
  UNOC: /[^ -~\u00A0-\u00FF]/u,
}
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/u

function value(w, v, at) {
  const bad = (NOT_ALLOWED[w.syntax] || CONTROL).exec(v)
  if (bad) {
    const hex = bad[0].codePointAt(0).toString(16).toUpperCase().padStart(4, "0")
    const shown = CONTROL.test(bad[0]) ? "" : `'${bad[0]}' `
    fail("bad_char", `segment ${w.segmentNo} ${at}: ${shown}(U+${hex}) isn't allowed in ${w.syntax}`)
  }
  return v.replace(/[?+:']/g, "?$&")
}

// joined, without the empty values at the end
function join(values, separator) {
  let n = values.length
  while (n && values[n - 1] === "") n--
  return values.slice(0, n).join(separator)
}

/* segments */

// one value per position of `parent`, from the XML children of `x`: valueOf(child, node, name), "" when it's not there
function positions(w, x, parent, at, valueOf) {
  const parts = particles(parent, w.cache)
  const found = new Map()
  for (const c of x.children) {
    const nodes = parts.get(c.localName)
    if (!nodes) fail("unknown_element", `${at}: ${c.localName} isn't one of its elements`)
    const list = found.get(c.localName) || []
    list.push(c)
    if (list.length > nodes.length) fail("too_many", `${at}: more than ${nodes.length} × ${c.localName}`)
    found.set(c.localName, list)
  }
  const out = []
  for (const [name, nodes] of parts) {
    const list = found.get(name) || []
    nodes.forEach((n, i) => out.push(list[i] ? valueOf(list[i], n, name) : ""))
  }
  return out
}

function dataElement(w, x, at) {
  if (x.children.length) fail("bad_xml", `${at} is a data element: it can't have child elements`)
  return value(w, x.textContent, at)
}

function segment(w, x, seg) {
  const at = `(${seg.tag})`
  const values = positions(w, x, seg, at, (c, n, name) => {
    const path = `${at} ${name}`
    if (n.type !== "composite") return dataElement(w, c, path)
    return join(positions(w, c, n, path, (d, _, dName) => dataElement(w, d, `${path}/${dName}`)), ":")
  })
  return join([seg.tag, ...values], "+")
}

// the message's segments in document order into w.body; groups and the message element only nest them
function walk(w, x, parent, path) {
  const parts = particles(parent, w.cache)
  for (const c of x.children) {
    const name = c.localName
    const nodes = parts.get(name)
    if (!nodes) fail("unknown_element", `${path}: ${name} isn't one of its segments or groups`)
    const n = nodes[0]
    if (n.type === "group") walk(w, c, n, `${path}/${name}`)
    else if (n.type !== "segment") fail("bad_xml", `${path}: ${name} is a data element, but only segments and groups can be here`)
    else if (n.tag !== "UNT") { // UNT is counted in write()
      // the number in the message; until an S_UNH comes, UNH is the one written in front of the others
      w.segmentNo = w.body.length + 1 + (w.reference === null && n.tag !== "UNH" ? 1 : 0)
      w.body.push(segment(w, c, n))
      if (n.tag === "UNH") {
        const ref = c.children.find((d) => d.localName === "D_0062")
        w.reference = (ref && ref.textContent) || "1" // for UNT
      }
    }
  }
}

/* the message and its envelope */

function checkInput(o) {
  const text = (v, name) => {
    if (typeof v !== "string") fail("bad_input", `${name} is required (text)`)
  }
  text(o.xml, "xml")
  const s = o.structure
  if (!s || !Array.isArray(s.tree)) fail("bad_input", "structure is required ({ message, version, agency, tree })")
  text(s.message, "structure.message")
  text(s.version, "structure.version")
  const e = o.envelope
  if (!e) return
  for (const k of ["sender", "recipient"]) text(e[k] && e[k].id, `envelope.${k}.id`)
  for (const k of ["date", "time", "reference"]) text(e[k], `envelope.${k}`)
}

function write(o) {
  checkInput(o)
  const { structure, envelope: e } = o
  const doc = MiniDom.parseFromString(o.xml)
  const error = doc.getElementsByTagName("parsererror")[0]
  if (error) fail("bad_xml", "the XML doesn't parse: " + error.textContent)
  const root = doc.documentElement
  const want = "M_" + structure.message
  if (root.localName !== want) fail("bad_xml", `the root element is ${root.localName}, expected ${want}`)

  const w = {
    syntax: String((e ? e.syntax : o.syntax) || "UNOC").toUpperCase(),
    segmentNo: 0, // for error messages
    body: [],
    reference: null, // UNH 0062
    cache: new Map(),
  }
  walk(w, root, { children: structure.tree }, want)

  // UNH from the structure when the XML has none
  if (w.reference === null) {
    w.reference = o.messageRef == null ? "1" : String(o.messageRef)
    w.segmentNo = 1
    w.body.unshift(`UNH+${value(w, w.reference, "UNH 0062")}+${structure.message}:${structure.version}:${structure.agency || "UN"}`)
  }
  const segments = w.body.length + 1
  w.body.push(`UNT+${segments}+${value(w, w.reference, "UNT 0062")}`)

  const lines = w.body.map((s) => s + "'")
  if (e) {
    w.segmentNo = 0
    const pair = (a, b, at) => join([value(w, a, at), value(w, String(b == null ? "" : b), at)], ":")
    const unb = [
      "UNB",
      pair(w.syntax, e.syntaxVersion == null ? "3" : e.syntaxVersion, "UNB S001"),
      pair(e.sender.id, e.sender.qualifier, "UNB S002"),
      pair(e.recipient.id, e.recipient.qualifier, "UNB S003"),
      pair(e.date, e.time, "UNB S004"),
      value(w, e.reference, "UNB 0020"),
    ]
    if (e.test) unb.push("", "", "", "", "", "1") // S005, 0026, 0029, 0031, 0032 empty, then 0035 = 1
    lines.unshift(unb.join("+") + "'")
    if (e.una !== false) lines.unshift("UNA:+.? '")
    lines.push(`UNZ+1+${value(w, e.reference, "UNZ 0020")}'`)
  }
  const newline = o.newlines === false ? "" : "\n"
  return { edifact: lines.map((l) => l + newline).join(""), segments }
}

module.exports = { write }
