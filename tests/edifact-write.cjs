// edifact-write.js (EDIFACT-XML -> EDIFACT text) on the cases of edifact-write.cases.json. Each `want` was made by
// the Rust module it replaced (wasm/edifact 0.1.0, 2026-12-26): the output or the error must be the same.
//
//   node tests/edifact-write.cjs        (from the project folder)
const path = require("path")
const { write } = require(path.join(__dirname, "../pb_pages/app/mappings/_private/edifact-write.js"))
const { structure, cases } = require("./edifact-write.cases.json")

let failed = 0
function check(name, input, want) {
  let got
  try {
    got = write({ structure, ...input })
  } catch (err) {
    got = { error: { code: err.code, message: err.message } }
  }
  if (JSON.stringify(got) === JSON.stringify(want)) return
  failed++
  console.log(`FAIL ${name}\n  want ${JSON.stringify(want)}\n  got  ${JSON.stringify(got)}`)
}

for (const c of cases) check(c.name, c.input, c.want)

// where it differs from the Rust module on purpose
const bgm = (v) => `<M_ORDERS><S_BGM><D_1004>${v}</D_1004></S_BGM></M_ORDERS>`
const error = (code, message) => ({ error: { code, message } })
const own = [
  // Rust dropped the text after the comment
  ["a comment inside a value", { xml: bgm("a<!-- c -->b") }, { edifact: "UNH+1+ORDERS:D:96A:UN'\nBGM++ab'\nUNT+3+1'\n", segments: 3 }],
  ["a control character", { xml: bgm("a\nb") }, error("bad_char", "segment 2 (BGM) D_1004: (U+000A) isn't allowed in UNOC")],
  ["bad XML", { xml: "<M_ORDERS>" }, error("bad_xml", "the XML doesn't parse: line 1, column 11: <M_ORDERS> isn't closed")],
  ["no xml", {}, error("bad_input", "xml is required (text)")],
  ["envelope without a recipient", { xml: bgm("1"), envelope: { sender: { id: "1" } } }, error("bad_input", "envelope.recipient.id is required (text)")],
]
for (const c of own) check(...c)

const total = cases.length + own.length
console.log(failed ? `${failed} FAILED of ${total}` : `ALL PASSED (${total})`)
process.exit(failed ? 1 : 0)
