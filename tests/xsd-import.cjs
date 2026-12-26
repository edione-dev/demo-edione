// xsd.js with a schema in several files (xs:import, xs:include), like UBL: made-up files, the same shape.
//   main/order.xsd imports common/basic.xsd (prefix b) and common/types.xsd (prefix t); basic.xsd has a type
//   with the same name as one in types.xsd (b:IDType extends t:IDType); main includes a chameleon file
//   (no targetNamespace) and imports a namespace with no file.
//
//   node tests/xsd-import.cjs        (from the project folder)
const path = require("path")
const Xsd = require(path.join(__dirname, "..", "pb_pages/app/mappings/_private/xsd.js"))

let failed = 0
let passed = 0
function check(name, ok, detail) {
  if (ok) passed++
  else {
    failed++
    console.log("FAIL " + name + (detail !== undefined ? ": " + JSON.stringify(detail, null, 1) : ""))
  }
}

const XS = 'xmlns:xs="http://www.w3.org/2001/XMLSchema"'
const files = {
  "main/order.xsd": `<?xml version="1.0"?>
<xs:schema ${XS} xmlns="urn:test:order" xmlns:b="urn:test:basic" targetNamespace="urn:test:order" elementFormDefault="qualified">
  <xs:import namespace="urn:test:basic" schemaLocation="../common/basic.xsd"/>
  <xs:import namespace="urn:test:nowhere" schemaLocation="../common/missing.xsd"/>
  <xs:include schemaLocation="lines.xsd"/>
  <xs:element name="Order" type="OrderType"/>
  <xs:complexType name="OrderType">
    <xs:sequence>
      <xs:element ref="b:ID"/>
      <xs:element ref="b:Note" minOccurs="0" maxOccurs="unbounded"/>
      <xs:element name="Line" type="LineType" maxOccurs="unbounded"/>
    </xs:sequence>
  </xs:complexType>
</xs:schema>`,
  // a chameleon include: no targetNamespace, takes urn:test:order
  "main/lines.xsd": `<?xml version="1.0"?>
<xs:schema ${XS} xmlns:b="urn:test:basic" elementFormDefault="qualified">
  <xs:complexType name="LineType">
    <xs:sequence>
      <xs:element ref="b:ID"/>
      <xs:element name="Quantity" type="QuantityType"/>
    </xs:sequence>
  </xs:complexType>
  <xs:simpleType name="QuantityType"><xs:restriction base="xs:decimal"><xs:totalDigits value="9"/></xs:restriction></xs:simpleType>
</xs:schema>`,
  "common/basic.xsd": `<?xml version="1.0"?>
<xs:schema ${XS} xmlns="urn:test:basic" xmlns:t="urn:test:types" targetNamespace="urn:test:basic" elementFormDefault="qualified">
  <xs:import namespace="urn:test:types" schemaLocation="types.xsd"/>
  <xs:element name="ID" type="IDType"/>
  <xs:element name="Note" type="t:TextType"/>
  <xs:complexType name="IDType">
    <xs:simpleContent><xs:extension base="t:IDType"/></xs:simpleContent>
  </xs:complexType>
</xs:schema>`,
  "common/types.xsd": `<?xml version="1.0"?>
<xs:schema ${XS} xmlns="urn:test:types" targetNamespace="urn:test:types">
  <xs:import namespace="urn:test:basic"/>
  <xs:complexType name="IDType">
    <xs:simpleContent>
      <xs:extension base="IDContent"><xs:attribute name="schemeID" type="xs:token"/></xs:extension>
    </xs:simpleContent>
  </xs:complexType>
  <xs:simpleType name="IDContent"><xs:restriction base="xs:string"><xs:maxLength value="35"/></xs:restriction></xs:simpleType>
  <xs:complexType name="TextType">
    <xs:simpleContent><xs:extension base="xs:string"><xs:attribute name="languageID" type="xs:language"/></xs:extension></xs:simpleContent>
  </xs:complexType>
</xs:schema>`,
}

const main = "main/order.xsd"
const s = Xsd.parse(files[main], { path: main, files })
const tree = s.tree("Order")
const kid = (n, name) => n.children.find((c) => c.name === name)

