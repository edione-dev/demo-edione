#!/usr/bin/env node
// Gets one EDIFACT directory of UN/CEFACT (UNTDID) for the structures catalog: pb_hooks/data/edifact/<DIR>.json.
//
//   node tools/unece.cjs D96A                opens the download in your browser, waits for the zip in ~/Downloads
//   node tools/unece.cjs D96A path/to/d96a.zip       uses a zip you already have
//   … --out <file.json>                      writes somewhere else
//
// Why the browser: unece.org refuses downloads by programs. Why the data isn't in this repository: it belongs to the
// United Nations and has its own terms (https://unece.org/terms-and-conditions-use; newer zips also hold a
// LICENAGR.TXT). Read them; the result is for your own use, don't publish it.
//
// Reads the batch directory: TRMD/TRSD/TRCD/TRED (D.96A) or EDMD/EDSD/EDCD/EDED (newer), UNCL and UNSL. Tested with
// D.96A, D.01B, D.23A and D.24A. Needs only Node.
//
// The JSON (pb_hooks/lib/structures.js expands a message of it into the tree of the Mappings editor):
//   { kind: "edifact", directory: "D96A", version: "D:96A", agency: "UN", source,
//     messages: { ORDERS: [ { s: "UNH", min, max } | { g: "SG1", min, max, c: [...] } ] },
//     segments: { BGM: { name, title, desc, e: [ { id, name, title, desc, min, max?, format } |
//                                                { id, name, title, desc, min, max?, c: [ elements ] } ] } },
//     codes: { "1001": { "1": "Certificate of analysis", … } } }
"use strict"
const fs = require("fs")
const os = require("os")
const path = require("path")
const zlib = require("zlib")

// ---- zip files (stored or deflated, no zip64) ----

// → Map: file name in upper case, without folders → its bytes
function unzip(buf, what) {
  let end = buf.length - 22
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0) throw new Error(`${what} isn't a zip file`)
  const files = new Map()
  let at = buf.readUInt32LE(end + 16)
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error(`${what} is damaged`)
    const method = buf.readUInt16LE(at + 10)
    const size = buf.readUInt32LE(at + 20)
    const nameLength = buf.readUInt16LE(at + 28)
    const name = buf.toString("latin1", at + 46, at + 46 + nameLength)
    const local = buf.readUInt32LE(at + 42)
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const data = buf.subarray(start, start + size)
    if (method === 0) files.set(path.posix.basename(name).toUpperCase(), data)
    else if (method === 8) files.set(path.posix.basename(name).toUpperCase(), zlib.inflateRawSync(data))
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32)
  }
  return files
}

// ---- the text files ----

// UTF-8 (D.24A), or Windows-1252 (before)
function textOf(data) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data)
  } catch (_) {
    return new TextDecoder("windows-1252").decode(data)
  }
}
const linesOf = (data) => textOf(data).replace(/\r/g, "").split("\n").map((l) => l.replace(/Ä{20,}/, (x) => "-".repeat(x.length)))
// Older files draw the groups of a segment table with characters of code page 437 (here as Windows-1252 shows them),
// newer ones with - + |: made the same
const BOX = { "Ä": "-", "³": "|", "¿": "+", "Ù": "+", "Á": "+" }
const drawn = (line) => line.replace(/[Ä³¿ÙÁ]/g, (c) => BOX[c])

// the parts between the "------" lines
function entries(lines) {
  const out = [[]]
  for (const l of lines) {
    if (/^-{20,}\s*$/.test(l)) out.push([])
    else out[out.length - 1].push(l.trimEnd())
  }
  return out
}

const sentence = (s) => s.charAt(0) + s.slice(1).toLowerCase()
// "Document/message name, coded" → "documentMessageNameCoded"
const camel = (t) => t.toLowerCase().replace(/[^a-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : ""))
// "Document name   [C]" → "Document name" (used in batch, interactive, or both)
const noUsage = (s) => s.replace(/\s*\[[BIC]\]\s*$/, "").trim()

const startsWith = (line, label) => new RegExp(`^\\s*${MARK}\\s*${label}`).test(line)

// the paragraph after "Desc:", "Function:" or "Repr:", up to the next empty line
function paragraph(entry, label) {
  const i = entry.findIndex((l) => startsWith(l, label))
  if (i < 0) return ""
  const out = [entry[i].slice(entry[i].indexOf(label) + label.length).trim()]
  for (let j = i + 1; j < entry.length && entry[j].trim(); j++) out.push(entry[j].trim())
  return out.join(" ").trim()
}

