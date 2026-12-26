// The UBL Order demo, checked with the Peppol BIS Order rules (Schematron, transaction T01; converter.md section 21).
//   node tests/peppol-order.cjs        (from the project folder)
// Needs, in .downloads/ (git-ignored; see converter.md for where they come from):
//   kosit/validator-1.6.3-standalone.jar (has Saxon, which runs the rules) and kosit/config/ (the UBL 2.1 XSDs),
//   peppol/rules/PEPPOLBIS-T01.xslt (OpenPeppol's rules, compiled, from phive-rules-peppol)
// Without them it says so and stops (exit 0).
//
// Steps: the sample order.json → the sample mapping (order-ubl-mapping.json) on UBL Order with our basic profile →
// .downloads/out/order-ubl.xml → Saxon with the Peppol rules → SVRL (the Schematron report) → its failed asserts.
const fs = require("fs")
const path = require("path")
const { execFileSync } = require("child_process")

const root = path.join(__dirname, "..")
const dl = path.join(root, ".downloads")
const jar = path.join(dl, "kosit", "validator-1.6.3-standalone.jar")
const ubl = path.join(dl, "kosit", "config", "resources/ubl/2.1/xsd")
const rules = path.join(dl, "peppol", "rules", "PEPPOLBIS-T01.xslt")
if (![jar, ubl, rules].every((f) => fs.existsSync(f))) {
  console.log("skipped: the validator, the UBL 2.1 XSDs or the Peppol rules aren't in .downloads/")
  process.exit(0)
}

const lib = path.join(root, "pb_pages/app/mappings/_private")
const Xsd = require(path.join(lib, "xsd.js"))
const C = require(path.join(lib, "convert.js"))
const samples = path.join(lib, "samples")

const files = {}
for (const d of ["common", "maindoc"]) for (const f of fs.readdirSync(path.join(ubl, d))) if (f.endsWith(".xsd")) files[d + "/" + f] = fs.readFileSync(path.join(ubl, d, f), "utf8")
for (const f of Object.keys(files)) if (/<!DOCTYPE/.test(files[f])) delete files[f] // xmldsig: see tests/xrechnung.cjs
const profile = JSON.parse(fs.readFileSync(path.join(root, "pb_hooks/data/profiles/ubl-order-basic.json"), "utf8"))
const destXsd = Xsd.bundle(files, "maindoc/UBL-Order-2.1.xsd", profile)

const m = JSON.parse(fs.readFileSync(path.join(samples, "order-ubl-mapping.json"), "utf8"))
const r = C.toDocument({ text: fs.readFileSync(path.join(samples, "order.json"), "utf8"), mapping: { ...m, destXsd } })
if (!r.ok) {
  console.log("FAIL the mapping:", JSON.stringify(r.errors))
  process.exit(1)
}
const out = path.join(dl, "out")
fs.mkdirSync(out, { recursive: true })
const xml = path.join(out, "order-ubl.xml")
const svrl = path.join(out, "order-ubl.svrl.xml")
fs.writeFileSync(xml, r.output)
console.log("written:", path.relative(root, xml), r.output.length, "chars, sha256", require("crypto").createHash("sha256").update(r.output).digest("hex").slice(0, 16))

execFileSync("java", ["-cp", jar, "net.sf.saxon.Transform", "-s:" + xml, "-xsl:" + rules, "-o:" + svrl], { stdio: ["ignore", "pipe", "pipe"] })
const rep = fs.readFileSync(svrl, "utf8")
const failed = [...rep.matchAll(/<svrl:failed-assert\b([^>]*)>([\s\S]*?)<\/svrl:failed-assert>/g)].map((x) => {
  const at = (n) => ((x[1].match(new RegExp(n + '="([^"]*)"')) || [])[1] || "")
  const text = (x[2].match(/<svrl:text>([\s\S]*?)<\/svrl:text>/) || [])[1] || ""
  return { flag: at("flag") || "fatal", id: at("id"), location: at("location").replace(/\*:|\[namespace-uri\(\)='[^']*'\]/g, ""), text: text.replace(/\s+/g, " ").trim() }
})
const fatal = failed.filter((f) => f.flag !== "warning")
console.log(`Peppol BIS Order (T01): ${fatal.length ? "REJECTED" : "accepted"} | ${fatal.length} error(s), ${failed.length - fatal.length} warning(s)`)
for (const f of failed) console.log(`  ${f.flag} ${f.id}: ${f.text}\n      at ${f.location}`)
process.exit(fatal.length ? 1 : 0)
