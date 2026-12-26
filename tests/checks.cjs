// A3, the design-time checks (pb_pages/app/mappings/_private/checks.js), on the real ORDERS D.96A structure:
//   1. the sample mapping (order.xsd -> ORDERS) has no findings;
//   2. each check finds its problem, and its fix makes the rule clean (and still runs in the engine);
//   3. "It's fine" (accept) hides a finding; patterns and facets are read as expected.
// The source shapes are written by hand from samples/order.xsd (the XSD reader needs a browser DOM).
//
//   node tests/checks.cjs        (from the project folder)
const fs = require("fs")
const path = require("path")
const assert = require("assert")
const dir = path.join(__dirname, "../pb_pages/app/mappings/_private")
const Checks = require(path.join(dir, "checks.js"))
const engine = require(path.join(dir, "engine.js"))
global.window = globalThis
eval(fs.readFileSync(path.join(dir, "mapping.js"), "utf8")) // window.Mapping
const Mapping = globalThis.Mapping

const Structures = require("../pb_hooks/lib/structures.js")
if (!Structures.directories().includes("D96A")) {
  console.log("skipped: needs the EDIFACT directory D.96A: node tools/unece.cjs D96A")
  process.exit(0)
}
const structure = Structures.targetStructure("ORDERS_D96A")
Mapping.targetKeys(structure.tree)
const byKey = new Map()
const walk = (list) => list.forEach((n) => (byKey.set(n.key, n), walk(n.children || [])))
walk(structure.tree)

// samples/order.xsd, as the XSD reader gives it (facets) + optional (minOccurs 0)
const S = (facets, optional = false) => Checks.shapeOfSource(facets, optional)
const SAMPLE_SOURCE = {
  Number: S({ base: "string", minLength: 1, maxLength: 35 }),
  Date: S({ base: "date" }),
  Currency: S({ base: "string", enumeration: ["EUR", "RON", "USD"] }),
  Buyer: S({ base: "string", pattern: ["[0-9]{13}"] }),
  Supplier: S({ base: "string", pattern: ["[0-9]{13}"] }),
  Delivery: S({ base: "string", pattern: ["[0-9]{13}"] }, true),
  "Lines.Line.@number": S({ base: "positiveInteger" }),
  "Lines.Line.Item": S({ base: "string", pattern: ["[0-9]{8}|[0-9]{12,14}"] }),
  "Lines.Line.Quantity.#text": S({ base: "decimal" }),
  "Lines.Line.Quantity.@unit": S({ base: "string", enumeration: ["PCE", "KGM", "LTR"] }, true),
  "Lines.Line.Price": S({ base: "decimal", fractionDigits: 4 }, true),
  Lines: { kind: "unknown" },
  "Lines.Line": { kind: "unknown" },
}

function apiFor(rules, source, extra = {}) {
  return {
    dest: (k) => byKey.get(k),
    sourceShape: (p) => source[p] || null,
    contextOf: (t) => Mapping.contextOf(rules, t, false),
    resolve: Mapping.resolve,
    valueMaps: extra.valueMaps || {},
  }
}
const run = (rules, source, extra) => Checks.checkRules(rules, apiFor(rules, source, extra))

let passed = 0
const failed = []
function test(name, fn) {
  try {
    fn()
    passed++
  } catch (err) {
    failed.push(name + ": " + err.message.split("\n")[0])
  }
}
// the findings of one rule, by code
const codes = (found, id) => (found.get(id) || []).map((f) => f.code)
// applies the first fix of `code` (with an answer for ask), checks the rule is clean after it and still compiles
function fixClean(rules, source, id, code, answer, fixIndex = 0) {
  const f = run(rules, source).get(id).find((x) => x.code === code)
  assert.ok(f, "no " + code + " finding")
  assert.ok(f.fixes.length > fixIndex, "no fix " + fixIndex + " for " + code)
  const fixed = rules.map((r) => (r.id === id ? Checks.applyFix(r, f.fixes[fixIndex], answer) : r))
  const after = codes(run(fixed, source), id)
  assert.ok(!after.includes(code), `still ${code} after "${f.fixes[fixIndex].label}": ${JSON.stringify(run(fixed, source).get(id))}`)
  const compiled = engine.compile(structure, { rules: fixed })
  assert.deepStrictEqual(compiled.errors, [], "the fixed rules don't compile")
  return fixed
}

