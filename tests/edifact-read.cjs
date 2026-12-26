// EDIFACT as a source (step 4, part 2 of the catalog plan, converter.md): edifact-read.js (parse, place in the
// structure), the path filters of engine.js (SG2[NAD.3035=BY]), and the round trip: the ORDERS that the ORDERS
// sample mapping writes (samples/order.edi), read back into order.xsd, gives order.xml again.
//
//   node tests/edifact-read.cjs        (from the project folder)
const fs = require("fs")
const path = require("path")

const here = path.resolve(__dirname, "..")
const P = path.join(here, "pb_pages/app/mappings/_private")
const R = require(path.join(P, "edifact-read.js"))
const C = require(path.join(P, "convert.js"))
const engine = require(path.join(P, "engine.js"))
const S = require(path.join(here, "pb_hooks/lib/structures.js"))
const sample = (name) => fs.readFileSync(path.join(P, "samples", name), "utf8")
if (!S.directories().includes("D96A")) {
  console.log("skipped: needs the EDIFACT directory D.96A: node tools/unece.cjs D96A")
  process.exit(0)
}
const ORDERS = S.expand(S.directory("D96A"), "ORDERS")

let failed = 0
let passed = 0
function check(name, ok, detail) {
  if (ok) passed++
  else {
    failed++
    console.log("FAIL " + name + (detail !== undefined ? ": " + JSON.stringify(detail, null, 1) : ""))
  }
}
const throws = (fn, re) => {
  try {
    fn()
    return false
  } catch (e) {
    return re.test(e.message)
  }
}

/* parse */
{
  const segs = R.parse("UNA:+.? 'UNH+1+ORDERS:D:96A:UN'FTX+AAI+++a?+b?:c?'d??e'")
  check("parse: tags", segs.map((s) => s.tag).join() === "UNH,FTX", segs)
  check("parse: release character", segs[1].elements[3][0] === "a+b:c'd?e", segs[1].elements)
  const own = R.parse("UNA*~.\\ !UNH~1~ORDERS*D*96A*UN!BGM~220~X\\~Y!")
  check("parse: own separators (UNA)", own.length === 2 && own[0].elements[1].join() === "ORDERS,D,96A,UN" && own[1].elements[1][0] === "X~Y", own)
  const nl = R.parse("UNH+1+ORDERS:D:96A:UN'\r\n  BGM+220'\n")
  check("parse: line breaks between segments", nl.length === 2 && nl[1].tag === "BGM", nl)
}

