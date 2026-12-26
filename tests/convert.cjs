// The server's conversion (plan B step B2): minidom.js (the XML reader), and convert.js on the sample
// (order.xsd + order.xml + order-mapping.json -> EDIFACT-XML -> edifact-write.js -> EDIFACT).
//
//   node tests/convert.cjs        (from the project folder)
const fs = require("fs")
const path = require("path")

const here = path.resolve(__dirname, "..")
const P = path.join(here, "pb_pages/app/mappings/_private")
const MiniDom = require(path.join(P, "minidom.js"))
const C = require(path.join(P, "convert.js"))
const W = require(path.join(P, "edifact-write.js"))

let failed = 0
let passed = 0
function check(name, ok, detail) {
  if (ok) passed++
  else {
    failed++
    console.log("FAIL " + name + (detail !== undefined ? ": " + JSON.stringify(detail) : ""))
  }
}
const errorOf = (text) => {
  const e = MiniDom.parseFromString(text).getElementsByTagName("parsererror")[0]
  return e ? e.textContent : null
}

/* minidom: well-formed documents */

{
  const doc = MiniDom.parseFromString(
    '﻿<?xml version="1.0"?>\n<!-- c --><a:r xmlns:a="urn:a" xmlns="urn:d" x=\'1\' a:y="2">' +
      "<b>t &lt;&amp;&gt; &quot;&apos; &#65;&#x42; &#x1F600;</b><![CDATA[<raw>&amp;]]><c/><?pi x?>" +
      '<d z="a&#10;b\tc"><e>Ünïcødé ș</e></d></a:r>'
  )
  const r = doc.documentElement
  check("no error", errorOf("<a/>") === null)
  check("root names", r.tagName === "a:r" && r.localName === "r" && r.prefix === "a" && r.namespaceURI === "urn:a", [r.tagName, r.localName, r.namespaceURI])
  check("children", r.children.map((c) => c.localName).join() === "b,c,d")
  check("default namespace", r.children[0].namespaceURI === "urn:d")
  check("entities", r.children[0].textContent === "t <&> \"' AB \u{1F600}", r.children[0].textContent)
  check("cdata + text", r.textContent.includes("<raw>&amp;"), r.textContent)
  check("attributes", r.getAttribute("x") === "1" && r.getAttribute("a:y") === "2" && r.hasAttribute("x") && !r.hasAttribute("q"))
  check("attribute ns", r.attributes.find((a) => a.name === "a:y").namespaceURI === "urn:a")
  check("attribute newlines", r.children[2].getAttribute("z") === "a\nb c", r.children[2].getAttribute("z"))
  check("lookupNamespaceURI", r.children[2].children[0].lookupNamespaceURI("a") === "urn:a" && r.lookupNamespaceURI(null) === "urn:d" && r.lookupNamespaceURI("zz") === null)
  check("unicode", r.children[2].children[0].textContent === "Ünïcødé ș")
  check("parentElement", r.children[0].parentElement === r && r.parentElement === null)
  check("whitespace text kept", MiniDom.parseFromString("<a> <b/> </a>").documentElement.textContent === "  ")
}

/* minidom: errors (never throws) */

for (const [name, text, part] of [
  ["mismatched", "<a><b></a>", "doesn't match"],
  ["unclosed", "<a><b></b>", "isn't closed"],
  ["two roots", "<a/><b/>", "second root"],
  ["text outside", "<a/>x", "outside"],
  ["unknown entity", "<a>&nbsp;</a>", "unknown entity"],
  ["bare &", "<a>a & b</a>", "'&'"],
  ["doctype", '<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>', "DOCTYPE"],
  ["undeclared prefix", "<p:a/>", "prefix p"],
  ["duplicate attribute", '<a x="1" x="2"/>', "twice"],
  ["no quotes", "<a x=1/>", "quotes"],
  ["< in attribute", '<a x="<"/>', "'<'"],
  ["empty", "", "no root"],
  ["unclosed comment", "<a><!-- x</a>", "comment"],
  ["line and column", "<a>\n  <b></c>\n</a>", "line 2"],
]) {
  const e = errorOf(text)
  check("error: " + name, e !== null && e.includes(part), e)
}

