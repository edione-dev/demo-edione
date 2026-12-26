// The function catalog's own examples are its tests: every example in pb_pages/app/mappings/_private/functions.js is
// run here, plus a few cases that need a context (runDate, checkCode, valueMap, position) and a check that every
// function is described (group, desc, args, returns).
//
//   node tests/functions.cjs        (from the project folder)
const path = require("path")
const assert = require("assert")
const { FUNCTIONS, meta } = require(path.join(__dirname, "../pb_pages/app/mappings/_private/functions.js"))

let passed = 0
const failed = []
function call(name, args, extra) {
  const errors = []
  const ctx = { position: 1, valueMaps: {}, codeLists: {}, runDate: new Date("2026-11-22T09:05:07Z"), ...extra, error: (m) => errors.push(m) }
  return { result: FUNCTIONS[name].fn(args, ctx), errors }
}
function check(label, fnName, args, expected, expectError, extra) {
  try {
    const { result, errors } = call(fnName, args, extra)
    assert.deepStrictEqual(result, expected)
    if (expectError) assert.ok(errors.some((e) => e.startsWith(expectError)), "expected an error starting with " + expectError + ", got " + JSON.stringify(errors))
    else assert.deepStrictEqual(errors, [])
    passed++
  } catch (err) {
    failed.push(label + ": " + err.message.split("\n")[0])
  }
}

// 1. every function is described
const GROUPS = ["text", "date", "number", "list", "logic", "code"]
for (const [name, f] of Object.entries(FUNCTIONS)) {
  try {
    assert.ok(GROUPS.includes(f.group), "group " + f.group)
    assert.ok(typeof f.desc === "string" && f.desc.length > 5, "desc")
    assert.ok(Array.isArray(f.args) && f.args.every((a) => a.name && a.type), "args")
    assert.ok(typeof f.returns === "string", "returns")
    assert.ok(Array.isArray(f.examples), "examples")
    assert.ok(typeof f.effect === "function", "effect (for the design-time checks)")
    passed++
  } catch (err) {
    failed.push(name + " description: " + err.message)
  }
}

// 2. the examples
for (const [name, f] of Object.entries(FUNCTIONS))
  f.examples.forEach((e, i) => check(`${name} example ${i + 1} ${JSON.stringify(e.args)}`, name, e.args, e.result, e.error))

// 3. functions that need the context
check("runDate yyyyMMdd", "runDate", ["yyyyMMdd"], "20261122")
check("runDate HHmmss", "runDate", ["HHmmss"], "090507")
check("runDate from ISO text", "runDate", ["yyyyMMdd"], "20270101", null, { runDate: "2027-01-01T00:00:00Z" })
check("runDate without a date", "runDate", ["yyyyMMdd"], "", "runDate", { runDate: "nonsense" })
check("checkCode known", "checkCode", ["PCE", "units"], "PCE", null, { codeLists: { units: ["PCE", "KGM"] } })
check("checkCode unknown code", "checkCode", ["PCS", "units"], "PCS", "checkCode", { codeLists: { units: ["PCE", "KGM"] } })
check("checkCode unknown list", "checkCode", ["PCE", "nope"], "PCE", "checkCode")
check("valueMap", "valueMap", ["units", "pcs"], "PCE", null, { valueMaps: { units: { pcs: "PCE" } } })
check("valueMap not found", "valueMap", ["units", "box"], "", "valueMap", { valueMaps: { units: { pcs: "PCE" } } })
check("position", "position", [], 3, null, { position: 3 })
check("formatDate iso date only", "formatDate", ["2026-11-21", "iso", "yyyyMMdd"], "20261121")
check("formatDate iso with Z", "formatDate", ["2026-11-21T23:59:59Z", "iso", "yyyyMMddHHmmss"], "20261121235959")
check("formatDate iso bad", "formatDate", ["21.11.2026", "iso", "yyyyMMdd"], "", "formatDate")
check("empty value stays empty: trim", "trim", [""], "")
check("empty value stays empty: truncate", "truncate", [undefined, 5], "")
check("empty value stays empty: padLeft", "padLeft", ["", 3], "")
check("empty value stays empty: parseNumber", "parseNumber", ["", ","], "")

// 4. the editor's view: meta() has no implementations
for (const m of Object.values(meta())) if ("fn" in m) failed.push("meta() leaks fn")

const total = passed + failed.length
if (failed.length) {
  console.log(failed.map((f) => "FAIL " + f).join("\n"))
  console.log(`${failed.length} of ${total} failed`)
  process.exit(1)
}
console.log(`ALL PASSED (${total} checks, ${Object.keys(FUNCTIONS).length} functions)`)
