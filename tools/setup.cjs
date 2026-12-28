#!/usr/bin/env node
// Prepares your own copy of the app (INSTALL.md). Needs only Node 18 or later.
//
//   node tools/setup.cjs local         on this computer: gets the tested PocketOne (P1_VERSION) into .p1/, makes the secrets
//   node tools/setup.cjs start         starts it: http://127.0.0.1:8090 (--port 8091 for another port)
//   node tools/setup.cjs pockethost    for your own PocketHost instance: makes the secrets and says what to do
//   node tools/setup.cjs copy DATA_KEY          copies a secret to the clipboard, for the PocketHost dashboard
//   node tools/setup.cjs copy AS2_MASTER_KEY
//
// It never shows the secrets: they are in the file secrets.env (git ignores it, a deploy doesn't send it). It creates no
// account and asks for no password: you do that in the browser.
"use strict"
const fs = require("fs")
const path = require("path")
const crypto = require("crypto")
const { spawn, spawnSync } = require("child_process")
const p1 = require("./p1.cjs")

const ROOT = path.join(__dirname, "..")
const FILE = path.join(ROOT, "secrets.env")
const DATA = path.join(ROOT, "pb_data")
const NAMES = ["DATA_KEY", "AS2_MASTER_KEY"]

// secrets.env → { NAME: value }
function readSecrets() {
  const out = {}
  if (fs.existsSync(FILE)) for (const l of fs.readFileSync(FILE, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(l)
    if (m) out[m[1]] = m[2]
  }
  return out
}

// Makes secrets.env once. Never a new key for a database that exists: its messages couldn't be read any more.
function makeSecrets(local) {
  const have = readSecrets()
  if (NAMES.every((n) => have[n])) return console.log("✓ secrets.env is there already (kept)")
  if (fs.existsSync(FILE)) throw new Error("secrets.env is there, but not complete: it needs " + NAMES.join(" and ") + ".")
  if (local && NAMES.every((n) => process.env[n])) return console.log("✓ the secrets come from your environment")
  if (local && fs.existsSync(path.join(DATA, "data.db"))) {
    throw new Error("There is a database (pb_data) but no secrets.env. New secrets would make its stored messages unreadable.\n" +
      "Put the old secrets.env back. Only if the database is new and empty: move pb_data away and run this again.")
  }
  const text = "# The app's secrets. Keep a copy in a safe place (a password manager): without them, stored messages and AS2 keys\n" +
    "# can't be read any more. Never share or commit this file.\n" +
    "DATA_KEY=" + crypto.randomBytes(16).toString("hex") + "\nAS2_MASTER_KEY=" + crypto.randomBytes(32).toString("base64") + "\n"
  fs.writeFileSync(FILE, text, { mode: 0o600, flag: "wx" })
  console.log("✓ secrets.env made: two new secrets. Keep a copy in a safe place.")
}

// what the example flows need and this repository can't have
function data() {
  if (fs.existsSync(path.join(ROOT, "pb_hooks", "data", "edifact", "D96A.json"))) console.log("✓ EDIFACT directory D.96A")
  else console.log("– no EDIFACT directory yet: the EDIFACT flows need it. Get it: node tools/unece.cjs D96A")
  if (fs.existsSync(path.join(ROOT, "pb_hooks", "data", "schematron", "xrechnung-3.0.2-ubl.xsl"))) console.log("✓ validation rules (XRechnung, EN 16931)")
  else console.log("– no validation rules yet: the invoice flow needs them. Get them: node tools/rules.cjs")
}

// a secret → the clipboard, never on the screen
function copy(name) {
  if (!NAMES.includes(name)) throw new Error("Which one? node tools/setup.cjs copy " + NAMES.join(" | "))
  const value = readSecrets()[name]
  if (!value) throw new Error("No " + name + " in secrets.env. First: node tools/setup.cjs pockethost")
  const tools = process.platform === "darwin" ? [["pbcopy"]] : process.platform === "win32" ? [["clip"]] : [["wl-copy"], ["xclip", "-selection", "clipboard"], ["xsel", "-b", "-i"]]
  for (const [cmd, ...args] of tools) {
    if (spawnSync(cmd, args, { input: value, stdio: ["pipe", "ignore", "ignore"], timeout: 10e3 }).status === 0) return console.log("✓ " + name + " is in the clipboard. Paste it into the PocketHost dashboard, then copy something else.")
  }
  throw new Error("No clipboard program found. Open secrets.env in an editor and copy the value yourself.")
}

async function local() {
  const version = p1.tested()
  console.log("PocketOne " + version + " (the version this app was tested with) …")
  await p1.download(version, path.join(ROOT, ".p1"))
  console.log("✓ PocketOne " + version + " in .p1/")
  makeSecrets(true)
  data()
  console.log("\nNext: node tools/setup.cjs start\nThe first time it shows a link: open it and create your account (a superuser). Then open http://127.0.0.1:8090/app/")
}

async function start(args) {
  const i = args.indexOf("--port")
  const port = i >= 0 ? args[i + 1] : "8090"
  if (!/^\d{2,5}$/.test(port || "")) throw new Error("--port needs a number")
  const env = Object.assign({}, readSecrets(), process.env)
  if (!NAMES.every((n) => env[n])) throw new Error("No secrets yet. First: node tools/setup.cjs local")
  const program = await p1.download(p1.tested(), path.join(ROOT, ".p1"))
  const child = spawn(program, ["serve", "--dir", DATA, "--http", "127.0.0.1:" + port], { cwd: ROOT, env, stdio: "inherit" })
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s))
  child.on("error", (err) => { console.error("Error: " + err.message); process.exit(1) })
  child.on("exit", (code) => process.exit(code || 0))
}

function pockethost() {
  makeSecrets(false)
  data()
  console.log(`
Next (INSTALL.md, "On PocketHost"):
1. In the PocketHost dashboard, open your instance → Secrets. Add DATA_KEY and AS2_MASTER_KEY. This copies a value
   without showing it: node tools/setup.cjs copy DATA_KEY (then: copy AS2_MASTER_KEY).
   Then power the instance off and on.
2. Get what is still missing above (–).
3. pockethost link https://<your instance>.pockethost.io      (pockethost 5.0.0-alpha.15 or later)
4. Look first, this changes nothing: is it the right address, and is the instance empty? A deploy can delete files there.
     pockethost link
     pockethost pull --dry-run
5. pockethost deploy --restart, then always: pockethost restart --remote
6. Open https://<your instance>.pockethost.io/app/`)
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (Number(process.versions.node.split(".")[0]) < 18) throw new Error("Node 18 or later is needed, this is " + process.version)
  if (command === "local") return local()
  if (command === "start") return start(args)
  if (command === "pockethost") return pockethost()
  if (command === "copy") return copy(args[0])
  console.error("Usage: node tools/setup.cjs local | start [--port 8090] | pockethost | copy <secret>")
  process.exit(2)
}
main().catch((err) => { console.error("Error: " + err.message); process.exit(1) })