// the title of an entry: the first line, and its continuation up to the next empty line
function heading(entry, re) {
  const i = entry.findIndex((l) => l.trim())
  const m = i < 0 ? null : re.exec(entry[i])
  if (!m) return null
  let title = noUsage(m[2])
  for (let j = i + 1; j < entry.length && entry[j].trim(); j++) title += " " + noUsage(entry[j])
  return { id: m[1], title }
}

// the signs of a change: "+", "#|", …
const MARK = "[-+*#|X]{0,3}"
const ELEMENT = new RegExp(`^${MARK}\\s*(\\d{4})\\s+(\\S.*)$`)
const COMPOSITE = new RegExp(`^\\s*${MARK}\\s*([CSE]\\d{3})\\s+(\\S.*)$`)
const SEGMENT = new RegExp(`^\\s*${MARK}\\s*([A-Z]{3})\\s+(\\S.*)$`)

function dataElements(lines) {
  const out = {}
  for (const e of entries(lines)) {
    const h = heading(e, ELEMENT)
    if (h) out[h.id] = { title: h.title, desc: paragraph(e, "Desc:"), format: paragraph(e, "Repr:") }
  }
  return out
}

function compositeElements(lines) {
  const out = {}
  for (const e of entries(lines)) {
    const h = heading(e, COMPOSITE)
    if (h) out[h.id] = { title: sentence(h.title), desc: paragraph(e, "Desc:") }
  }
  return out
}

// "010   C002  DOCUMENT/MESSAGE NAME    C" / "010    C002 DOCUMENT/MESSAGE NAME    C    1" /
// "      1001   Document/message name, coded    C  an..3"; a long name goes on in the next line
const ROW = new RegExp(`^(\\d{3})?\\s*${MARK}\\s*([CSE]\\d{3}|\\d{4})\\s+(\\S.*)$`)
const STATUS = /^(.*?)\s+([MC])(?:\s+(\d+))?(?:\s+(an?|n)(\.\.)?(\d+))?$/

function segmentDirectory(lines, elements, composites) {
  const out = {}
  for (const e of entries(lines)) {
    const h = heading(e, SEGMENT)
    if (!h) continue
    const list = []
    for (let i = e.findIndex((l) => startsWith(l, "Function:")); i >= 0 && i < e.length; i++) {
      const row = ROW.exec(e[i])
      if (!row) {
        if (/^\d{3}\s/.test(e[i])) throw new Error(`${h.id}: can't read "${e[i]}"`)
        continue
      }
      let rest = row[3], s = STATUS.exec(rest)
      while (!s && e[i + 1] && e[i + 1].trim()) s = STATUS.exec((rest += " " + e[++i].trim()))
      if (!s) throw new Error(`${h.id}: no status in "${e[i]}"`)
      const [, pos, id] = row
      const known = (id.length === 4 && /^\d/.test(id) ? elements : composites)[id]
      const title = known ? known.title : s[1].trim()
      const node = { id, name: camel(title), title, min: s[2] === "M" ? 1 : 0 }
      if (Number(s[3]) > 1) node.max = Number(s[3])
      if (known && known.desc) node.desc = known.desc
      if (/^\d/.test(id)) node.format = s[4] ? s[4] + (s[5] || "") + s[6] : known.format
      else node.c = []
      if (pos) list.push(node)
      else if (list.length && list[list.length - 1].c) list[list.length - 1].c.push(node)
      else throw new Error(`${h.id}: ${id} is outside a composite`)
    }
    out[h.id] = { name: camel(h.title), title: sentence(h.title), desc: paragraph(e, "Function:"), e: list }
  }
  return out
}

// The segments of the envelope (ISO 9735, syntax version 3): not in the directory
const el = (id, title, min, format) => ({ id, name: camel(title), title, min, format })
const co = (id, title, min, c) => ({ id, name: camel(title), title, min, c })
const service = (title, e) => ({ name: camel(title), title, desc: "", e })
const SERVICE = {
  UNH: service("Message header", [
    el("0062", "Message reference number", 1, "an..14"),
    co("S009", "Message identifier", 1, [
      el("0065", "Message type identifier", 1, "an..6"),
      el("0052", "Message type version number", 1, "an..3"),
      el("0054", "Message type release number", 1, "an..3"),
      el("0051", "Controlling agency", 1, "an..2"),
      el("0057", "Association assigned code", 0, "an..6"),
    ]),
    el("0068", "Common access reference", 0, "an..35"),
    co("S010", "Status of the transfer", 0, [
      el("0070", "Sequence message transfer number", 1, "n..2"),
      el("0073", "First/last sequence message transfer indication", 0, "a1"),
    ]),
  ]),
  UNS: service("Section control", [el("0081", "Section identification", 1, "a1")]),
  UNT: service("Message trailer", [
    el("0074", "Number of segments in the message", 1, "n..6"),
    el("0062", "Message reference number", 1, "an..14"),
  ]),
  UGH: service("Anti-collision segment group header", [el("0087", "Anti-collision segment group identification", 1, "an..4")]),
  UGT: service("Anti-collision segment group trailer", [el("0087", "Anti-collision segment group identification", 1, "an..4")]),
}

