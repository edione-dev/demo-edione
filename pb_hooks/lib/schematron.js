// Official validation rules (Schematron compiled to XSLT), run by the Rust program schematron.pb.wasm (source:
// wasm/schematron, engine xmloom; converter.md sections 23, 24, 27) in a Worker (schematron-worker.mjs).
// Used by /app/mappings/api/validate and by a flow's .validate("<set>") step (lib/flows.js).
//   "xrechnung"     EN 16931 (CEN) + XRechnung 3.0.2 (KoSIT), for a UBL invoice
//   "en16931"       EN 16931 (CEN) only
//   "peppol-order"  Peppol BIS Order, transaction T01 (OpenPeppol, release 2024.11)
// The rule files are in pb_hooks/data/schematron/ (deployed; not in git until their licences are noted).
// The CEN rules are run in three parts, one Schematron pattern each: the whole file needs 37 MB, the largest part 22,
// and the app has 64 MB for everything (pb_hooks/data/schematron/README.md). Together the parts give the same
// findings (tests/schematron-wasm.cjs).
// SETS has no P1 globals, so node (tests/flows.cjs) can read the names.
const CEN = ["en16931-ubl-model.xsl", "en16931-ubl-syntax.xsl", "en16931-ubl-codes.xsl"]
const SETS = {
  xrechnung: [...CEN, "xrechnung-3.0.2-ubl.xsl"],
  en16931: CEN,
  "peppol-order": ["peppol-t01-2024.11.xsl"],
}

const TIMEOUT_MS = 60000

// One check at a time: two at once could need more than the app's memory. `last` is the check before this one.
let last = Promise.resolve()

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const problem = (code, message, rules) => Object.assign(new Error(message), { code, rules })

function inWorker(input) {
  return new Promise((resolve, reject) => {
    const worker = new Worker("lib/schematron-worker.mjs") // a path from pb_hooks
    const done = (fn, value) => {
      clearTimeout(timer)
      worker.terminate()
      fn(value)
    }
    const timer = setTimeout(() => done(reject, problem("validation_failed", "the rules took too long")), TIMEOUT_MS)
    worker.onmessage = (e) => {
      const { error, results } = e.data
      if (error) done(reject, problem(error.code, error.message, error.rules))
      else done(resolve, results)
    }
    worker.onerror = (e) => done(reject, problem("validation_failed", String((e.error && e.error.message) || e.message || "the worker failed")))
    worker.postMessage(input)
  })
}

// Run the rule set `set` on the XML text → a promise of { valid, errors, warnings, runs: [{ rules, fired, ms }], ms }.
// A finding: { id, flag, location, text, test }. errors = flag fatal/error (or none): the document is invalid.
// Rejects with an Error: code, message, `rules` (the file). bad_xml: the document; any other code: our side
// (validation_failed, bad_rules, rules_failed, …). It never answers "valid" when a file didn't run.
async function validate(xml, set) {
  const files = SETS[set]
  if (!files) throw new Error("rules: " + Object.keys(SETS).join(", ") + ".")
  const started = Date.now()
  // wait for the check before; not for ever, in case its request was given up and it never ends
  const before = last
  const mine = Promise.race([before, sleep(TIMEOUT_MS)]).then(() => inWorker({ dir: __hooks + "/data/schematron", files, xml }))
  last = mine.catch(() => {})
  const results = await mine
  if (results.length !== files.length) throw problem("validation_failed", "not every rule file ran")
  const errors = results.flatMap((r) => r.errors)
  return {
    valid: errors.length === 0,
    errors,
    warnings: results.flatMap((r) => r.warnings),
    runs: results.map(({ rules, fired, ms }) => ({ rules, fired, ms })),
    ms: Date.now() - started,
  }
}

module.exports = { SETS, validate }
