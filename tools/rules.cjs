#!/usr/bin/env node
// Gets the validation rules for .validate("xrechnung") and "en16931": pb_hooks/data/schematron/*.xsl.
//
//   node tools/rules.cjs                 downloads KoSIT's configuration (0.5 MB) from GitHub
//   node tools/rules.cjs path/to.zip     uses the zip you already have
//
// The rules belong to others, so they aren't in this repository: XRechnung (KoSIT, Apache License 2.0) and EN 16931
// (CEN, EUPL 1.2). One fixed release; the zip and the results are checked (SHA-256), so the rules are the tested ones.
// The Peppol order rules ("peppol-order") are not included: pb_hooks/data/schematron/README.md. Needs only Node 18.
"use strict"
const fs = require("fs")
const path = require("path")
const crypto = require("crypto")
const { unzip } = require("./zip.cjs")

const NAME = "xrechnung-3.0.2-validator-configuration-2026-08-31.zip"
const URL = "https://github.com/itplr-kosit/validator-configuration-xrechnung/releases/download/v2026-08-31/" + NAME
const ZIP = "2530cd107c414511c5d0462ec10f886910395abfca820db82e83d70bf01221a8"
const OUT = path.join(__dirname, "..", "pb_hooks", "data", "schematron")
const FILES = {
  "xrechnung-3.0.2-ubl.xsl": "e32d831668facbbd5136cc0119bf1dd6f92ac20738aa3b3f021586f5a305c738",
  "en16931-ubl-model.xsl": "5bd3ac9504791de30148c2fd7827c1ac3a439d394f837e93aabfd93f40e7f311",
  "en16931-ubl-syntax.xsl": "aa606eaf6e897044b354f4b31417bb9bc32ca64c5ee1a058477686e70b22b26b",
  "en16931-ubl-codes.xsl": "88faa9909cb785eaa9b5e3ceb9c5af75b970513cd151154966c46e3a8e5e35a9",
}
const PATTERNS = { model: "d17e40", syntax: "d17e873", codes: "d17e3320" }
const sha = (data) => crypto.createHash("sha256").update(data).digest("hex")

// One compiled Schematron → one file per pattern, so that each fits in the app's memory (the same as
// wasm/schematron/split-patterns.py): a part keeps its pattern's rule templates and drops the others'.
function split(s, parts) {
  const END = "\n   </xsl:template>"
  const spans = [...s.matchAll(/\n   <xsl:template match="[^"]*"\s+priority="\d+"\s+mode="[^"#]+">/g)].map((m) => {
    const end = s.indexOf(END, m.index) + END.length
    const patterns = new Set([...s.slice(m.index, end).matchAll(/<schxslt:rule pattern="([^"]+)"/g)].map((x) => x[1]))
    if (patterns.size !== 1) throw new Error("the EN 16931 rules have another form than expected")
    return { from: m.index, end, pattern: [...patterns][0] }
  })
  const out = {}
  for (const [name, keep] of Object.entries(parts)) {
    let t = "", at = 0
    for (const x of spans) {
      t += s.slice(at, x.pattern === keep ? x.end : x.from)
      at = x.end
    }
    t += s.slice(at)
    for (const p of Object.values(parts)) if (p !== keep) t = t.replace(new RegExp(`\\n\\s*<schxslt:pattern id="${p}">[\\s\\S]*?</schxslt:pattern>`), "")
    out[name] = t
  }
  return out
}

async function main() {
  const given = process.argv[2]
  if (!given && Object.entries(FILES).every(([f, h]) => fs.existsSync(path.join(OUT, f)) && sha(fs.readFileSync(path.join(OUT, f))) === h)) return console.log("✓ the validation rules are there already")
  let data
  if (given) data = fs.readFileSync(given)
  else {
    console.log("Downloading " + URL)
    const r = await fetch(URL, { signal: AbortSignal.timeout(120e3) })
    if (!r.ok) throw new Error("HTTP " + r.status)
    data = Buffer.from(await r.arrayBuffer())
  }
  if (sha(data) !== ZIP) throw new Error("this isn't the expected file " + NAME + " (its checksum is different)")
  const files = unzip(data, NAME)
  const parts = split(files.get("EN16931-UBL-validation.xsl").toString("utf8"), PATTERNS)
  const out = { "xrechnung-3.0.2-ubl.xsl": files.get("XRechnung-UBL-validation.xsl") }
  for (const name of Object.keys(PATTERNS)) out[`en16931-ubl-${name}.xsl`] = Buffer.from(parts[name], "utf8")
  for (const [f, h] of Object.entries(FILES)) if (sha(out[f]) !== h) throw new Error(f + ": not the expected content, nothing written")
  fs.mkdirSync(OUT, { recursive: true })
  for (const f of Object.keys(FILES)) fs.writeFileSync(path.join(OUT, f), out[f])
  console.log("✓ 4 rule files in pb_hooks/data/schematron/: XRechnung 3.0.2 (KoSIT, Apache License 2.0), EN 16931 (CEN, EUPL 1.2)")
}
main().catch((err) => { console.error("Error: " + err.message); process.exit(1) })
