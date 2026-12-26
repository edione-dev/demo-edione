/// <reference path="../../types.d.ts" />

// Messages at rest: encrypted with AES-256-GCM ($security.encrypt) and the secret DATA_KEY (32 characters, set in the
// PH dashboard; never in code or logs). Kept at most 30 days (pb_hooks/vault.pb.js).
//
// - Text fields: "enc:v1:<base64>". JSON fields: { "enc": "enc:v1:<base64>" }. Which fields: FIELDS below. The
//   record hooks (vault.pb.js) seal them on every save (record API, admin UI, hooks) and open them for API answers.
// - Files (a message's input, output, response; an AS2 payload): the stored file is text, "EDIONE-ENC1:<kind>:<base64>".
//   kind t: the content was UTF-8 text (encrypted as it is: fast, any size). kind b: any other bytes (e.g. UNOC
//   EDIFACT in Latin-1, a PDF): each byte one character (Latin-1), slower, about 1 s per MB.
//   Writers call file(); readers call readFile(). A file without the marker (older, plain) is read as it is.
//
// What stays plain, on purpose: what the app searches, sorts or keeps unique on (ids, statuses, dates, numbers like
// external_id, the AS2 Message-ID and AS2 ids, orders.number), and small technical values (content type, size, MDN).
//
// Why $security.decrypt can't take bytes back directly: it returns a JS string (UTF-8), which would change binary
// bytes; so kind b keeps one character per byte (tested 2026-12-11, local P1).

const PREFIX = "enc:v1:"
const FILE_MARK = "EDIONE-ENC1:"
const MAX = 64 << 20

const FIELDS = {
  messages: { text: ["filename", "error"], json: ["headers"], files: ["input", "output", "response"] },
  as2_messages: { text: ["filename", "subject", "error"], json: ["headers"], files: ["payload"] },
  orders: { text: ["store_gln"], json: ["lines"], files: [] },
  fetch_log: { text: ["filename"], json: [], files: [] },
}

function key() {
  const k = process.env.DATA_KEY || ""
  if (k.length !== 32) throw new Error("The secret DATA_KEY (32 characters) isn't set in the PH dashboard: messages can't be stored encrypted.")
  return k
}

function isSealed(s) { return typeof s === "string" && s.startsWith(PREFIX) }

// a text value → sealed ("" stays ""; a sealed value stays as it is)
function seal(s) {
  s = s == null ? "" : String(s)
  if (!s || isSealed(s)) return s
  return PREFIX + $security.encrypt(s, key())
}

// a sealed value → the text (a plain value is returned as it is)
function open(s) {
  if (!isSealed(s)) return s == null ? "" : String(s)
  return String($security.decrypt(s.slice(PREFIX.length), key()))
}

// a JSON field's raw text → the value, opened
function openJson(raw) {
  let v = null
  try { v = JSON.parse(raw || "null") } catch (_) { return null }
  if (v && typeof v === "object" && !Array.isArray(v) && isSealed(v.enc)) {
    try { return JSON.parse(open(v.enc)) } catch (_) { return null }
  }
  return v
}

// a record's text field, opened
function text(record, field) { return open(record.getString(field)) }

// a record's JSON field, opened
function json(record, field) { return openJson(record.getString(field)) }

// ---- bytes ↔ Latin-1 (one character per byte) ----

function latin1(bytes) {
  let s = ""
  const n = bytes.length
  for (let i = 0; i < n; i += 8192) {
    const part = []
    const end = Math.min(n, i + 8192)
    for (let j = i; j < end; j++) part.push(bytes[j])
    s += String.fromCharCode.apply(null, part)
  }
  return s
}

function fromLatin1(s) {
  const out = new Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255
  return toBytes(out)
}

// ---- files ----

// the stored text of a file: data is bytes (or a string: UTF-8 text)
function sealFile(data) {
  let kind = "t", plain
  if (typeof data === "string") {
    plain = data
  } else {
    const b = toBytes(data, MAX)
    const s = toString(b, MAX)
    // UTF-8 text when the string gives back the same bytes (checked in Go: the hash of both)
    if ($security.sha256(b) === $security.sha256(s)) plain = s
    else { kind = "b"; plain = latin1(b) }
  }
  return FILE_MARK + kind + ":" + $security.encrypt(plain, key())
}

// a file to set on a record field: m.set("input", vault.file(bytes, name))
function file(data, name) {
  return $filesystem.fileFromBytes(sealFile(data), name)
}

function isSealedFile(s) { return typeof s === "string" && s.startsWith(FILE_MARK) }

