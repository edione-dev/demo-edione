// The structures catalog's EDIFACT part (converter.md, "Structures catalog"): the directories in pb_hooks/data/edifact/
// (<DIR>.json, made by tools/unece.cjs from the UNECE zip) and the expansion of one message into
// the tree the Mappings editor shows (the same shape as the old mappings/_private/structures/ORDERS_D96A.json):
//   { name: "ORDERS:D:96A", kind: "edifact", message, version, agency, source, dict: { segments, composites, elements },
//     tree: [ segment | group ] }
//   segment   { type: "segment", tag, name, pos: "0010", min, max, children: [ element | composite ] }
//   group     { type: "group", id: "SG1", name: "Segment group 1", pos, min, max, children }
//   composite { type: "composite", id, name, pos: "010", min, max, children: [ element (pos "1", "2"…) ] }
//   element   { type: "element", id, name, pos, min, max, format: "an..35" }   (max: 1 unless it repeats)
// Works in P1 (the API) and in node (tests/structures.cjs).
const inP1 = typeof __hooks !== "undefined"

// the directories on disk: D96A, … (read once, then kept: they don't change while the app runs)
const cache = {}
function dataDir() {
  return inP1 ? __hooks + "/data/edifact" : require("path").join(__dirname, "..", "data", "edifact")
}
function readText(file) {
  return inP1 ? toString($os.readFile(file)) : require("fs").readFileSync(file, "utf8")
}
// [] when there is none: the UN/CEFACT data isn't part of the public repository (README.md, "EDIFACT directories")
function directories() {
  let names = []
  try {
    names = inP1 ? $os.readDir(dataDir()).map((e) => e.name()) : require("fs").readdirSync(dataDir())
  } catch (_) {}
  return names.filter((n) => /^D\d\d[A-Z]\.json$/.test(n)).map((n) => n.slice(0, -5)).sort()
}
function directory(dir) {
  if (!/^D\d\d[A-Z]$/.test(dir)) throw new Error("No such directory: " + dir)
  if (!cache[dir]) cache[dir] = JSON.parse(readText(dataDir() + "/" + dir + ".json"))
  return cache[dir]
}

const pad = (n, w) => String(n).padStart(w, "0")

// one message of a directory, as the editor's tree
function expand(d, messageId) {
  const msg = d.messages[messageId]
  if (!msg) throw new Error(`No message ${messageId} in ${d.directory}.`)
  const dict = { segments: {}, composites: {}, elements: {} }
  let pos = 0
  const elementNode = (e, p) => {
    if (e.desc && !dict.elements[e.id]) dict.elements[e.id] = { desc: e.desc }
    return { type: "element", id: e.id, name: e.title, pos: p, min: e.min, max: e.max || 1, format: e.format }
  }
  const segment = (ref) => {
    const s = d.segments[ref.s]
    if (!s) throw new Error(`The segment ${ref.s} of ${messageId} isn't in ${d.directory}.`)
    pos += 10
    if (s.desc && !dict.segments[ref.s]) dict.segments[ref.s] = { desc: s.desc }
    const children = s.e.map((e, i) => {
      const p = pad((i + 1) * 10, 3)
      if (!e.c) return elementNode(e, p)
      if (!dict.composites[e.id]) dict.composites[e.id] = e.desc ? { desc: e.desc } : {}
      return { type: "composite", id: e.id, name: e.title, pos: p, min: e.min, max: e.max || 1, children: e.c.map((c, j) => elementNode(c, String(j + 1))) }
    })
    return { type: "segment", tag: ref.s, name: s.title, pos: pad(pos, 4), min: ref.min, max: ref.max, children }
  }
  const walk = (list) =>
    list.map((ref) => {
      if (ref.s) return segment(ref)
      pos += 10
      const p = pad(pos, 4)
      return { type: "group", id: ref.g, name: "Segment group " + ref.g.slice(2), pos: p, min: ref.min, max: ref.max, children: walk(ref.c) }
    })
  const tree = walk(msg)
  return {
    name: `${messageId}:${d.version}`.replace(/^(\w+):D:(\w+)$/, "$1:D:$2"),
    kind: "edifact",
    message: messageId,
    version: d.version,
    agency: d.agency,
    source: d.source,
    dict,
    tree,
  }
}

// the catalog's EDIFACT entries: one per message and directory
function list() {
  const out = []
  for (const dir of directories()) {
    const d = directory(dir)
    for (const m of Object.keys(d.messages)) out.push({ kind: "edifact", directory: dir, version: d.version, agency: d.agency, message: m })
  }
  return out
}