check("files read", JSON.stringify(s.files) === JSON.stringify(["main/order.xsd", "common/basic.xsd", "common/types.xsd", "main/lines.xsd"]), s.files)
check("roots: only the main file's", JSON.stringify(s.roots) === JSON.stringify(["Order"]), s.roots)
check("target namespace", s.targetNamespace === "urn:test:order", s.targetNamespace)
check("prefixes", s.namespaces["urn:test:basic"] === "b" && s.namespaces["urn:test:types"] === "t", s.namespaces)
check("one warning: the missing file", s.warnings.length === 1 && /missing\.xsd/.test(s.warnings[0]), s.warnings)

const id = kid(tree, "ID")
check("imported element", id && id.ns === "urn:test:basic" && id.type === "IDType", id)
// b:IDType extends t:IDType (same local name, other namespace): the attribute and the text rules come through
check("same name, two namespaces", id && kid(id, "schemeID") && kid(id, "(text)") && /35 chars/.test(kid(id, "(text)").type), id && id.children)
check("text facets", id && kid(id, "(text)").facets && kid(id, "(text)").facets.maxLength === 35, id && kid(id, "(text)"))
const note = kid(tree, "Note")
check("imported type, occurrences", note && note.min === 0 && note.max === Infinity && kid(note, "languageID"), note)
check("unqualified attribute has no ns", note && !kid(note, "languageID").ns, note && kid(note, "languageID"))

const line = kid(tree, "Line")
check("chameleon include: local element qualified", line && line.ns === "urn:test:order" && line.type === "LineType", line)
const qty = line && kid(line, "Quantity")
check("chameleon include: its simple type", qty && /9 digits/.test(qty.details) && qty.facets.base === "decimal", qty)
check("imported element inside the include", line && kid(line, "ID") && kid(line, "ID").ns === "urn:test:basic", line)

// one file, as before: no options, no warnings
const one = Xsd.parse(`<xs:schema ${XS}><xs:element name="A" type="xs:string"/></xs:schema>`)
check("one file still works", one.roots[0] === "A" && one.warnings.length === 0 && !one.tree("A").ns, one)
// a flat upload: the file found by its name when the relative path doesn't match
const flat = { "order.xsd": files[main], "lines.xsd": files["main/lines.xsd"], "basic.xsd": files["common/basic.xsd"], "types.xsd": files["common/types.xsd"] }
const f = Xsd.parse(flat["order.xsd"], { path: "order.xsd", files: flat })
check("flat files, found by name", f.files.length === 4 && kid(f.tree("Order"), "ID").children.length === 2, f.files)

/* a lazy tree: the same schema, built on reading */
{
  const DestTree = require(path.join(__dirname, "..", "pb_pages/app/mappings/_private/desttree.js"))
  const engine = require(path.join(__dirname, "..", "pb_pages/app/mappings/_private/engine.js"))
  const ls = Xsd.parse(files[main], { path: main, files })
  const lt = ls.tree("Order", { lazy: true })
  const lline = kid(lt, "Line")
  check("lazy: root content built, deeper not", kid(lt, "ID") && lline && lline.lazy === true, lline && { lazy: lline.lazy })
  check("lazy: details without building", lline && lline.type === "LineType" && lline.lazy === true, lline && lline.details)
  check("lazy: children on reading", lline && lline.children.map((c) => c.name).join() === "ID,Quantity" && lline.lazy === false, lline && lline.children.map((c) => c.name))
  check("lazy: JSON doesn't build", !("children" in JSON.parse(JSON.stringify(kid(ls.tree("Order", { lazy: true }), "Line")))))

  // the destination: lazy records, keys set when built; the engine reads the paths it needs
  const rules = [
    { id: "id", target: "ID/#text", expr: { src: "Number" } },
    { id: "lines", target: "Line", forEach: "Lines" },
    { id: "lid", target: "Line/ID/#text", expr: { src: "No" } },
    { id: "qty", target: "Line/Quantity", expr: { src: "Qty" } },
  ]
  const input = { Number: "PO-1", Lines: [{ No: "1", Qty: "5" }, { No: "2", Qty: "7" }] }
  const run = (lazy) => {
    const d = DestTree.fromSchema(Xsd.parse(files[main], { path: main, files }), "Order", "xsd", lazy ? { lazy: true } : undefined)
    const c = engine.compileTree(d, { rules })
    const r = engine.runTree(c, input, { trace: false })
    return { d, errors: c.errors.concat(r.errors), xml: DestTree.write(d, r.tree) }
  }
  const eager = run(false)
  const lazy = run(true)
  const lazyLine = lazy.d.tree.find((n) => n.id === "Line")
  check("lazy dest: no errors", !lazy.errors.length && !eager.errors.length, lazy.errors.concat(eager.errors))
  check("lazy dest: same document as eager", lazy.xml === eager.xml && /<Quantity>7<\/Quantity>/.test(lazy.xml), { lazy: lazy.xml, eager: eager.xml })
  check("lazy dest: keys of built children", lazyLine && !lazyLine.lazy && lazyLine.children.map((c) => c.key).join() === "Line/ID,Line/Quantity", lazyLine && lazyLine.children.map((c) => c.key))
  check("prefixes in the XML", /<Order xmlns="urn:test:order" xmlns:b="urn:test:basic">/.test(lazy.xml) && /<b:ID>PO-1<\/b:ID>/.test(lazy.xml) && /<Line>\s*<b:ID>1<\/b:ID>/.test(lazy.xml), lazy.xml)
  const fresh = DestTree.fromSchema(Xsd.parse(files[main], { path: main, files }), "Order", "xsd", { lazy: true })
  check("lazy dest: unread records stay lazy", fresh.tree.find((n) => n.id === "Line").lazy === true)
}

