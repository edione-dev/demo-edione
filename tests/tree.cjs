// A schema as the destination (step 4 of the catalog plan, converter.md): desttree.js + engine.js compileTree /
// runTree + convert.js toDocument, on the samples. XML → XML and JSON → JSON with "identity" mappings must give
// the input back; then a few rules alone (forEach, context, when, labels, mandatory, numbers, a namespace).
//
//   node tests/tree.cjs        (from the project folder)
const fs = require("fs")
const path = require("path")

const P = path.join(__dirname, "..", "pb_pages/app/mappings/_private")
const C = require(path.join(P, "convert.js"))
const Xsd = require(path.join(P, "xsd.js"))
const DestTree = require(path.join(P, "desttree.js"))
const engine = require(path.join(P, "engine.js"))
const sample = (name) => fs.readFileSync(path.join(P, "samples", name), "utf8")

let failed = 0
let passed = 0
function check(name, ok, detail) {
  if (ok) passed++
  else {
    failed++
    console.log("FAIL " + name + (detail !== undefined ? ": " + JSON.stringify(detail, null, 1) : ""))
  }
}
const norm = (xml) => xml.replace(/<\?xml[^>]*\?>/, "").replace(/<!--[\s\S]*?-->/g, "").replace(/>\s+</g, "><").trim()

/* XML → XML: order.xsd on both sides, every field mapped to itself */
{
  const xsd = sample("order.xsd")
  const rules = [
    ...["Number", "Date", "Currency", "Buyer", "Supplier", "Delivery"].map((f) => ({ id: f, target: f, expr: { src: f } })),
    { id: "line", target: "Lines/Line", forEach: "Lines.Line" },
    { id: "nr", target: "Lines/Line/@number", expr: { src: "@number" } },
    { id: "item", target: "Lines/Line/Item", expr: { src: "Item" } },
    { id: "qty", target: "Lines/Line/Quantity", context: "Quantity" },
    { id: "unit", target: "Lines/Line/Quantity/@unit", expr: { src: "@unit" } },
    { id: "qtyv", target: "Lines/Line/Quantity/#text", expr: { src: "#text" } },
    { id: "price", target: "Lines/Line/Price", expr: { src: "Price" } },
  ]
  const r = C.toDocument({ text: sample("order.xml"), mapping: { sourceXsd: xsd, sourceRoot: "Order", destXsd: xsd, destRoot: "Order", rules } })
  check("xml: ok", r.ok, r.errors)
  check("xml: format", r.format === "xml")
  check("xml: the same document", norm(r.output) === norm(sample("order.xml")), [norm(r.output), norm(sample("order.xml"))])
  check("xml: no warnings", r.warnings.length === 0, r.warnings)

  // Delivery is optional: left out when the source has none; Number is mandatory: an error when missing
  const src2 = sample("order.xml").replace(/\s*<Delivery>[^<]*<\/Delivery>/, "").replace(/<Number>[^<]*<\/Number>/, "")
  const r2 = C.toDocument({ text: src2, mapping: { sourceXsd: xsd, sourceRoot: "Order", destXsd: xsd, destRoot: "Order", rules } })
  check("xml: optional left out", !r2.output.includes("<Delivery>"))
  check("xml: mandatory missing", !r2.ok && r2.errors.some((e) => /mandatory field Number/.test(e.message)), r2.errors)
}

/* JSON → JSON: order.schema.json on both sides */
{
  const js = sample("order.schema.json")
  const root = Xsd.parse(js).roots[0]
  const fields = ["number", "date", "currency", "buyer", "supplier", "delivery"]
  const rules = [
    ...fields.map((f) => ({ id: f, target: f, expr: { src: f } })),
    { id: "lines", target: "lines", forEach: "lines" },
    ...["number", "item", "quantity", "unit", "price"].map((f) => ({ id: "l-" + f, target: "lines/" + f, expr: { src: f } })),
  ]
  const r = C.toDocument({ text: sample("order.json"), mapping: { sourceXsd: js, sourceRoot: root, destXsd: js, destRoot: root, rules } })
  check("json: ok", r.ok, r.errors)
  check("json: format", r.format === "json")
  check("json: the same object (numbers stay numbers)", JSON.stringify(JSON.parse(r.output)) === JSON.stringify(JSON.parse(sample("order.json"))), r.output)
}

