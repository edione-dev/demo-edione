// The converter's pipeline against edi_converter's golden files: its own tests/golden.cjs runs, with build()
// swapped for ours:
//
//   the repo's mapping (70 rules) + structure -> pb_pages/app/mappings/_private/engine.js (EDIFACT-XML)
//   -> edifact-write.js (EDIFACT text)
//
// The envelope (UNB/UNZ, test flag, newlines) is passed to the writer as the repo's build() makes it.
// Transliteration (diacritics, UNOA upper case) is done on the XML's values, before the writer.
//
//   node tests/engine-golden.cjs        (from the project folder; needs ../edi_converter)
const fs = require("fs")
const path = require("path")

const here = path.resolve(__dirname, "..")
const repo = path.resolve(here, "../edi_converter")
if (!fs.existsSync(repo)) {
  console.log("skipped: needs ../edi_converter (the first version of the converter, not public)")
  process.exit(0)
}
const engine = require(path.join(here, "pb_pages/app/mappings/_private/engine.js"))
const { write } = require(path.join(here, "pb_pages/app/mappings/_private/edifact-write.js"))

const structure = JSON.parse(fs.readFileSync(path.join(repo, "pb_hooks/structures/ORDERS_D96A.json"), "utf8"))
const mapping = JSON.parse(fs.readFileSync(path.join(repo, "pb_hooks/mappings/JSON_Order_to_ORDERS_D96A.json"), "utf8"))
const valueMaps = {}
for (const f of fs.readdirSync(path.join(repo, "pb_hooks/valuemaps")).filter((n) => n.endsWith(".json"))) {
  const vm = JSON.parse(fs.readFileSync(path.join(repo, "pb_hooks/valuemaps", f), "utf8"))
  valueMaps[vm.name] = Object.fromEntries(vm.entries.map((e) => [e.from, e.to]))
}
const compiled = engine.compile(structure, mapping)
if (compiled.errors.length) throw new Error("the repo's mapping doesn't compile here: " + JSON.stringify(compiled.errors))
const edifact = require(path.join(repo, "pb_hooks/lib/edifact.js"))

const unxml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
const toxml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

let calls = 0
let ms = 0
function build(order, partner, options) {
  const now = options.now || new Date()
  const pad = (n) => String(n).padStart(2, "0")
  const result = engine.run(compiled, order, { trace: false, valueMaps })
  let xml = result.xml
  if (partner.transliterate !== false) xml = xml.replace(/>([^<]+)</g, (m, t) => ">" + toxml(edifact.transliterate(unxml(t), partner.syntax)) + "<")
  const input = {
    xml,
    structure,
    envelope: {
      syntax: partner.syntax || "UNOC",
      syntaxVersion: "3",
      sender: { id: partner.senderId, qualifier: partner.senderQualifier || "14" },
      recipient: { id: partner.receiverId, qualifier: partner.receiverQualifier || "14" },
      date: String(now.getUTCFullYear()).slice(2) + pad(now.getUTCMonth() + 1) + pad(now.getUTCDate()),
      time: pad(now.getUTCHours()) + pad(now.getUTCMinutes()),
      reference: String(options.interchangeRef),
      test: !!partner.test,
    },
    newlines: partner.segmentNewlines !== false,
  }
  const t0 = Date.now()
  try {
    return { text: write(input).edifact, invalidChars: [], mappingErrors: result.errors }
  } catch (err) {
    if (err.code === "bad_char") return { text: "", invalidChars: [err.message] }
    throw err
  } finally {
    ms += Date.now() - t0
    calls++
  }
}

// the repo's own test, with our build()
const orders = require(path.join(repo, "pb_hooks/lib/orders_d96a.js"))
orders.build = build
process.on("exit", () => console.log(`(${calls} conversions through edifact-write.js, ${ms} ms)`))
require(path.join(repo, "tests/golden.cjs"))
