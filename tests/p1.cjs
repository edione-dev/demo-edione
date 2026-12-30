// Does the app run on a PocketOne (P1) release? Everything in a temporary folder: a fresh copy of the files git knows,
// a new database, the real program from GitHub.
//   node tests/p1.cjs                 the tested version (P1_VERSION)
//   node tests/p1.cjs latest          the newest release: run it before you raise P1_VERSION
//   node tests/p1.cjs 0.0.1-alpha.19  this one
// Checked: it starts and runs all migrations, the pages open (superuser and guest), every flow's own tests, a guest's
// test message. What this release or copy can't do (validation without Worker, EDIFACT without the directory) is
// skipped and named. Exit code 1 when something fails. PocketHost may run a newer P1 than any release: not covered.
"use strict"
const fs = require("fs")
const os = require("os")
const net = require("net")
const path = require("path")
const crypto = require("crypto")
const { spawn, spawnSync } = require("child_process")
const p1 = require("../tools/p1.cjs")

const ROOT = path.join(__dirname, "..")
let failed = 0, passed = 0, skipped = 0
const ok = (name, good, got) => { good ? passed++ : failed++; console.log((good ? "✓ " : "✗ ") + name + (good || !got ? "" : "\n    " + String(got).slice(0, 400))) }
const skip = (name, why) => { skipped++; console.log("~ " + name + " (skipped: " + why + ")") }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)) }) })