/* 1. the sample */

const sample = JSON.parse(fs.readFileSync(path.join(dir, "samples/order-mapping.json"), "utf8")).rules
test("the sample mapping has no findings", () => {
  const found = run(sample, SAMPLE_SOURCE)
  assert.deepStrictEqual([...found.entries()], [])
})

/* 2. each check */

const NOTE = { Note: S({ base: "string", maxLength: 500 }) }
const ftx = (expr) => [
  { id: "ftx-q", target: "FTX/4451", expr: "AAI" },
  { id: "ftx-t", target: "FTX/C108/4440", expr },
]

test("length: 500 → an..70 is found", () => assert.deepStrictEqual(codes(run(ftx({ src: "Note" }), NOTE), "ftx-t"), ["length"]))
test("length: fix 1 = split into 5 × 70 (the repeats of 4440)", () => {
  const f = run(ftx({ src: "Note" }), NOTE).get("ftx-t")[0]
  assert.deepStrictEqual(f.fixes[0].step, { fn: "split", args: [70, 5] })
  const fixed = fixClean(ftx({ src: "Note" }), NOTE, "ftx-t", "length")
  assert.deepStrictEqual(fixed[1].expr, { src: "Note", pipe: [{ fn: "split", args: [70, 5] }] })
})
test("length: fix 2 = truncate 70", () => fixClean(ftx({ src: "Note" }), NOTE, "ftx-t", "length", null, 1))
test("length: unknown length into a short element (an..35) is found", () => {
  const rules = [{ id: "n", target: "BGM/1004", expr: { src: "X" } }]
  assert.deepStrictEqual(codes(run(rules, { X: S({ base: "string" }) }), "n"), ["length"])
})
test("length: unknown length into a long element (an..70) is not", () => {
  assert.deepStrictEqual(codes(run(ftx({ src: "X" }), { X: S({ base: "string" }) }), "ftx-t"), [])
})
test("length: JSON-like unknown source (no XSD) is not", () => {
  const rules = [{ id: "n", target: "BGM/1004", expr: { src: "X" } }]
  assert.deepStrictEqual(codes(run(rules, {}), "n"), [])
})

const QTY = (facets) => ({ Q: S(facets) })
const qty = (expr) => [
  { id: "q-q", target: "SG25/QTY/C186/6063", expr: "21" },
  { id: "q", target: "SG25/QTY/C186/6060", expr },
]
test("number: text → n..15 is found", () => assert.ok(codes(run(qty({ src: "Q" }), QTY({ base: "string", maxLength: 10 })), "q").includes("number")))
test("number: fix = parseNumber ','", () => fixClean(qty({ src: "Q" }), QTY({ base: "string", maxLength: 10 }), "q", "number"))
test("number: a decimal → n..15 is fine", () => assert.deepStrictEqual(codes(run(qty({ src: "Q" }), QTY({ base: "decimal" })), "q"), []))
test("digits: totalDigits 20 → n..15 is found", () => assert.deepStrictEqual(codes(run(qty({ src: "Q" }), QTY({ base: "decimal", totalDigits: 20 })), "q"), ["digits"]))

const DTM = (expr, code = "102") => [
  { id: "d-q", target: "DTM/C507/2005", expr: "137" },
  { id: "d", target: "DTM/C507/2380", expr },
  { id: "d-f", target: "DTM/C507/2379", expr: code },
]
test("date: xs:date → 2380 with 2379 = 102 is found", () => assert.deepStrictEqual(codes(run(DTM({ src: "Date" }), SAMPLE_SOURCE), "d"), ["date"]))
test("date: fix = formatDate iso → yyyyMMdd", () => {
  const fixed = fixClean(DTM({ src: "Date" }), SAMPLE_SOURCE, "d", "date")
  assert.deepStrictEqual(fixed[1].expr.pipe, [{ fn: "formatDate", args: ["iso", "yyyyMMdd"] }])
  const out = engine.run(engine.compile(structure, { rules: fixed }), { Date: "2026-11-21" }, { trace: false })
  assert.ok(out.xml.includes("<D_2380>20261121</D_2380>"), out.xml)
})
test("date: written as yyMMdd while 2379 = 102 is found, fix sets the pattern", () => {
  const rules = DTM({ fn: "formatDate", args: [{ src: "Date" }, "yyyy-MM-dd", "yyMMdd"] })
  assert.deepStrictEqual(codes(run(rules, SAMPLE_SOURCE), "d"), ["date"])
  const fixed = fixClean(rules, SAMPLE_SOURCE, "d", "date")
  assert.strictEqual(fixed[1].expr.args[2], "yyyyMMdd")
})
test("date: 2379 = 203 expects CCYYMMDDHHMM", () => {
  const f = run(DTM({ src: "Date" }, "203"), SAMPLE_SOURCE).get("d")[0]
  assert.deepStrictEqual(f.fixes[0].step, { fn: "formatDate", args: ["iso", "yyyyMMddHHmm"] })
})

