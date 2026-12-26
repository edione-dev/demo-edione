// Order to cash: the sample ORDERS, DESADV and INVOIC (samples/*.edi) through their sample mappings to XML, as the
// flows aza/o2c-* do it. The flow files' examples must be the same texts, and the three messages must fit together.
//
//   node tests/o2c.cjs        (from the project folder)
const fs = require("fs")
const path = require("path")

const here = path.resolve(__dirname, "..")
const P = path.join(here, "pb_pages/app/mappings/_private")
const C = require(path.join(P, "convert.js"))
const S = require(path.join(here, "pb_hooks/lib/structures.js"))
const sample = (name) => fs.readFileSync(path.join(P, "samples", name), "utf8")
if (!S.directories().includes("D96A")) {
  console.log("skipped: needs the EDIFACT directory D.96A: node tools/unece.cjs D96A")
  process.exit(0)
}

let failed = 0
let passed = 0
function check(name, ok, detail) {
  if (ok) passed++
  else {
    failed++
    console.log("FAIL " + name + (detail !== undefined ? ": " + JSON.stringify(detail, null, 1) : ""))
  }
}
const mapping = (file) => {
  const m = JSON.parse(sample(file))
  return Object.assign(m, { destXsd: sample(m.destName) })
}
const run = (text, m) => C.toDocument({ text, mapping: m, sourceStructure: S.targetStructure(m.sourceMessage) })
const all = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}(?: [^>]*)?>([^<]*)</${tag}>`, "g"))].map((x) => x[1])

const out = {}
for (const [flow, edi, file] of [["o2c-1-orders", "order.edi", "order-edi-mapping.json"], ["o2c-2-desadv", "desadv.edi", "desadv-mapping.json"], ["o2c-3-invoic", "invoic.edi", "invoic-mapping.json"]]) {
  const m = mapping(file)
  const r = run(sample(edi), m)
  check(edi + ": converts", r.ok && !(r.warnings || []).length, [r.errors, r.warnings])
  out[flow] = r.output || ""
  const def = require(path.join(here, `pb_hooks/flows/aza/${flow}.flow.js`)).def
  const t = def.tests()[0]
  check(flow + ": the flow's example is the sample", t.request.body === sample(edi))
  check(flow + ": the flow's XML is the mapping's", t.answer.body === r.output)
  check(flow + ": the flow runs this mapping", def.map.mapping.name === m.name && def.map.mapping.version === 1, def.map.mapping)
  check(flow + ": the other message type is refused", !run(def.tests()[1].request.body, m).ok)
}

/* one story: the same order, buyer, supplier and items; sent ≤ ordered, billed = sent, the sums are right */
{
  const [o, d, i] = [out["o2c-1-orders"], out["o2c-2-desadv"], out["o2c-3-invoic"]]
  check("the order number", all(o, "Number")[0] === "PO-4711" && all(d, "Order")[0] === "PO-4711" && all(i, "Order")[0] === "PO-4711")
  check("the invoice names the despatch advice", all(i, "Despatch")[0] === all(d, "Number")[0])
  for (const t of ["Buyer", "Supplier", "Item"]) check("the same " + t, all(o, t).join() === all(d, t).join() && all(o, t).join() === all(i, t).join())
  const [qo, qd, qi] = [o, d, i].map((x) => all(x, "Quantity").map(Number))
  check("sent at most what was ordered", qd.every((q, n) => q <= qo[n]) && qd[0] < qo[0], [qo, qd])
  check("billed what was sent", qi.join() === qd.join(), [qd, qi])
  const price = all(i, "Price").map(Number), amount = all(i, "Amount").map(Number)
  const [net, rate, vat, gross] = ["Net", "VatRate", "Vat", "Gross"].map((t) => Number(all(i, t)[0]))
  check("line amounts", amount.every((a, n) => Math.abs(a - qi[n] * price[n]) < 0.005), [qi, price, amount])
  check("totals", Math.abs(amount.reduce((a, b) => a + b, 0) - net) < 0.005 && Math.abs(net * rate / 100 - vat) < 0.005 && Math.abs(net + vat - gross) < 0.005, [net, rate, vat, gross])
}

/* DESADV with two packages: each keeps its own label and lines */
{
  const two = sample("desadv.edi")
    .replace("LIN+2++", "CPS+3+1+3'\nPAC+1'\nPCI+33E'\nGIN+BJ+340987650000000028'\nLIN+2++")
    .replace("UNT+18+1", "UNT+22+1")
  const r = run(two, mapping("desadv-mapping.json"))
  const packs = r.ok ? r.output.split("<Package>").slice(1) : []
  check("two packages", packs.length === 2 && /340987650000000011/.test(packs[0]) && /340987650000000028/.test(packs[1]), r.errors || r.output)
  check("each with its own line", packs.length === 2 && all(packs[0], "Item").join() === "4000862141404" && all(packs[1], "Item").join() === "4000862141411", r.output)
}

console.log(failed ? `${failed} FAILED, ${passed} passed` : `ALL PASSED (${passed} checks)`)
process.exit(failed ? 1 : 0)
