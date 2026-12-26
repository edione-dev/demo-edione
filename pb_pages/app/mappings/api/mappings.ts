// /app/mappings/api/mappings: the mappings (collections mappings and mapping_versions).
// Superusers only (../../+middleware.js).
//
//   GET                      the mappings: [{ id, name, target, version, activeVersion, lock, updatedBy, updated }]
//                            (flows will use them through ctx.convert)
//   GET ?id=X                one mapping, its newest version: { id, name, version, activeVersion, lock, sourceName,
//                            sourceXsd, sourceRoot, target, rules, … }
//   GET ?id=X&lock=1         only the state: { version, activeVersion, lock }  (the page polls it while viewing)
//   GET ?id=X&versions=1     its versions: [{ version, active, author, note, created }], newest first
//   GET ?id=X&version=N      one version, in full (to open it in the editor)
//   POST { id?, token, name, (sourceName, sourceXsd, sourceRoot) | sourceMessage, target | (destName, destXsd,
//          destRoot), rules, note }
//        saves the next version (or creates the mapping, without id): { id, version, activeVersion }. The name is
//        unique. The note
//        (a comment) is required. An existing mapping must be locked by this tab (token): 423 if not.
//   POST { action: "lock", id, token }      takes or renews the edit lock: 200 { lock }, or 423 { lock } (someone
//                                           else is editing). The lock is free 2 minutes after the last renewal.
//   POST { action: "unlock", id, token }    gives it back (also sent when the page closes)
//   POST { action: "activate", id, token, version }   makes that version the active one (needs the lock)
//   POST { action: "describe", id, description }      sets the mapping's description (at most 2000 characters; not
//                                                     versioned, so no lock needed: the last save wins)
// lock: { by, until } or null. Versions are never deleted (decided with the user).
// The catalog (step 2): a save also sets sourceStructure ("schema:<id>": the catalog entry with the same text, made
// when there is none) and destStructure ("edifact:D96A:ORDERS", from target). The copies (sourceXsd, target) stay.
// The destination is EITHER an EDIFACT message (target: INVOIC_D96A) OR a schema (destXsd + destRoot, step 4:
// the engine writes XML or JSON); destStructure then points to the schema's catalog entry, as the source does.
// The source is EITHER a schema (sourceXsd + sourceRoot) OR an EDIFACT message (sourceMessage: ORDRSP_D96A, read by
// edifact-read.js; step 4 part 2); sourceStructure is then edifact:D96A:ORDRSP.
//
// The rules use the edi_converter repo's format (pb_hooks/lib/mapping/engine.js): { id, target, expr | forEach |
// context | when }. Here they're only checked for shape; running them comes in step 3.
const RULE_KEYS = ["id", "target", "expr", "forEach", "context", "when", "accept"]
const MAX_XSD = 5000000
const MAX_RULES_JSON = 2000000
const LOCK_MS = 2 * 60 * 1000

// the edit lock: null when free (no token, or not renewed for LOCK_MS)
// guest: of the public demo (pb_hooks/lib/guest.js), sees no emails and no mapping that needs an EDIFACT structure
const lockOf = (r) => (r.getString("lockToken") && r.getInt("lockUntil") > Date.now() ? { by: r.getString("lockedBy"), until: r.getInt("lockUntil") } : null)
const holds = (r, token) => !!token && !!lockOf(r) && r.getString("lockToken") === token
const validToken = (t) => typeof t === "string" && /^[A-Za-z0-9-]{8,100}$/.test(t)
const lockedMessage = (lock) => `${lock.by || "Someone"} is editing this mapping.`

const rulesOf = (record) => {
  const raw = record.getString("rules")
  return raw ? JSON.parse(raw) : []
}

const full = (record, extra) =>
  Object.assign({
    sourceName: record.getString("sourceName"),
    sourceXsd: record.getString("sourceXsd"),
    sourceRoot: record.getString("sourceRoot"),
    sourceMessage: record.getString("sourceMessage"),
    target: record.getString("target"),
    destName: record.getString("destName"),
    destXsd: record.getString("destXsd"),
    destRoot: record.getString("destRoot"),
    sourceStructure: record.getString("sourceStructure"),
    destStructure: record.getString("destStructure"),
    rules: rulesOf(record),
  }, extra)