/* convert.js on the sample */

const S = path.join(P, "samples")
const mappingFile = JSON.parse(fs.readFileSync(path.join(S, "order-mapping.json"), "utf8"))
const mapping = Object.assign({}, mappingFile, { sourceXsd: fs.readFileSync(path.join(S, "order.xsd"), "utf8") })
const structure = require(path.join(here, "pb_hooks/lib/structures.js")).targetStructure(mapping.target)
if (!structure) {
  console.log(`${failed ? "FAILED" : "PASSED"} (${passed} for the XML reader); the rest is skipped: it needs the EDIFACT directory D.96A: node tools/unece.cjs D96A`)
  process.exit(failed ? 1 : 0)
}
const order = fs.readFileSync(path.join(S, "order.xml"), "utf8")
const runDate = "2026-11-27T10:00:00Z"

const r = C.toEdifactXml({ text: order, mapping, structure, syntax: "UNOC", transliterate: true, runDate })
check("sample ok", r.ok && r.errors.length === 0 && r.warnings.length === 0, { errors: r.errors, warnings: r.warnings })
check("sample data", Array.isArray(r.data.Lines.Line) && r.data.Lines.Line.length === 2 && r.data.Lines.Line[0]["@number"] === "1", r.data)

function write(xml, extra) {
  try {
    return W.write(Object.assign({ xml, structure }, extra))
  } catch (err) {
    return { error: err.code + ": " + err.message }
  }
}
const out = write(r.xml, { syntax: "UNOC" })
check("sample EDIFACT", out.edifact && /^UNH\+/.test(out.edifact) && /UNT\+\d+\+/.test(out.edifact), out)
fs.writeFileSync(path.join(here, "tests/convert-sample.edi"), out.edifact || "")

// the same order, sent with Windows line ends, a BOM, a comment and the second line's values as CDATA
const order2 = "﻿" + order.replace(/\n/g, "\r\n").replace("<Lines>", "<!-- lines --><Lines>").replace("<Price>7.25</Price>", "<Price><![CDATA[7.25]]></Price>")
const r2 = C.toEdifactXml({ text: order2, mapping, structure, syntax: "UNOC", transliterate: true, runDate })
check("same XML with CRLF/BOM/comment/CDATA", r2.ok && r2.xml === r.xml)

