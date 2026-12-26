// Runs every flow's tests on your computer, without P1: node tests/flows.cjs [id]
// A flow (pb_hooks/flows/<partner>/<name>.flow.js, see FLOWS.md) is a chain made with lib/flow.js; its tests run
// the whole flow ({ request, answer }, mock: URLs only) or one step ({ step, input, output }). The platform's own
// loader and runner (pb_hooks/lib/flows.js load(), runTests()) are used, like on the Partners page (the flow's column): a broken flow
// fails here too. Exit code 1 when anything fails.
const fs = require("fs")
const path = require("path")
const ROOT = path.join(__dirname, "..", "pb_hooks", "flows")
const { load, runTests } = require("../pb_hooks/lib/flows.js")

const ids = []
const walk = (dir, prefix) => {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (d.isDirectory()) walk(path.join(dir, d.name), prefix + d.name + "/")
    else if (d.name.endsWith(".flow.js")) ids.push(prefix + d.name.slice(0, -".flow.js".length))
  }
}
walk(ROOT, "")
const only = process.argv[2]
let failed = 0, passed = 0, skipped = 0

;(async () => {
  for (const id of ids.filter((x) => !only || x === only)) {
    const l = load(id, () => require(path.join(ROOT, id + ".flow.js")))
    if (l.error) { failed++; console.log(`✗ ${id}: ${l.error}`); continue }
    const results = await runTests(l.def, id)
    if (!results.length) console.log(`- ${id}: no tests`)
    for (const r of results) {
      if (r.skipped) { skipped++; console.log(`~ ${id}: ${r.name} (skipped: ${r.got})`) }
      else if (r.ok) { passed++; console.log(`✓ ${id}: ${r.name}`) }
      else { failed++; console.log(`✗ ${id}: ${r.name}\n    expected ${r.want}\n    got      ${r.got}`) }
    }
  }
  console.log(`\n${passed} passed, ${failed} failed` + (skipped ? `, ${skipped} skipped (they run on the Partners page, in the flow's column)` : ""))
  process.exit(failed ? 1 : 0)
})()