// the body's problems, as a list of messages (empty when it's fine)
function check(b) {
  const errors = []
  const str = (v, max) => typeof v === "string" && v.length <= max
  if (!str(b.name, 100) || !b.name.trim()) errors.push("name: 1 to 100 characters.")
  if (!str(b.sourceName || "", 200)) errors.push("sourceName: at most 200 characters.")
  const S = require(__hooks + "/lib/structures.js")
  if (b.sourceMessage) {
    if (b.sourceXsd) errors.push("source: a schema (sourceXsd) or an EDIFACT message (sourceMessage), not both.")
    if (!/^[A-Z0-9]{6}_D\d\d[A-Z]$/.test(b.sourceMessage) || !S.targetStructure(b.sourceMessage)) errors.push("sourceMessage: a message of the structures catalog, like ORDRSP_D96A.")
  } else {
    if (!str(b.sourceXsd, MAX_XSD) || !b.sourceXsd.trim()) errors.push("sourceXsd: the source schema is required (at most 5 MB), or an EDIFACT message (sourceMessage).")
    if (!str(b.sourceRoot, 200) || !b.sourceRoot) errors.push("sourceRoot: the root element is required.")
  }
  if (b.destXsd) {
    if (b.target) errors.push("destination: an EDIFACT message (target) or a schema (destXsd), not both.")
    if (!str(b.destXsd, MAX_XSD) || !b.destXsd.trim()) errors.push("destXsd: at most 5 MB.")
    if (!str(b.destRoot, 200) || !b.destRoot) errors.push("destRoot: the destination schema's root element is required.")
    if (!str(b.destName || "", 200)) errors.push("destName: at most 200 characters.")
  } else if (!/^[A-Z0-9]{6}_D\d\d[A-Z]$/.test(b.target || "") || !require(__hooks + "/lib/structures.js").targetStructure(b.target))
    errors.push("target: a message of the structures catalog, like ORDERS_D96A (or a destination schema).")
  if (!str(b.note || "", 500) || !String(b.note || "").trim()) errors.push("comment: each version needs a comment (at most 500 characters).")
  if (!Array.isArray(b.rules)) {
    errors.push("rules: must be a list.")
    return errors
  }
  if (JSON.stringify(b.rules).length > MAX_RULES_JSON) errors.push("rules: too large (2 MB at most).")
  const ids = new Set()
  b.rules.forEach((r, i) => {
    const at = `rules[${i}]`
    if (r === null || typeof r !== "object" || Array.isArray(r)) return errors.push(at + ": must be an object.")
    for (const k of Object.keys(r)) if (!RULE_KEYS.includes(k)) errors.push(`${at}: unknown key "${k}".`)
    if (r.accept !== undefined && !(Array.isArray(r.accept) && r.accept.every((c) => typeof c === "string" && c.length <= 20)))
      errors.push(`${at}: accept must be a list of finding codes ("It's fine").`)
    if (!str(r.id, 100) || !r.id) errors.push(at + ": id is required (at most 100 characters).")
    else if (ids.has(r.id)) errors.push(`${at}: the id "${r.id}" is used twice.`)
    else ids.add(r.id)
    if (!str(r.target, 300) || !/^[A-Za-z0-9#@\[\]\/_.:-]+$/.test(r.target)) errors.push(at + ": target must be a path like SG25/LIN/C212/7140 or Lines/Line/@number.")
    for (const k of ["forEach", "context"]) if (r[k] !== undefined && !str(r[k], 300)) errors.push(`${at}: ${k} must be a path.`)
  })
  return errors.slice(0, 20)
}

module.exports = {
  get(ctx) {
    const app = ctx.app
    const id = ctx.req.query("id")
    const guest = !!ctx.data.guest
    const edifact = (r) => !!(r.getString("target") || r.getString("sourceMessage"))
    const lockFor = (r) => { const l = lockOf(r); return l && guest ? { by: "Someone", until: l.until } : l }
    const who = (email) => (guest ? "" : email)
    const refused = () => ctx.res.json(403, { message: "EDIFACT structures aren't in the demo: run the app yourself to see this mapping." })
    if (!id) {
      const list = app.findRecordsByFilter("mappings", "", "-updated", 500, 0)
      return ctx.res.json(list.filter((r) => !guest || !edifact(r)).map((r) => ({
        id: r.id,
        name: r.getString("name"),
        sourceMessage: r.getString("sourceMessage"),
        target: r.getString("target"),
        destRoot: r.getString("destRoot"),
        destName: r.getString("destName"),
        sourceStructure: r.getString("sourceStructure"),
        destStructure: r.getString("destStructure"),
        version: r.getInt("version"),
        activeVersion: r.getInt("activeVersion"),
        lock: lockFor(r),
        updatedBy: who(r.getString("updatedBy")),
        updated: r.getString("updated"),
      })))
    }
    let record
    try {
      record = app.findRecordById("mappings", id)
    } catch (_) {
      return ctx.res.json(404, { message: "No such mapping." })
    }
    if (guest && edifact(record)) return refused()
    if (ctx.req.query("lock")) return ctx.res.json({ version: record.getInt("version"), activeVersion: record.getInt("activeVersion"), lock: lockFor(record) })
    if (ctx.req.query("versions")) {
      const list = app.findRecordsByFilter("mapping_versions", "mapping = {:id}", "-version", 1000, 0, { id })
      return ctx.res.json(list.map((v) => ({
        version: v.getInt("version"),
        active: v.getInt("version") === record.getInt("activeVersion"),
        author: who(v.getString("author")),
        note: v.getString("note"),
        created: v.getString("created"),
      })))
    }
    const n = Number(ctx.req.query("version") || 0)
    if (n) {
      let v
      try {
        v = app.findFirstRecordByFilter("mapping_versions", "mapping = {:id} && version = {:n}", { id, n })
      } catch (_) {
        return ctx.res.json(404, { message: "No such version." })
      }
      if (guest && edifact(v)) return refused()
      return ctx.res.json(full(v, { id, name: record.getString("name"), version: n, latest: record.getInt("version"), activeVersion: record.getInt("activeVersion"),
        lock: lockFor(record), author: who(v.getString("author")), note: v.getString("note") }))
    }
    return ctx.res.json(full(record, {
      id: record.id,
      name: record.getString("name"),
      version: record.getInt("version"),
      latest: record.getInt("version"),
      activeVersion: record.getInt("activeVersion"),
      lock: lockFor(record),
      updatedBy: who(record.getString("updatedBy")),
      updated: record.getString("updated"),
    }))
  },

  post(ctx) {
    const b = ctx.req.body() || {}
    const author = ctx.data.user ? ctx.data.user.email() : ""
    if (b.action) return action(ctx, b, author)
    if (!validToken(b.token)) return ctx.res.json(400, { message: "The page has no edit token: reload it." })
    const errors = check(b)
    if (errors.length) return ctx.res.json(400, { message: "The mapping can't be saved.", errors })
    const name = b.name.trim()
    let result = null

    ctx.app.runInTransaction((tx) => {
      let record
      if (b.id) {
        try {
          record = tx.findRecordById("mappings", String(b.id))
        } catch (_) {
          result = { status: 404, body: { message: "No such mapping (deleted?)." } }
          return
        }
        // only the tab that holds the edit lock may save
        if (!holds(record, b.token)) {
          const lock = lockOf(record)
          result = { status: 423, body: { message: lock ? lockedMessage(lock) + " You can't save." : "You aren't editing this mapping any more (the lock expired): click Edit, then Save.", lock } }
          return
        }
      } else {
        // a new mapping: its first version is the active one, and its creator keeps editing it
        record = new Record(tx.findCollectionByNameOrId("mappings"))
        record.set("version", 0)
        record.set("activeVersion", 1)
      }
      record.set("lockedBy", author)
      record.set("lockToken", b.token)
      record.set("lockUntil", Date.now() + LOCK_MS)
      // another mapping with this name?
      try {
        const other = tx.findFirstRecordByFilter("mappings", "name = {:name}", { name })
        if (other.id !== record.id) {
          result = { status: 400, body: { message: `There is already a mapping named "${name}".` } }
          return
        }
      } catch (_) {}

      const version = record.getInt("version") + 1
      const S = require(__hooks + "/lib/structures.js")
      const fields = {
        sourceName: b.sourceMessage ? "" : b.sourceName || "", sourceXsd: b.sourceMessage ? "" : b.sourceXsd,
        sourceRoot: b.sourceMessage ? "" : b.sourceRoot, sourceMessage: b.sourceMessage || "", rules: b.rules,
        target: b.destXsd ? "" : b.target,
        destName: b.destXsd ? b.destName || "" : "", destXsd: b.destXsd || "", destRoot: b.destXsd ? b.destRoot : "",
        sourceStructure: b.sourceMessage ? S.refOfTarget(b.sourceMessage)
          : S.schemaRef(tx, b.sourceXsd, { fileName: b.sourceName, root: b.sourceRoot, mappingName: name, who: author }),
        destStructure: b.destXsd
          ? S.schemaRef(tx, b.destXsd, { fileName: b.destName, root: b.destRoot, mappingName: name, who: author })
          : S.refOfTarget(b.target),
      }
      for (const [k, v] of Object.entries(fields)) record.set(k, v)
      record.set("name", name)
      record.set("version", version)
      record.set("updatedBy", author)
      tx.save(record)

      const v = new Record(tx.findCollectionByNameOrId("mapping_versions"))
      for (const [k, val] of Object.entries(fields)) v.set(k, val)
      v.set("mapping", record.id)
      v.set("version", version)
      v.set("author", author)
      v.set("note", b.note || "")
      tx.save(v)
      result = { status: 200, body: { id: record.id, version, activeVersion: record.getInt("activeVersion"), lock: lockOf(record) } }
    })
    return ctx.res.json(result.status, result.body)
  },
}

// lock, unlock, activate, describe
function action(ctx, b, author) {
  if (b.action === "describe") {
    const text = typeof b.description === "string" ? b.description.trim() : null
    if (text === null || text.length > 2000) return ctx.res.json(400, { message: "description: text, at most 2000 characters." })
    let record
    try {
      record = ctx.app.findRecordById("mappings", String(b.id || ""))
    } catch (_) {
      return ctx.res.json(404, { message: "No such mapping (deleted?)." })
    }
    record.set("description", text)
    ctx.app.save(record)
    return ctx.res.json(200, { description: text })
  }
  if (!validToken(b.token)) return ctx.res.json(400, { message: "The page has no edit token: reload it." })
  if (!["lock", "unlock", "activate"].includes(b.action)) return ctx.res.json(400, { message: "Unknown action." })
  let result = null
  ctx.app.runInTransaction((tx) => {
    let record
    try {
      record = tx.findRecordById("mappings", String(b.id || ""))
    } catch (_) {
      result = { status: 404, body: { message: "No such mapping (deleted?)." } }
      return
    }
    const lock = lockOf(record)
    if (b.action === "unlock") {
      if (holds(record, b.token)) {
        record.set("lockedBy", "")
        record.set("lockToken", "")
        record.set("lockUntil", 0)
        tx.save(record)
      }
      result = { status: 200, body: { lock: lockOf(record) } }
      return
    }
    if (lock && !holds(record, b.token)) {
      result = { status: 423, body: { message: lockedMessage(lock), lock } }
      return
    }
    if (b.action === "activate") {
      if (!lock) {
        result = { status: 423, body: { message: "You aren't editing this mapping any more (the lock expired): click Edit first.", lock: null } }
        return
      }
      const n = Number(b.version)
      try {
        tx.findFirstRecordByFilter("mapping_versions", "mapping = {:id} && version = {:n}", { id: record.id, n })
      } catch (_) {
        result = { status: 404, body: { message: "No such version." } }
        return
      }
      record.set("activeVersion", n)
    }
    // lock, or renew it (activate renews it too)
    record.set("lockedBy", author)
    record.set("lockToken", b.token)
    record.set("lockUntil", Date.now() + LOCK_MS)
    tx.save(record)
    result = { status: 200, body: { lock: lockOf(record), activeVersion: record.getInt("activeVersion"), version: record.getInt("version") } }
  })
  return ctx.res.json(result.status, result.body)
}