// transliteration: a name with diacritics, UNOA
const order3 = order.replace("<Number>PO-4711</Number>", "<Number>PO-Ș-ü</Number>")
const r3 = C.toEdifactXml({ text: order3, mapping, structure, syntax: "UNOA", transliterate: true, runDate })
check("transliterate UNOA", r3.xml.includes("PO-S-U"), r3.xml.slice(0, 300))
const r4 = C.toEdifactXml({ text: order3, mapping, structure, syntax: "UNOC", transliterate: false, runDate })
const out4 = write(r4.xml, { syntax: "UNOC" })
check("no transliterate: the writer refuses Ș in UNOC", out4.error && /bad_char|isn't allowed/.test(out4.error), out4)

// failures
const bad = (name, text, part, m) => {
  const x = C.toEdifactXml({ text, mapping: m || mapping, structure, runDate })
  check("fails: " + name, !x.ok && x.errors.length && x.errors[0].message.includes(part), x.errors)
}
bad("empty", "  ", "empty")
bad("not well-formed", "<Order><Number>1</Order>", "Source: ")
bad("another root", "<Invoice/>", "root is <Invoice>")
bad("bad JSON", "{x", "doesn't parse")
bad("no XSD", order, "no source XSD", Object.assign({}, mapping, { sourceXsd: "" }))
const unknown = C.toEdifactXml({ text: order.replace("<Currency>", "<Extra>1</Extra><Currency>"), mapping, structure, runDate })
check("unknown element: a warning, still ok", unknown.ok && unknown.warnings.some((w) => w.includes("Extra")), unknown.warnings)

// a JSON Schema as the source (jsonschema.js, through Xsd.parse): the tree, and a JSON order read with it
const Xsd = require(path.join(P, "xsd.js"))
const js = Xsd.parse(fs.readFileSync(path.join(S, "order.schema.json"), "utf8"))
check("JSON Schema: one root, no warnings", js.json && js.roots.join() === "Order" && !js.warnings.length, js)
const jt = js.tree("Order")
const kid = (n, name) => n.children.find((c) => c.name === name)
check("JSON Schema: required / optional", kid(jt, "number").min === 1 && kid(jt, "delivery").min === 0)
check("JSON Schema: $ref facets", kid(jt, "buyer").type === "GLN" && kid(jt, "buyer").facets.pattern[0] === "[0-9]{13}", kid(jt, "buyer"))
check("JSON Schema: date format", kid(jt, "date").facets.base === "date")
const lines = kid(jt, "lines")
check("JSON Schema: array repeats", lines.min === 1 && lines.max === Infinity && kid(lines, "price").facets.base === "decimal", lines)
check("JSON Schema: enum", kid(jt, "currency").facets.enumeration.join() === "EUR,RON,USD")
const recursive = Xsd.parse(JSON.stringify({ type: "object", properties: { node: { $ref: "#/$defs/N" } }, $defs: { N: { type: "object", properties: { child: { $ref: "#/$defs/N" } } } } }))
check("JSON Schema: recursion stops", kid(kid(recursive.tree("root"), "node"), "child").recursive)
let notSchema = null
try { Xsd.parse('{"number":"PO-1"}') } catch (e) { notSchema = e.message }
check("JSON Schema: a sample JSON isn't a schema", notSchema && notSchema.includes("Not a JSON Schema"), notSchema)
// the sample mapping with the JSON paths gives the same EDIFACT-XML for order.json as for order.xml
const JSON_PATHS = { Number: "number", Date: "date", Currency: "currency", Buyer: "buyer", Supplier: "supplier", Delivery: "delivery",
  "Lines.Line": "lines", "@number": "number", Item: "item", "Quantity.#text": "quantity", "Quantity.@unit": "unit", Price: "price" }
const jsonMapping = Object.assign({}, mapping, {
  sourceXsd: fs.readFileSync(path.join(S, "order.schema.json"), "utf8"), sourceRoot: "Order",
  rules: JSON.parse(JSON.stringify(mapping.rules, (k, v) => ((k === "src" || k === "forEach") && JSON_PATHS[v] ? JSON_PATHS[v] : v))),
})
const rj = C.toEdifactXml({ text: fs.readFileSync(path.join(S, "order.json"), "utf8"), mapping: jsonMapping, structure, syntax: "UNOC", transliterate: true, runDate })
check("order.json through a JSON Schema mapping = order.xml", rj.ok && rj.xml === r.xml, { errors: rj.errors, xml: rj.xml.slice(0, 400) })

// speed: 1000 lines
const many = order.replace(/<Lines>[\s\S]*<\/Lines>/, "<Lines>" + Array.from({ length: 1000 }, (_, i) =>
  `<Line number="${i + 1}"><Item>4000862141404</Item><Quantity unit="PCE">${i + 1}</Quantity><Price>1.50</Price></Line>`).join("") + "</Lines>")
const t0 = Date.now()
const rm = C.toEdifactXml({ text: many, mapping, structure, syntax: "UNOC", transliterate: true, runDate })
const ms = Date.now() - t0
check("1000 lines ok", rm.ok && rm.data.Lines.Line.length === 1000)
console.log(`1000 lines (${(many.length / 1024).toFixed(0)} KB): ${ms} ms in Node`)

console.log(failed ? `${failed} FAILED, ${passed} passed` : `ALL PASSED (${passed})`)
process.exit(failed ? 1 : 0)