async function main() {
  const arg = process.argv[2] || p1.tested()
  const version = arg === "latest" ? await p1.latest() : arg
  console.log(`PocketOne ${version}${version === p1.tested() ? "" : " (tested so far: " + p1.tested() + ")"}`)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "edione-p1-"))
  const program = await p1.download(version, path.join(os.tmpdir(), "edione-p1-releases"))
  let server = null, log = ""
  try {
    // 1. a fresh copy (the EDIFACT directory and the validation rules come along when they're there)
    const app = path.join(tmp, "app")
    const files = spawnSync("git", ["ls-files", "-co", "--exclude-standard", "-z", "pb_hooks", "pb_pages", "pb_migrations"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1e8 })
    if (files.status !== 0) throw new Error("git ls-files: " + files.stderr)
    const list = new Set(files.stdout.split("\0").filter(Boolean))
    const d96a = "pb_hooks/data/edifact/D96A.json"
    const rules = "pb_hooks/data/schematron/"
    const extra = [d96a, ...fs.readdirSync(path.join(ROOT, rules)).filter((f) => f.endsWith(".xsl")).map((f) => rules + f)]
    for (const f of extra) if (fs.existsSync(path.join(ROOT, f))) list.add(f)
    for (const f of list) if (fs.existsSync(path.join(ROOT, f))) {
      fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true })
      fs.copyFileSync(path.join(ROOT, f), path.join(app, f))
    }
    fs.writeFileSync(path.join(app, "pb_hooks", "zz_p1test.pb.js"),
      'routerAdd("GET", "/p1test", (e) => { let wasi = false; try { wasi = !!require("node:wasi").WASI } catch (_) {} return e.json(200, { wasi, worker: typeof Worker !== "undefined" }) })\n')

    // 2. start
    const port = await freePort()
    const base = "http://127.0.0.1:" + port
    const env = Object.assign({}, process.env, { DATA_KEY: crypto.randomBytes(16).toString("hex"), AS2_MASTER_KEY: crypto.randomBytes(32).toString("base64"), DEMO_GUEST: "1", UPDATE_CHECK: "0" })
    const data = path.join(app, "pb_data")
    const login = { identity: "test@example.com", password: crypto.randomBytes(12).toString("hex") }
    const su = spawnSync(program, ["superuser", "upsert", login.identity, login.password, "--dir", data], { cwd: app, env, encoding: "utf8", timeout: 60e3 })
    ok("a new database", su.status === 0, (su.stdout || "") + (su.stderr || ""))
    if (su.status !== 0) return
    server = spawn(program, ["serve", "--dir", data, "--http", "127.0.0.1:" + port], { cwd: app, env })
    for (const s of [server.stdout, server.stderr]) s.on("data", (d) => { log += d })
    const call = async (url, o) => {
      const r = await fetch(base + url, Object.assign({ redirect: "manual", signal: AbortSignal.timeout(60e3) }, o))
      return { status: r.status, text: await r.text() }
    }
    let up = false
    for (let i = 0; i < 60 && !up && server.exitCode === null; i++) { up = await call("/api/health").then((r) => r.status === 200, () => false); if (!up) await sleep(500) }
    ok("the app starts, with all migrations", up, log.slice(-1500))
    if (!up) return
    const can = await call("/p1test").then((r) => JSON.parse(r.text), () => ({}))
    ok("no hook file fails to load", !/failed to (execute|load)|SyntaxError|ReferenceError/i.test(log), log.slice(-1500))

    // 3. the pages
    const auth = await call("/api/collections/_superusers/auth-with-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(login) })
    ok("a superuser signs in", auth.status === 200, auth.text)
    if (auth.status !== 200) return
    const admin = { headers: { Cookie: "app_auth=" + JSON.parse(auth.text).token } }
    const key = crypto.randomBytes(16).toString("hex")
    const guest = { headers: { Cookie: "app_guest=" + key } }
    const pages = ["home", "messages", "partners", "mappings", "mappings/structures", "as2"]
    const open = async (who, o, p) => { const r = await call("/app/" + p + "/", o); ok(`page ${p} (${who})`, r.status === 200 && r.text.includes("</html>"), r.status + " " + r.text) }
    await Promise.all([...pages, "roles"].map((p) => open("superuser", admin, p)))
    await Promise.all(pages.map((p) => open("guest", guest, p)))

    const { version } = JSON.parse(fs.readFileSync(path.join(app, "pb_hooks/data/version.json"), "utf8"))
    const [home, seen, api, closed] = await Promise.all([call("/app/home/", admin), call("/app/home/", guest), call("/app/api/version", admin), call("/app/api/version", guest)])
    ok("a superuser sees the version, a guest doesn't", home.text.includes("Version " + version) && !seen.text.includes("Version " + version) && api.status === 200 && JSON.parse(api.text).version === version && closed.status === 403, api.status + " " + api.text + " / " + closed.status)

    // 4. every flow's own tests, in the app
    const flows = []
    const walk = (dir, prefix) => { for (const d of fs.readdirSync(dir, { withFileTypes: true })) d.isDirectory() ? walk(path.join(dir, d.name), prefix + d.name + "/") : d.name.endsWith(".flow.js") && flows.push(prefix + d.name.slice(0, -8)) }
    walk(path.join(app, "pb_hooks", "flows"), "")
    const mappings = JSON.parse((await call("/api/collections/mappings/records?perPage=200&fields=id,name", { headers: { Authorization: JSON.parse(auth.text).token } })).text).items
    const edifact = fs.existsSync(path.join(app, d96a))
    for (const id of flows) {
      const { def } = require(path.join(app, "pb_hooks", "flows", id + ".flow.js"))
      const m = def.map && def.map.mapping
      if (m) ok(`flow ${id}: its mapping is in a new database`, mappings.some((x) => x.name === m.name), m.name)
      if (typeof def.validate === "string" && !(can.wasi && can.worker)) { skip("flow " + id, "this P1 has no node:wasi and Worker, the validation needs them"); continue }
      if (typeof def.validate === "string" && !fs.existsSync(path.join(app, rules, "xrechnung-3.0.2-ubl.xsl"))) { skip("flow " + id, "no validation rules: node tools/rules.cjs"); continue }
      if (m && /^Sample: /.test(m.name) && !edifact) { skip("flow " + id, "no EDIFACT directory: node tools/unece.cjs D96A"); continue }
      const r = await call("/app/partners/api/tests?flow=" + encodeURIComponent(id), admin)
      if (r.status !== 200) { ok("flow " + id, false, r.status + " " + r.text); continue }
      for (const t of JSON.parse(r.text).tests) t.skipped ? skip(`flow ${id}: ${t.name}`, t.got) : ok(`flow ${id}: ${t.name}`, t.ok, `expected ${t.want}\n    got      ${t.got}`)
    }

    // the invoice's mapping alone, also where this P1 can't validate its result
    const invoice = mappings.find((x) => x.name === "Invoice JSON to XRechnung (UBL)")
    const text = fs.readFileSync(path.join(app, "pb_pages/app/mappings/_private/samples/invoice.json"), "utf8")
    const made = await call("/api/convert", { method: "POST", headers: { Authorization: JSON.parse(auth.text).token, "Content-Type": "application/json" }, body: JSON.stringify({ mapping: invoice && invoice.id, version: 2, text }) })
    ok("the example invoice → XRechnung (not validated)", made.status === 200 && /<cbc:ID>RE-2026-0815</.test(JSON.parse(made.text).output), made.status + " " + made.text)

    // 5. a guest's test message: answered, stored, and only this guest sees it
    const sent = await call("/api/flows/aza/echo", { method: "POST", headers: { "X-Demo-Key": key, "Content-Type": "application/json" }, body: '{"test":1}' })
    ok("a guest sends a test message", sent.status === 200 && sent.text === '{"test":1}', sent.status + " " + sent.text)
    const total = async (k) => JSON.parse((await call("/app/messages/api/messages", { headers: { Cookie: "app_guest=" + k } })).text).total
    const [mine, other] = [await total(key), await total(crypto.randomBytes(16).toString("hex"))]
    ok("the guest sees it, another guest doesn't", mine === 1 && other === 0, `${mine} and ${other}`)
  } finally {
    if (server && server.exitCode === null) { const gone = new Promise((r) => server.once("exit", r)); server.kill(); await Promise.race([gone, sleep(5000)]) }
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
main().catch((err) => { failed++; console.error("Error: " + err.message) }).then(() => {
  console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`)
  process.exit(failed ? 1 : 0)
})