/* a bundle: the files as one text, only the ones the main file reaches */
{
  const extra = { ...files, "other/unused.xsd": `<xs:schema ${XS}><xs:element name="X" type="xs:string"/></xs:schema>` }
  const text = Xsd.bundle(extra, main)
  const b = JSON.parse(text)
  check("bundle: only the files used", Object.keys(b.files).length === 4 && !b.files["other/unused.xsd"] && b.main === main, Object.keys(b.files))
  check("bundle: files unchanged", b.files["common/types.xsd"] === files["common/types.xsd"])
  check("bundle: kind xsd", Xsd.isBundle(text) && Xsd.kindOf(text) === "xsd" && Xsd.kindOf('{"type":"object"}') === "json-schema" && Xsd.kindOf("<xs:schema/>") === "xsd")
  const bs = Xsd.parse(text)
  check("bundle: parses like the files", JSON.stringify(bs.roots) === JSON.stringify(s.roots) && kid(bs.tree("Order"), "ID").ns === "urn:test:basic", bs.roots)
  let threw = false
  try { Xsd.parse('{"xsdBundle":1,"main":"a.xsd","files":{}}') } catch (_) { threw = true }
  check("bundle: no main file throws", threw)
}

/* a profile: only the listed paths, plus what the schema makes mandatory under them */
{
  const profile = { id: "t", name: "Test profile", root: "Order", keep: ["ID/@schemeID", "Line/Quantity", "Nope/X"], required: ["Note"] }
  const ps = Xsd.parse(Xsd.bundle(files, main, profile))
  const pt = ps.tree("Order")
  const names = (n) => (n.children || []).flatMap((c) => (c.kind === "sequence" || c.kind === "choice" ? names(c) : [c.kind === "attribute" ? "@" + c.name : c.name]))
  check("profile: info", ps.profile && ps.profile.name === "Test profile" && !ps.lazy, ps.profile)
  check("profile: root's children", names(pt).join() === "ID,Note,Line", names(pt))
  check("profile: listed attribute and text", names(kid(pt, "ID")).join() === "@schemeID,(text)", names(kid(pt, "ID")))
  check("profile: required becomes mandatory", kid(pt, "Note").min === 1 && kid(pt, "Note").max === Infinity, kid(pt, "Note"))
  // Line/ID isn't listed but is mandatory (min 1): kept
  check("profile: the schema's mandatory nodes stay", names(kid(pt, "Line")).join() === "ID,Quantity", names(kid(pt, "Line")))
  check("profile: unknown path warned", ps.warnings.some((w) => /Nope\/X/.test(w)), ps.warnings)
  check("profile: whole tree on request", names(ps.tree("Order", { whole: true })).join() === "ID,Note,Line" && kid(ps.tree("Order", { whole: true }), "Note").min === 0)
  // the destination writer and the engine use the profile's tree
  const DestTree = require(path.join(__dirname, "..", "pb_pages/app/mappings/_private/desttree.js"))
  const d = DestTree.fromSchema(ps, "Order", "xsd")
  check("profile: destination mandatory", d.tree.find((n) => n.id === "Note") && d.tree.find((n) => n.id === "Note").min === 1, d.tree.map((n) => [n.id, n.min]))
}

console.log(failed ? `${failed} FAILED, ${passed} passed` : `all ${passed} passed`)
process.exit(failed ? 1 : 0)