// A mapping's side points to the catalog with a reference (step 2, migration 1798200000):
//   "edifact:D96A:ORDERS"  a message of a directory      "schema:<id>"  a record of the table structures
// parseRef: { kind: "edifact", directory, message } | { kind: "schema", id } | null
function parseRef(ref) {
  let m = /^edifact:(D\d\d[A-Z]):([A-Z0-9]{6})$/.exec(ref || "")
  if (m) return { kind: "edifact", directory: m[1], message: m[2] }
  m = /^schema:([a-z0-9]{15})$/.exec(ref || "")
  return m ? { kind: "schema", id: m[1] } : null
}

// the editor's old target name (ORDERS_D96A) ↔ its reference; the engine still reads the old name (until step 4)
const refOfTarget = (target) => {
  const m = /^([A-Z0-9]{6})_(D\d\d[A-Z])$/.exec(target || "")
  return m ? `edifact:${m[2]}:${m[1]}` : ""
}

// a target name (INVOIC_D96A) → the expanded message, or null when the catalog has no such message. The engine
// and edifact-write.js take this tree (the same shape as the old mappings/_private/structures/*.json files).
function targetStructure(target) {
  const m = /^([A-Z0-9]{6})_(D\d\d[A-Z])$/.exec(target || "")
  if (!m || !directories().includes(m[2])) return null
  const d = directory(m[2])
  return d.messages[m[1]] ? expand(d, m[1]) : null
}

// what to show for a reference: { ref, kind: "EDIFACT" | "XSD" | "JSON Schema", name, href } (P1 only, for schemas)
function describe(app, ref) {
  const r = parseRef(ref)
  const href = "/app/mappings/structures/?id=" + encodeURIComponent(r && r.kind === "schema" ? r.id : ref || "")
  if (!r) return { ref: ref || "", kind: "", name: ref || "–", href: "" }
  if (r.kind === "edifact") return { ref, kind: "EDIFACT", name: `${r.message} ${r.directory.replace(/^D/, "D.")}`, href }
  try {
    const s = app.findRecordById("structures", r.id)
    return { ref, kind: s.getString("kind") === "xsd" ? "XSD" : "JSON Schema", name: s.getString("name"), href }
  } catch (_) {
    return { ref, kind: "", name: "(missing schema)", href: "" }
  }
}

// the catalog entry with exactly this schema text, or a new one (the editor still uploads its own copy, until
// step 3): returns its reference "schema:<id>". Runs inside the caller's transaction (tx).
function schemaRef(tx, text, o) {
  try {
    return "schema:" + tx.findFirstRecordByFilter("structures", "content = {:t}", { t: text }).id
  } catch (_) {}
  const base = (o.fileName || o.mappingName || "Schema").slice(0, 90)
  let name = base, i = 2
  for (;;) {
    try {
      tx.findFirstRecordByFilter("structures", "name = {:n}", { n: name })
      name = `${base} (${i++})`
    } catch (_) {
      break
    }
  }
  const s = new Record(tx.findCollectionByNameOrId("structures"))
  s.set("name", name)
  // a schema bundle (several XSD files, xsd.js) is JSON too, but XSD
  s.set("kind", text.trimStart().startsWith("{") && !/^\s*\{\s*"xsdBundle"\s*:/.test(text) ? "json-schema" : "xsd")
  s.set("description", o.mappingName ? `Uploaded with the mapping "${o.mappingName}".` : "")
  s.set("fileName", o.fileName || "")
  s.set("content", text)
  s.set("root", o.root || "")
  s.set("createdBy", o.who || "")
  s.set("updatedBy", o.who || "")
  tx.save(s)
  return "schema:" + s.id
}

// the profiles (pb_hooks/data/profiles/*.json, our own subsets of big schemas such as UBL Order; xsd.js, withProfile)
function profiles() {
  const dir = inP1 ? __hooks + "/data/profiles" : require("path").join(__dirname, "..", "data", "profiles")
  const names = inP1 ? $os.readDir(dir).map((e) => e.name()) : require("fs").readdirSync(dir)
  return names.filter((n) => n.endsWith(".json")).sort().map((n) => JSON.parse(readText(dir + "/" + n)))
}

module.exports = { profiles, directories, directory, expand, list, parseRef, refOfTarget, targetStructure, describe, schemaRef }