test("fixed: n3 needs exactly 3 digits, fix = padLeft 3", () => {
  // UNH/S009... has no fixed n element we may map; use a made-up node through the api
  const rules = [{ id: "x", target: "BGM/1004", expr: { src: "N" } }]
  const api = apiFor(rules, { N: S({ base: "string", pattern: ["[0-9]{1,3}"] }) })
  const dest = api.dest
  api.dest = (k) => (k === "BGM/1004" ? Object.assign({}, dest(k), { format: "n3" }) : dest(k))
  const f = Checks.checkRules(rules, api).get("x")
  assert.deepStrictEqual(f.map((x) => x.code), ["fixed"])
  assert.deepStrictEqual(f[0].fixes[0].step, { fn: "padLeft", args: [3] })
  const fixed = Checks.applyFix(rules[0], f[0].fixes[0])
  assert.deepStrictEqual(Checks.checkRules([fixed], api).get("x"), undefined)
})

const NAD = (deliverySrc) => [
  { id: "g", target: "SG2[DP]/NAD/3035", expr: "DP" },
  { id: "gln", target: "SG2[DP]/NAD/C082/3039", expr: { src: deliverySrc } },
  { id: "agency", target: "SG2[DP]/NAD/C082/3055", expr: "9" },
  { id: "name", target: "SG2[DP]/NAD/C080/3036", expr: { src: "Name" } },
]
const NADSRC = Object.assign({ Name: S({ base: "string", maxLength: 35 }) }, SAMPLE_SOURCE)
test("optional: optional source → mandatory element, segment written by another field, is found", () =>
  assert.deepStrictEqual(codes(run(NAD("Delivery"), NADSRC), "gln"), ["optional"]))
test("optional: fix = default with the user's answer", () => {
  const fixed = fixClean(NAD("Delivery"), NADSRC, "gln", "optional", "4000000000009")
  assert.deepStrictEqual(fixed[1].expr.pipe, [{ fn: "default", args: ["4000000000009"] }])
})
test("optional: alone in its segment (the sample's DP) is not", () =>
  assert.deepStrictEqual(codes(run(NAD("Delivery").slice(0, 3), NADSRC), "gln"), []))
test("optional: in a conditional composite nobody else fills, it is not (C082 left out when empty)", () =>
  assert.deepStrictEqual(codes(run(NAD("Delivery").filter((r) => r.id !== "agency"), NADSRC), "gln"), []))

test("value: a constant that doesn't fit (2200 → an..3) is found", () => {
  const rules = [{ id: "c", target: "BGM/C002/1001", expr: "2200" }]
  assert.deepStrictEqual(codes(run(rules, {}), "c"), ["value"])
})
test("value: an enumeration value too long is found", () => {
  const rules = [{ id: "u", target: "SG25/QTY/C186/6411", expr: { src: "U" } }]
  assert.deepStrictEqual(codes(run(rules, { U: S({ base: "string", enumeration: ["PCE", "PIECE"] }) }), "u"), ["value"])
})
test("value: a value map's targets are checked", () => {
  const rules = [{ id: "u", target: "SG25/QTY/C186/6411", expr: { fn: "valueMap", args: ["units", { src: "U" }] } }]
  const found = run(rules, { U: S({ base: "string" }) }, { valueMaps: { units: { pcs: "PCE", box: "BOXES" } } })
  assert.deepStrictEqual(codes(found, "u"), ["value"])
})

/* 3. accept, steps already there, patterns */

