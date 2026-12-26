// The schematron WASM module (wasm/schematron → pb_hooks/schematron.pb.wasm), run as P1 runs it: WASI, the function
// as argument, JSON on stdin. converter.md section 23.
//   node tests/schematron-wasm.cjs        (from the project folder)
// 1. the manifest's example (no files needed);
// 2. with the rules in .downloads/ (git-ignored): our documents, compared with Saxon (the KoSIT jar).
const fs = require("fs")
const path = require("path")
const { WASI } = require("node:wasi")
const { execFileSync } = require("child_process")

const root = path.join(__dirname, "..")
const wasmFile = path.join(root, "pb_hooks/schematron.pb.wasm")
const tmp = path.join(root, ".downloads/out")
fs.mkdirSync(tmp, { recursive: true })
let failed = 0, passed = 0
const check = (name, ok, detail) => (ok ? passed++ : (failed++, console.log("FAIL " + name + (detail !== undefined ? ": " + JSON.stringify(detail).slice(0, 800) : ""))))

const mod = new WebAssembly.Module(fs.readFileSync(wasmFile))
function call(fn, input) {
  const inFile = path.join(tmp, "wasm-in.json"), outFile = path.join(tmp, "wasm-out.json"), errFile = path.join(tmp, "wasm-err.json")
  fs.writeFileSync(inFile, JSON.stringify(input))
  const fds = [fs.openSync(inFile, "r"), fs.openSync(outFile, "w"), fs.openSync(errFile, "w")]
  const wasi = new WASI({ version: "preview1", args: ["schematron", fn], stdin: fds[0], stdout: fds[1], stderr: fds[2], returnOnExit: true })
  const t0 = Date.now()
  const code = wasi.start(new WebAssembly.Instance(mod, wasi.getImportObject()))
  const ms = Date.now() - t0
  fds.forEach((f) => fs.closeSync(f))
  return code === 0 ? { ok: true, out: JSON.parse(fs.readFileSync(outFile, "utf8")), ms } : { ok: false, err: fs.readFileSync(errFile, "utf8"), ms }
}

// JSON with the keys sorted (serde_json writes them sorted; the manifest in reading order)
const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x))

// 1. the example of the manifest
const manifest = JSON.parse(fs.readFileSync(path.join(root, "wasm/schematron/manifest.json"), "utf8"))
for (const ex of manifest.examples) {
  const r = call(ex.function, ex.input)
  check("manifest example", r.ok && canon(r.out) === canon(ex.output), r)
}
check("unknown function", !call("nope", {}).ok)
check("bad xml", /bad_xml/.test(call("validate", { rules: manifest.examples[0].input.rules, xml: "<a>" }).err || ""))

// 2. the real rules, compared with Saxon
const jar = path.join(root, ".downloads/kosit/validator-1.6.3-standalone.jar")
const K = path.join(root, ".downloads/kosit/config/resources")
const RULES = {
  xrechnung: path.join(K, "xrechnung/3.0.2/xsl/XRechnung-UBL-validation.xsl"),
  en16931: path.join(K, "ubl/2.1/xsl/EN16931-UBL-validation.xsl"),
  peppolT01: path.join(root, ".downloads/peppol/rules/PEPPOLBIS-T01.xslt"),
}
const DOCS = { invoice: path.join(tmp, "invoice-xrechnung.xml"), order: path.join(tmp, "order-ubl.xml") }
// the CEN rules in three parts (one Schematron pattern each: P1's 32 MB per call; pb_hooks/data/schematron/README)
const S = path.join(root, "pb_hooks/data/schematron")
const PARTS = ["model", "syntax", "codes"].map((p) => path.join(S, `en16931-ubl-${p}.xsl`))
// broken invoices, made here from the good one
if (fs.existsSync(DOCS.invoice)) {
  const good = fs.readFileSync(DOCS.invoice, "utf8")
  DOCS.broken1 = path.join(tmp, "invoice-broken1.xml")
  fs.writeFileSync(DOCS.broken1, good.replace(/<cbc:BuyerReference>[^<]*<\/cbc:BuyerReference>/, "")
    .replace('<cbc:PayableAmount currencyID="EUR">1166.2<', '<cbc:PayableAmount currencyID="EUR">1166.25<')
    .replace('unitCode="HUR"', 'unitCode="XXX"').replace(/<cbc:IssueDate>[^<]*<\/cbc:IssueDate>/, ""))
  DOCS.broken2 = path.join(tmp, "invoice-broken2.xml")
  fs.writeFileSync(DOCS.broken2, good.replace(/<cac:PaymentMeans>[\s\S]*?<\/cac:PaymentMeans>/, "")
    .replace(/<cbc:Percent>19<\/cbc:Percent>/g, "<cbc:Percent>7</cbc:Percent>").replace("<cbc:InvoiceTypeCode>380<", "<cbc:InvoiceTypeCode>999<")
    .replace(/<cbc:DocumentCurrencyCode>EUR</, "<cbc:DocumentCurrencyCode>EURO<"))
}
const CASES = [["xrechnung", "invoice"], ["xrechnung", "broken1"], ["xrechnung", "broken2"], ["en16931", "invoice"], ["en16931", "broken1"], ["en16931", "broken2"], ["peppolT01", "order"]]
if (![jar, ...Object.values(RULES), ...PARTS, ...Object.values(DOCS)].every((f) => fs.existsSync(f))) {
  console.log("(the real rules skipped: run tests/xrechnung.cjs and tests/peppol-order.cjs first, with .downloads/)")
} else {
  const saxonFindings = (rules, doc) => {
    const out = path.join(tmp, "saxon.svrl")
    execFileSync("java", ["-cp", jar, "net.sf.saxon.Transform", "-s:" + doc, "-xsl:" + rules, "-o:" + out], { stdio: "ignore" })
    return [...fs.readFileSync(out, "utf8").matchAll(/<svrl:(?:failed-assert|successful-report)\b([^>]*)>/g)]
      .map((m) => ((m[1].match(/\bid="([^"]*)"/) || [])[1]) + " @ " + ((m[1].match(/\blocation="([^"]*)"/) || [])[1] || "").replace(/&apos;/g, "'")).sort()
  }
  for (const [rs, d] of CASES) {
    // en16931: the three parts, each a call, their findings together; Saxon runs the whole file
    const runs = (rs === "en16931" ? PARTS : [RULES[rs]]).map((f) => call("validate", { rules: fs.readFileSync(f, "utf8"), xml: fs.readFileSync(DOCS[d], "utf8") }))
    const bad = runs.find((x) => !x.ok)
    const r = bad || { ok: true, ms: runs.reduce((a, x) => a + x.ms, 0), out: { valid: runs.every((x) => x.out.valid), errors: runs.flatMap((x) => x.out.errors), warnings: runs.flatMap((x) => x.out.warnings), fired: runs.reduce((a, x) => a + x.out.fired, 0) } }
    const mine = r.ok ? r.out.errors.concat(r.out.warnings).map((f) => f.id + " @ " + f.location).sort() : null
    const saxon = saxonFindings(RULES[rs], DOCS[d])
    check(`${rs} × ${d}: same findings as Saxon`, r.ok && JSON.stringify(mine) === JSON.stringify(saxon), { mine, saxon, err: r.err })
    if (r.ok) console.log(`  ${rs} × ${d}: valid ${r.out.valid}, ${r.out.errors.length} error(s), ${r.out.warnings.length} warning(s), ${r.out.fired} rules fired, ${r.ms} ms`)
  }
}
console.log(failed ? `${failed} FAILED, ${passed} passed` : `all ${passed} passed`)
process.exit(failed ? 1 : 0)