// stored text or bytes → the original bytes
function openFile(raw) {
  const s = typeof raw === "string" ? raw : toString(raw, MAX)
  if (!isSealedFile(s)) return typeof raw === "string" ? toBytes(raw, MAX) : raw
  const kind = s.charAt(FILE_MARK.length)
  const plain = String($security.decrypt(s.slice(FILE_MARK.length + 2), key()))
  return kind === "b" ? fromLatin1(plain) : toBytes(plain, MAX)
}

// the stored bytes of a record's file (as they are on disk), or null when the field is empty
function readStored(record, field) {
  const name = record.getString(field)
  if (!name) return null
  const fsys = $app.newFilesystem()
  try {
    const reader = fsys.getReader(record.baseFilesPath() + "/" + name)
    try { return toBytes(reader, MAX) } finally { reader.close() }
  } finally {
    fsys.close()
  }
}

// a record's file, opened: the original bytes, or null when the field is empty
function readFile(record, field) {
  const raw = readStored(record, field)
  return raw == null ? null : openFile(raw)
}

// ---- whole records ----

function fieldsOf(record) { return FIELDS[record.collection().name] || null }

// seal the text and JSON fields of a record before it is saved (files: sealed by their writers, or by fix())
function sealRecord(record) {
  const f = fieldsOf(record)
  if (!f) return
  for (const n of f.text) {
    const v = record.getString(n)
    if (v && !isSealed(v)) record.set(n, seal(v))
  }
  for (const n of f.json) {
    const raw = record.getString(n)
    if (!raw || raw === "null") continue
    let v
    try { v = JSON.parse(raw) } catch (_) { continue }
    if (v && typeof v === "object" && !Array.isArray(v) && isSealed(v.enc)) continue
    record.set(n, { enc: seal(raw) })
  }
}

// open the text and JSON fields in place (for an API answer: onRecordEnrich)
function openRecord(record) {
  const f = fieldsOf(record)
  if (!f) return
  for (const n of f.text) if (isSealed(record.getString(n))) record.set(n, open(record.getString(n)))
  for (const n of f.json) record.set(n, openJson(record.getString(n)))
}

// the record's fields as the API shows them, opened (for a flow's hook trigger)
function plainData(record) {
  const data = JSON.parse(JSON.stringify(record))
  const f = fieldsOf(record)
  if (!f) return data
  for (const n of f.text) data[n] = open(data[n])
  for (const n of f.json) data[n] = openJson(JSON.stringify(data[n] === undefined ? null : data[n]))
  return data
}

// an older record: seal what is still plain (text, JSON and files). → true when something changed.
function fix(record) {
  const f = fieldsOf(record)
  if (!f) return false
  let changed = false, files = false
  for (const n of f.text) if (record.getString(n) && !isSealed(record.getString(n))) changed = true
  for (const n of f.json) {
    const raw = record.getString(n)
    if (!raw || raw === "null") continue
    let v = null
    try { v = JSON.parse(raw) } catch (_) {}
    if (!(v && typeof v === "object" && !Array.isArray(v) && isSealed(v.enc))) changed = true
  }
  for (const n of f.files) {
    const raw = readStored(record, n)
    if (raw == null) continue
    const s = toString(raw, MAX)
    if (isSealedFile(s)) continue
    const old = record.getString(n)
    // the same name without PocketBase's random suffix (it adds a new one)
    record.set(n, file(raw, old.replace(/_[a-z0-9]{10}(\.[^.]+)$/, "$1")))
    changed = files = true
  }
  if (!changed) return false
  sealRecord(record)
  // A new file needs the normal save (PocketBase writes files, and deletes the old plain one, in its own hooks).
  // Without files (orders, fetch_log): a direct UPDATE, so that no flow starts again (hook triggers on orders).
  // ($app.unsafeWithoutHooks() isn't there on PH: "not a function", 2026-12-11.)
  if (files) { $app.save(record); return true }
  const cols = f.text.concat(f.json)
  const params = { id: record.id }
  cols.forEach((n, i) => { params["v" + i] = record.getString(n) })
  const set = cols.map((n, i) => "[[" + n + "]] = {:v" + i + "}").join(", ")
  $app.db().newQuery("UPDATE {{" + record.collection().name + "}} SET " + set + " WHERE [[id]] = {:id}").bind(params).execute()
  return true
}

module.exports = { FIELDS, seal, open, text, json, openJson, file, readFile, openFile, sealRecord, openRecord, plainData, fix, isSealed }
