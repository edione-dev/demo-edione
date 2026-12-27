// The version numbers of the update check (pb_hooks/lib/version.js): node tests/version.cjs
const fs = require("fs")
const path = require("path")
const V = require("../pb_hooks/lib/version.js")
const root = path.join(__dirname, "..")
let failed = 0, passed = 0
const check = (name, ok) => (ok ? passed++ : (failed++, console.log("FAIL " + name)))

for (const [a, b, want] of [["0.2.0", "0.1.0", true], ["0.10.0", "0.9.0", true], ["1.0.0", "0.99.99", true], ["0.1.1", "0.1.0", true],
  ["0.1.0", "0.1.0", false], ["0.1.0", "0.2.0", false], ["0.9.9", "1.0.0", false], ["", "0.1.0", false], [undefined, "0.1.0", false],
  ["<b>9.9.9</b>", "0.1.0", false], ["9.9", "0.1.0", false], [9, "0.1.0", false]]) check(`${a} newer than ${b}: ${want}`, V.newer(a, b) === want)

const now = Date.now(), h = 3600e3
check("never checked: due", V.due(null, now))
check("an answer 23 hours ago: not due", !V.due({ at: now - 23 * h, ok: true }, now))
check("an answer 25 hours ago: due", V.due({ at: now - 25 * h, ok: true }, now))
check("a failed try 30 minutes ago: not due", !V.due({ at: now - h / 2, ok: false }, now))
check("a failed try 2 hours ago: due", V.due({ at: now - 2 * h, ok: false }, now))
check("a broken record: due", V.due({}, now))

const { version } = JSON.parse(fs.readFileSync(path.join(root, "pb_hooks/data/version.json"), "utf8"))
const first = (/^## (\S+)/m.exec(fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8")) || [])[1]
check(`version.json (${version}) is the newest entry of CHANGELOG.md (${first})`, version === first)
console.log(failed ? `${failed} FAILED, ${passed} passed` : `ALL PASSED (${passed} checks)`)
process.exit(failed ? 1 : 0)