/* read: the sample interchange */
{
  const r = R.read(sample("order.edi"), ORDERS)
  const d = r.data
  check("read: no warnings", r.warnings.length === 0, r.warnings)
  check("read: envelope", r.envelope.sender === "4012345000009" && r.envelope.reference === "1", r.envelope)
  check("read: BGM", d.BGM["1004"] === "PO-4711" && d.BGM.C002["1001"] === "220")
  check("read: DTM is a list (max 35)", Array.isArray(d.DTM) && d.DTM[0].C507["2380"] === "20261114")
  check("read: SG2 groups", d.SG2.length === 3 && d.SG2[2].NAD["3035"] === "DP", d.SG2)
  check("read: nested group SG25/SG28", d.SG25.length === 2 && d.SG25[1].SG28[0].PRI.C509["5118"] === "7.25", d.SG25)
  check("read: UNT", d.UNT["0074"] === "16")

  check("read: wrong message type", throws(() => R.read(sample("order.edi"), S.expand(S.directory("D96A"), "ORDRSP")), /is ORDERS; the mapping's source is ORDRSP/))
  check("read: a segment out of place", throws(() => R.read("UNH+1+ORDERS:D:96A:UN'BGM+220+X'UNS+S'NAD+BY'UNT+5+1'", ORDERS), /Segment 4 \(NAD\)/))
  check("read: no UNH", throws(() => R.read("BGM+220'", ORDERS), /No UNH/))
  const two = R.read(sample("order.edi").replace("UNZ+1+1'", "UNH+2+ORDERS:D:96A:UN'BGM+220+Y'UNT+3+2'UNZ+2+1'"), ORDERS)
  check("read: only the first message (a warning)", two.warnings.some((w) => /more than one message/.test(w)) && two.data.BGM["1004"] === "PO-4711", two.warnings)
  const bad = R.read("UNH+1+ORDERS:D:96A:UN'BGM+220+X'UNT+9+1'", ORDERS)
  check("read: UNT count", bad.warnings.some((w) => /UNT counts 9/.test(w)), bad.warnings)
  // FTX C108 has 4440 five times in place: one list
  const ftx = R.read("UNH+1+ORDERS:D:96A:UN'BGM+220+X'FTX+AAI+++a:b:c'UNT+4+1'", ORDERS)
  check("read: repeats in place are a list", JSON.stringify(ftx.data.FTX[0].C108["4440"]) === '["a","b","c"]', ftx.data.FTX)
}

/* the source tree for the editor: the same names as the object */
{
  const t = R.schemaTree(ORDERS)
  const sg2 = t.children.find((c) => c.name === "SG2")
  const nad = sg2.children[0]
  check("tree: root", t.name === "ORDERS" && t.kind === "element")
  check("tree: group", sg2.max === 99 && sg2.type === "group" && nad.name === "NAD")
  check("tree: composite and element", nad.children.find((c) => c.name === "C082").children[0].name === "3039")
  const c108 = t.children.find((c) => c.name === "FTX").children.find((c) => c.name === "C108")
  check("tree: repeats in place are one element", c108.children.length === 1 && c108.children[0].max === 5, c108.children.map((c) => c.name + "/" + c.max))
  check("tree: facets from the format", nad.children.find((c) => c.name === "3035").facets.maxLength === 3)
}

/* filters in paths */
{
  const data = R.read(sample("order.edi"), ORDERS).data
  const get = (p, d = data) => engine.resolve(p, { data: d, root: d })
  check("filter: first match", get("SG2[NAD.3035=SU].NAD.C082.3039") === "4098765000006")
  check("filter: no match", get("SG2[NAD.3035=XX].NAD.C082.3039") === undefined)
  check("filter: all matches", JSON.stringify(get("SG2[NAD.C082.3055=9][].NAD.3035")) === '["BY","SU","DP"]')
  check("filter: on a list of segments", get("DTM[C507.2005=137].C507.2380") === "20261114")
  check("preview: a filter in the context path", engine.preview({ src: "NAD.C082.3039" }, data, "SG2[NAD.3035=SU][]").value === "4098765000006" && engine.preview({ src: "PRI.C509.5118" }, data, "SG25.SG28").value === "12.5")
  check("filter: [] still works", JSON.stringify(get("SG25[].LIN.1082")) === '["1","2"]')
}

/* round trip: order.edi → order.xsd (XML) = order.xml (12.50 is written 12.5 in EDIFACT) */
{
  const rules = [
    { id: "n", target: "Number", expr: { src: "BGM.1004" } },
    { id: "d", target: "Date", expr: { fn: "formatDate", args: [{ src: "DTM[C507.2005=137].C507.2380" }, "yyyyMMdd", "yyyy-MM-dd"] } },
    { id: "c", target: "Currency", expr: { src: "SG7[CUX.C504.6347=2].CUX.C504.6345" } },
    { id: "b", target: "Buyer", expr: { src: "SG2[NAD.3035=BY].NAD.C082.3039" } },
    { id: "s", target: "Supplier", expr: { src: "SG2[NAD.3035=SU].NAD.C082.3039" } },
    { id: "dp", target: "Delivery", expr: { src: "SG2[NAD.3035=DP].NAD.C082.3039" } },
    { id: "line", target: "Lines/Line", forEach: "SG25" },
    { id: "nr", target: "Lines/Line/@number", expr: { src: "LIN.1082" } },
    { id: "item", target: "Lines/Line/Item", expr: { src: "LIN.C212.7140" } },
    { id: "unit", target: "Lines/Line/Quantity/@unit", expr: { src: "QTY[C186.6063=21].C186.6411" } },
    { id: "qty", target: "Lines/Line/Quantity/#text", expr: { src: "QTY[C186.6063=21].C186.6060" } },
    { id: "price", target: "Lines/Line/Price", expr: { src: "SG28[PRI.C509.5125=AAA].PRI.C509.5118" } },
  ]
  const r = C.toDocument({ text: sample("order.edi"), mapping: { sourceMessage: "ORDERS_D96A", destXsd: sample("order.xsd"), destRoot: "Order", rules }, sourceStructure: ORDERS })
  const norm = (x) => x.replace(/<\?xml[^>]*\?>/, "").replace(/>\s+</g, "><").trim()
  check("round trip: ok", r.ok, r.errors)
  check("round trip: order.xml again", norm(r.output) === norm(sample("order.xml").replace("12.50", "12.5")), [norm(r.output)])
  const e = C.toDocument({ text: sample("order.edi"), mapping: { sourceMessage: "ORDERS_D96A", destXsd: sample("order.xsd"), destRoot: "Order", rules } })
  check("round trip: no structure, a clear error", !e.ok && /isn't in the structures catalog/.test(e.errors[0].message), e.errors)
}

console.log(failed ? `${failed} FAILED, ${passed} passed` : `ALL PASSED (${passed} checks)`)
process.exit(failed ? 1 : 0)
