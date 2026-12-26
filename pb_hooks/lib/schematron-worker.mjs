// The Worker of lib/schematron.js: runs one document through the rule files of a set, one after the other, with the
// Rust program schematron.pb.wasm (source: wasm/schematron). A Worker, because a file takes up to about a second and
// on the app's own thread every other request would wait. No $app here: only Node's modules and WebAssembly.
//   in:  { dir, files: [name], xml }
//   out: { results: [{ rules, errors, warnings, fired, ms }] }  or  { error: { code, message, rules } }
import { readFileSync } from "node:fs"
import { runJSON } from "../schematron.pb.wasm"

self.onmessage = (e) => {
  const { dir, files, xml } = e.data
  const results = []
  for (const rules of files) {
    const started = Date.now()
    try {
      const r = runJSON({ rules: readFileSync(dir + "/" + rules, "utf8"), xml }, "validate")
      results.push({ rules, errors: r.errors, warnings: r.warnings, fired: r.fired, ms: Date.now() - started })
    } catch (err) {
      // the program's own { code, message } is on its stderr; without it, it didn't run (memory, time, a crash)
      let own = null
      try { own = JSON.parse(String(err.stderr)) } catch (_) {}
      const error = own && own.code ? own : { code: "validation_failed", message: String((err && err.message) || err).slice(0, 300) }
      return postMessage({ error: { code: error.code, message: error.message, rules } })
    }
  }
  postMessage({ results })
}
