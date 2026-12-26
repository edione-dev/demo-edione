// The XRechnung demo, checked with the official KoSIT validator (converter.md section 19/20).
//   node tests/xrechnung.cjs        (from the project folder)
// Needs, in .downloads/kosit/ (git-ignored; see converter.md for where they come from):
//   validator-1.6.3-standalone.jar and config/ (the XRechnung configuration, which also has the UBL 2.1 XSDs)
// Without them it says so and stops (exit 0): the other tests don't need Java.
//
// Steps: the sample invoice.json → the sample mapping (invoice-xrechnung-mapping.json) on UBL Invoice with our
// XRechnung-style profile → .downloads/out/invoice-xrechnung.xml → the KoSIT validator → its report.
// The UBL files are the 2.1 ones from the KoSIT configuration (XRechnung is UBL 2.1); the app's catalog has 2.4.
// The elements the mapping writes have the same order in both, so the document is the same.
const fs = require("fs")
const path = require("path")
const { execFileSync } = require("child_process")

const root = path.join(__dirname, "..")
const kosit = path.join(root, ".downloads", "kosit")
const jar = path.join(kosit, "validator-1.6.3-standalone.jar")
const config = path.join(kosit, "config")
if (!fs.existsSync(jar) || !fs.existsSync(path.join(config, "scenarios.xml"))) {
  console.log("skipped: the KoSIT validator isn't in .downloads/kosit/")
  process.exit(0)
}

const lib = path.join(root, "pb_pages/app/mappings/_private")
const Xsd = require(path.join(lib, "xsd.js"))
const C = require(path.join(lib, "convert.js"))
const samples = path.join(lib, "samples")

// the UBL 2.1 files, as the upload would read them (paths relative to xsd/)
const ubl = path.join(config, "resources/ubl/2.1/xsd")
const files = {}
for (const d of ["common", "maindoc"]) for (const f of fs.readdirSync(path.join(ubl, d))) if (f.endsWith(".xsd")) files[d + "/" + f] = fs.readFileSync(path.join(ubl, d, f), "utf8")
// UBL 2.1's xmldsig schema has a DOCTYPE, which our XML reader refuses (on purpose); an invoice doesn't use it
for (const f of Object.keys(files)) if (/<!DOCTYPE/.test(files[f])) delete files[f]
const profile = JSON.parse(fs.readFileSync(path.join(root, "pb_hooks/data/profiles/ubl-invoice-xrechnung.json"), "utf8"))
const destXsd = Xsd.bundle(files, "maindoc/UBL-Invoice-2.1.xsd", profile)
const warnings = Xsd.parse(destXsd)
warnings.tree("Invoice")
if (warnings.warnings.filter((w) => !/xmldsig/.test(w)).length) console.log("profile on UBL 2.1:", warnings.warnings.join(" "))

const m = JSON.parse(fs.readFileSync(path.join(samples, "invoice-xrechnung-mapping.json"), "utf8"))
const r = C.toDocument({ text: fs.readFileSync(path.join(samples, "invoice.json"), "utf8"), mapping: { ...m, destXsd } })
if (!r.ok) {
  console.log("FAIL the mapping:", JSON.stringify(r.errors))
  process.exit(1)
}
const out = path.join(root, ".downloads", "out")
fs.mkdirSync(out, { recursive: true })
const xml = path.join(out, "invoice-xrechnung.xml")
fs.writeFileSync(xml, r.output)
console.log("written:", path.relative(root, xml), r.output.length, "chars, sha256", require("crypto").createHash("sha256").update(r.output).digest("hex").slice(0, 16))

// the validator: exit 0 = accepted; the report (HTML and XML) goes next to the document
let status = 0
try {
  execFileSync("java", ["-jar", jar, "-s", path.join(config, "scenarios.xml"), "-r", config, "-o", out, "-h", xml], { stdio: ["ignore", "pipe", "pipe"] })
} catch (err) {
  status = err.status || 1
  process.stdout.write(String(err.stdout || ""))
}
const report = path.join(out, "invoice-xrechnung-report.xml")
if (fs.existsSync(report)) {
  const rep = fs.readFileSync(report, "utf8")
  const msgs = [...rep.matchAll(/<rep:message[^>]*level="(\w+)"[^>]*code="([^"]*)"[^>]*>([\s\S]*?)<\/rep:message>/g)].map((x) => `${x[1]} ${x[2]}: ${x[3].replace(/\s+/g, " ").trim()}`)
  const verdict = (rep.match(/<rep:assessment>\s*<rep:(accept|reject)/) || [])[1] || "?"
  console.log("KoSIT:", verdict, "|", msgs.length, "message(s)")
  for (const x of msgs) console.log("  " + x)
}
process.exit(status)