test("accept hides a finding", () => {
  const rules = ftx({ src: "Note" })
  rules[1] = Checks.accept(rules[1], "length")
  assert.deepStrictEqual(codes(run(rules, NOTE), "ftx-t"), [])
  assert.deepStrictEqual(rules[1].accept, ["length"])
})
test("a pipeline already fixing it: trim → truncate 70 is clean", () =>
  assert.deepStrictEqual(codes(run(ftx({ src: "Note", pipe: [{ fn: "trim" }, { fn: "truncate", args: [70] }] }), NOTE), "ftx-t"), []))
test("a pipeline making it worse: concat with 500 + 500 is found", () =>
  assert.deepStrictEqual(codes(run(ftx({ fn: "concat", args: [" ", { src: "Note" }, { src: "Note" }] }), NOTE), "ftx-t"), ["length"]))
test("patterns: [0-9]{13} = 13 digits; [0-9]{8}|[0-9]{12,14} = 8..14 digits; [A-Z]{2}[0-9]+ = unbounded, mixed", () => {
  assert.deepStrictEqual(Checks.analyzePattern("[0-9]{13}"), { minLen: 13, maxLen: 13, chars: "digits" })
  assert.deepStrictEqual(Checks.analyzePattern("[0-9]{8}|[0-9]{12,14}"), { minLen: 8, maxLen: 14, chars: "digits" })
  assert.deepStrictEqual(Checks.analyzePattern("[A-Z]{2}[0-9]+"), { minLen: 3, maxLen: Infinity, chars: "any" })
  assert.strictEqual(Checks.analyzePattern("(ab)+"), null)
})
test("the engine runs a pipeline: trim → stripLeadingZeros", () => {
  const rules = [{ id: "n", target: "BGM/1004", expr: { src: "No", pipe: [{ fn: "trim" }, { fn: "stripLeadingZeros" }] } }]
  const out = engine.run(engine.compile(structure, { rules }), { No: "  000123 " }, { trace: false })
  assert.ok(out.xml.includes("<D_1004>123</D_1004>"), out.xml)
})

test("pipeArg: concat as a step puts the value after the separator", () => {
  const rules = [{ id: "n", target: "BGM/1004", expr: { src: "No", pipe: [{ fn: "concat", args: ["-", "X"] }] } }]
  const out = engine.run(engine.compile(structure, { rules }), { No: "PO1" }, { trace: false })
  assert.ok(out.xml.includes("<D_1004>PO1-X</D_1004>"), out.xml)
})
test("pipeArg: valueMap as a step reads the value", () => {
  const rules = [{ id: "u", target: "SG25/QTY/C186/6411", expr: { src: "U", pipe: [{ fn: "valueMap", args: ["units"] }] } }]
  const r = engine.preview(rules[0].expr, { U: "pcs" }, "", { valueMaps: { units: { pcs: "PCE" } } })
  assert.deepStrictEqual(r, { value: "PCE", errors: [] })
  const found = run(rules, { U: S({ base: "string" }) }, { valueMaps: { units: { pcs: "PCE" } } })
  assert.deepStrictEqual(codes(found, "u"), [])
})
test("pipeArg: runDate can't be a step", () => {
  const rules = [{ id: "d", target: "BGM/1004", expr: { src: "No", pipe: [{ fn: "runDate", args: ["yyyyMMdd"] }] } }]
  const errs = engine.compile(structure, { rules }).errors.map((e) => e.message)
  assert.ok(errs.some((m) => m.includes("can't be a pipe step")), JSON.stringify(errs))
})
test("preview: the first line of a forEach context, with a pipe", () => {
  const data = { Lines: { Line: [{ Item: " 0042 " }, { Item: "9" }] } }
  const r = engine.preview({ src: "Item", pipe: [{ fn: "trim" }, { fn: "stripLeadingZeros" }] }, data, "Lines.Line")
  assert.deepStrictEqual(r, { value: "42", errors: [] })
})
test("preview: a function's error is reported", () => {
  const r = engine.preview({ src: "D", pipe: [{ fn: "formatDate", args: ["yyyy-MM-dd", "yyyyMMdd"] }] }, { D: "14.11.2026" }, "")
  assert.strictEqual(r.value, "")
  assert.ok(r.errors[0].startsWith("formatDate"), JSON.stringify(r.errors))
})

const total = passed + failed.length
if (failed.length) {
  console.log(failed.map((f) => "FAIL " + f).join("\n"))
  console.log(`${failed.length} of ${total} failed`)
  process.exit(1)
}
console.log(`ALL PASSED (${total} tests)`)