/* XML → JSON: the sample XML into the JSON Schema (the names differ: number ← Number, lines ← Lines.Line) */
{
  const js = sample("order.schema.json")
  const rules = [
    { id: "n", target: "number", expr: { src: "Number" } },
    { id: "d", target: "date", expr: { src: "Date" } },
    { id: "c", target: "currency", expr: { src: "Currency" } },
    { id: "b", target: "buyer", expr: { src: "Buyer" } },
    { id: "s", target: "supplier", expr: { src: "Supplier" } },
    { id: "lines", target: "lines", forEach: "Lines.Line" },
    { id: "ln", target: "lines/number", expr: { src: "@number" } },
    { id: "li", target: "lines/item", expr: { src: "Item" } },
    { id: "lq", target: "lines/quantity", expr: { src: "Quantity.#text" } },
    { id: "lu", target: "lines/unit", expr: { src: "Quantity.@unit" } },
    { id: "lp", target: "lines/price", expr: { src: "Price" } },
  ]
  const r = C.toDocument({ text: sample("order.xml"), mapping: { sourceXsd: sample("order.xsd"), sourceRoot: "Order", destXsd: js, destRoot: Xsd.parse(js).roots[0], rules } })
  const o = JSON.parse(r.output)
  check("xml→json: ok", r.ok, r.errors)
  check("xml→json: values", o.number === "PO-4711" && o.lines.length === 2 && o.lines[1].quantity === 3 && o.lines[0].price === 12.5 && o.lines[0].unit === "PCE", o)
  check("xml→json: no delivery rule, none written", !("delivery" in o))
}

/* the engine alone: when, labels, errors in the rules */
{
  const xsd = sample("order.xsd")
  const dest = DestTree.fromSchema(Xsd.parse(xsd), "Order", "xsd")
  const data = { lines: [{ id: "A", q: 1 }, { id: "B", q: 0 }] }
  const rules = [
    { id: "line", target: "Lines/Line", forEach: "lines", when: { fn: "exists", args: [{ src: "q" }] } },
    { id: "item", target: "Lines/Line/Item", expr: { src: "id" } },
  ]
  const run = (rs, d) => engine.runTree(engine.compileTree(dest, { rules: rs }), d, { trace: false })
  const out = DestTree.write(dest, run(rules, data).tree)
  check("when: both lines (0 is a value)", (out.match(/<Line>/g) || []).length === 2, out)
  const bad = engine.compileTree(dest, { rules: [{ id: "x", target: "Nope", expr: "1" }, { id: "y", target: "Lines", expr: "1" }, { id: "z", target: "Number/x", expr: "1" }] })
  check("compile errors", bad.errors.length === 3 && /not in Order/.test(bad.errors[0].message) && /only allowed on fields/.test(bad.errors[1].message), bad.errors)
  const two = run([
    { id: "l1", target: "Lines/Line[a]", context: "a" },
    { id: "i1", target: "Lines/Line[a]/Item", expr: { src: "id" } },
    { id: "l2", target: "Lines/Line[b]", context: "b" },
    { id: "i2", target: "Lines/Line[b]/Item", expr: { src: "id" } },
  ], { a: { id: "first" }, b: { id: "second" } })
  const t = DestTree.write(dest, two.tree)
  check("labels: two instances in order", /first[\s\S]*second/.test(t) && (t.match(/<Line>/g) || []).length === 2, t)
}

/* a namespace on the root */
{
  const ns = '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:x" elementFormDefault="qualified"><xs:element name="R"><xs:complexType><xs:sequence><xs:element name="A" type="xs:string"/></xs:sequence></xs:complexType></xs:element></xs:schema>'
  const d = DestTree.fromSchema(Xsd.parse(ns), "R", "xsd")
  const out = DestTree.write(d, engine.runTree(engine.compileTree(d, { rules: [{ id: "a", target: "A", expr: { src: "v" } }] }), { v: "1 < 2 & 3" }, {}).tree)
  check("namespace and escaping", out.includes('<R xmlns="urn:x">') && out.includes("<A>1 &lt; 2 &amp; 3</A>"), out)
}

console.log(failed ? `${failed} FAILED, ${passed} passed` : `ALL PASSED (${passed} checks)`)
process.exit(failed ? 1 : 0)