// The segment table (4.3.1). The lines at the right say where a group ends: its header ends with "+" in the group's
// column; in the lines below, "|" there means that the group goes on, "+" or "-" that this was its last segment.
function messageTable(lines, name) {
  let from = -1
  lines.forEach((l, i) => { if (/^4\.3\.1\s+Segment table/i.test(l)) from = i })
  if (from < 0) throw new Error(`${name}: no segment table`)
  lines = lines.map(drawn)
  const root = []
  const open = [] // { list, col }
  for (let i = from + 1; i < lines.length; i++) {
    let line = lines[i]
    const m = /^(\d{3,4}0)( . .*)$/.exec(line)
    if (!m) continue
    const into = open.length ? open[open.length - 1].list : root
    const g = /Segment group\s+(\d+)\s*-+\s*([MC])\s+(\d+)/.exec(m[2])
    if (g) {
      const c = []
      into.push({ g: "SG" + g[1], min: g[2] === "M" ? 1 : 0, max: Number(g[3]), c })
      open.push({ list: c, col: line.lastIndexOf("+") })
      continue
    }
    const SEG = /^.{0,4}?\b([A-Z]{3})\s+(\S.*?)\s+([MC])\s+(\d+)/
    let s = SEG.exec(m[2])
    // a long name: its rest, the status and the group lines are in the next line
    if (!s && /^\s{8,}\S/.test(lines[i + 1] || "")) s = SEG.exec(m[2].replace(/[\s|]+$/, "") + " " + (line = lines[++i]).trim())
    if (!s) throw new Error(`${name}: can't read "${line.trim()}"`)
    into.push({ s: s[1], min: s[3] === "M" ? 1 : 0, max: Number(s[4]) })
    while (open.length && /[-+]/.test(line.charAt(open[open.length - 1].col))) open.pop()
    for (const o of open) if (line.charAt(o.col) !== "|") throw new Error(`${name}: the groups don't fit at "${line.trim()}"`)
  }
  if (open.length || !root.length) throw new Error(`${name}: a group isn't closed`)
  return root
}

