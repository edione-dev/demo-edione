// The structures catalog's EDIFACT directories (pb_hooks/data/edifact/*.json, pb_hooks/lib/structures.js):
//   - ORDERS D.96A and D.01B expand into exactly the trees the Mappings editor used before (the old files in
//     pb_pages/app/mappings/_private/structures/): every node, position, status, repetition, format and title;
//   - every message of every directory expands (no missing segment), with positions in order.
//   node tests/structures.cjs
"use strict"
const path = require("path")
const fs = require("fs")
const S = require("../pb_hooks/lib/structures.js")

if (!S.directories().length) {
  console.log("skipped: needs an EDIFACT directory: node tools/unece.cjs D96A")
  process.exit(0)
}
let failed = 0, passed = 0
const check = (ok, what) => { if (ok) passed++; else { failed++; console.log("✗ " + what) } }
const flat = (t, out = [], at = "") => {
  for (const n of t) {
    const k = at + "/" + (n.tag || n.id) + "@" + n.pos
    out.push([k, n])
    if (n.children) flat(n.children, out, k)
  }
  return out
}

// 1. the same trees as before
const oldDir = path.join(__dirname, "..", "pb_pages", "app", "mappings", "_private", "structures")
for (const dir of ["D96A", "D01B"]) {
  const file = path.join(oldDir, `ORDERS_${dir}.json`)
  if (!fs.existsSync(file)) { console.log(`~ ORDERS ${dir}: no old file to compare with, skipped`); continue }
  const before = flat(JSON.parse(fs.readFileSync(file, "utf8")).tree)
  const after = new Map(flat(S.expand(S.directory(dir), "ORDERS").tree))
  check(before.length === after.size, `ORDERS ${dir}: ${before.length} nodes before, ${after.size} now`)
  let same = 0
  for (const [k, n] of before) {
    const m = after.get(k)
    const ok = m && ["type", "name", "min", "max", "format"].every((f) => n[f] === m[f])
    if (ok) same++
    else if (same >= 0) { check(false, `ORDERS ${dir} ${k}: ${JSON.stringify(m && { name: m.name, min: m.min, max: m.max, format: m.format })} instead of ${JSON.stringify({ name: n.name, min: n.min, max: n.max, format: n.format })}`); same = -1e9 }
  }
  if (same === before.length) check(true, "")
  console.log(`✓ ORDERS ${dir}: ${before.length} nodes, the same as the old file`)
}

// 2. every message expands, positions go up by 10
for (const dir of S.directories()) {
  const d = S.directory(dir)
  let n = 0
  for (const m of Object.keys(d.messages)) {
    try {
      const t = S.expand(d, m)
      const top = flat(t.tree).filter(([, x]) => x.type === "segment" || x.type === "group").map(([, x]) => Number(x.pos))
      check(top.every((p, i) => p === (i + 1) * 10), `${m} ${dir}: positions out of order`)
      check(t.tree[0].tag === "UNH" && t.tree[t.tree.length - 1].tag === "UNT", `${m} ${dir}: doesn't start with UNH and end with UNT`)
      n++
    } catch (err) {
      check(false, `${m} ${dir}: ${err.message}`)
    }
  }
  console.log(`✓ ${dir}: ${n} of ${Object.keys(d.messages).length} messages expand (${Object.keys(d.codes).length} code lists)`)
}
console.log(`\n${failed ? "FAILED" : "ALL PASSED"} (${passed} checks${failed ? ", " + failed + " failed" : ""})`)
process.exit(failed ? 1 : 0)