// Code lists: the code, then its name (from column 10 or 11), its description further right (left out here)
function codeLists(lines, into) {
  for (const e of entries(lines)) {
    const at = e.findIndex((l) => l.trim())
    const h = at < 0 ? null : ELEMENT.exec(e[at])
    if (!h) continue
    const col = e[at].search(/\d{4}/) < 4 ? 10 : 11
    const list = (into[h[1]] = into[h[1]] || {})
    let last = null
    let i = e.findIndex((l) => startsWith(l, "Repr:")) + 1
    for (; i < e.length; i++) {
      const mark = /^[-+*#|X]{0,3}(?=\s)/.exec(e[i])
      const l = mark ? " ".repeat(mark[0].length) + e[i].slice(mark[0].length) : e[i]
      if (startsWith(l, "Note:") && !last) {
        while (i + 1 < e.length && e[i + 1].trim()) i++
        continue
      }
      const code = l.slice(1, col).trim()
      if (code && !/\s/.test(code)) {
        last = code
        if (mark && mark[0].includes("-")) last = "" // "-": deleted
        else list[code] = l.slice(col).trim()
      }
      else if (last && l.trim() && l.search(/\S/) === col) list[last] += " " + l.trim()
      else if (l.trim()) last = last && l.search(/\S/) > col ? "" : last // the description starts: the name is complete
    }
    if (!Object.keys(list).length) delete into[h[1]] // no codes, only a note
  }
}

function convert(zip, dir) {
  const release = dir.slice(1)
  const all = new Map()
  for (const [name, data] of unzip(zip, "The file")) {
    if (!name.endsWith(".ZIP")) all.set(name, data)
    else if (/^(TR|ED)[MSCE]D\.ZIP$|^UN[CS]L\.ZIP$/.test(name)) for (const [n, d] of unzip(data, name)) all.set(n, d)
  }
  const P = all.has(`TRSD.${release}`) ? "TR" : "ED"
  // the zip of D.23A holds EDCD.22B, because the composites hadn't changed: another release is fine if it's the only one
  const file = (n) => {
    const base = n.slice(0, n.indexOf(".") + 1)
    const same = [...all.keys()].filter((k) => k.startsWith(base) && /^\d\d[A-Z]$/.test(k.slice(base.length)))
    const name = all.has(n) ? n : base === `${P}CD.` && same.length === 1 ? same[0] : ""
    if (!name) throw new Error(`${n} isn't in the zip: is it the directory ${dir}?`)
    return linesOf(all.get(name))
  }
  const elements = dataElements(file(`${P}ED.${release}`))
  const segments = Object.assign({}, SERVICE, segmentDirectory(file(`${P}SD.${release}`), elements, compositeElements(file(`${P}CD.${release}`))))
  const messages = {}
  for (const n of [...all.keys()].sort()) {
    const m = /^([A-Z]{6})_D\.(\d\d[A-Z])$/.exec(n)
    if (m && m[2] === release) messages[m[1]] = messageTable(file(n), m[1])
  }
  const walk = (list, name) => list.forEach((x) => { if (x.c) walk(x.c, name); else if (!segments[x.s]) throw new Error(`${name}: the segment ${x.s} isn't in the directory`) })
  for (const [name, list] of Object.entries(messages)) walk(list, name)
  const codes = {}
  for (const n of [...all.keys()].sort()) if (/^UN[CS]L(-\d)?\./.test(n) && n.endsWith("." + release)) codeLists(file(n), codes)
  if (!Object.keys(messages).length || !Object.keys(codes).length) throw new Error("no messages or no code lists in the zip")
  return { kind: "edifact", directory: dir, version: "D:" + release, agency: "UN", source: `UNTDID D.${release} (UN/CEFACT), by tools/unece.cjs`, messages, segments, codes }
}

// ---- the command ----

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// a finished download: d96a.zip, or "d96a (1).zip"; the newest one
function downloaded(dir) {
  const folder = path.join(os.homedir(), "Downloads")
  let names = []
  try { names = fs.readdirSync(folder) } catch (_) {}
  const re = new RegExp(`^${dir}( ?\\(\\d+\\))?\\.zip$`, "i")
  const found = names.filter((n) => re.test(n)).map((n) => path.join(folder, n)).filter((f) => fs.statSync(f).size > 0)
  return found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
}

function openBrowser(url) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["explorer", [url]] : ["xdg-open", [url]]
  require("child_process").spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref()
}

async function main() {
  const args = process.argv.slice(2)
  const o = args.indexOf("--out")
  const out = o >= 0 ? args.splice(o, 2)[1] : ""
  const dir = (args[0] || "").toUpperCase().replace(".", "")
  if (!/^D\d\d[A-Z]$/.test(dir) || (o >= 0 && !out)) {
    console.error("Usage: node tools/unece.cjs <directory, e.g. D96A> [the zip] [--out file.json]")
    process.exit(2)
  }
  let zip = args[1] || downloaded(dir)
  if (!zip) {
    const url = `https://service.unece.org/trade/untdid/${dir.toLowerCase()}/${dir.toLowerCase()}.zip`
    console.log(`Opening ${url}\nIf nothing is downloaded, get ${dir.toLowerCase()}.zip from https://unece.org/trade/uncefact/unedifact/download\nand give its path to this command. Waiting for the file in ~/Downloads (5 minutes, Ctrl+C stops) …`)
    openBrowser(url)
    for (let i = 0; i < 300 && !zip; i++) {
      await sleep(1000)
      zip = downloaded(dir)
    }
    if (!zip) throw new Error("no zip in ~/Downloads")
  }
  console.log("Reading " + zip)
  const d = convert(fs.readFileSync(zip), dir)
  const file = out || path.join(__dirname, "..", "pb_hooks", "data", "edifact", dir + ".json")
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(d))
  const count = (x) => Object.keys(x).length
  console.log(`${path.relative(process.cwd(), file)}: ${count(d.messages)} messages, ${count(d.segments)} segments, ${count(d.codes)} code lists`)
  console.log("UN/CEFACT data, for your own use: https://unece.org/terms-and-conditions-use. Restart the app to load it.")
}

if (require.main === module) main().catch((err) => { console.error("Error: " + err.message); process.exit(1) })
module.exports = { convert }
