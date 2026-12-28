/// <reference path="../types.d.ts" />

// Staff read access (endpoints.md; the tables come from pb_migrations/1796500000_staff.js).
// An employee (a "staff" record) reads the messages' files: the original (input) or the
// converted one (output), any time, as often as they like (no ack). They send an API token (pbt_…) the consultant
// made in the admin UI (Settings → API tokens: owner collection "staff", scope "staff:files"):
//   Authorization: Bearer pbt_…      (or Basic, the token as the password: for Excel, see below)
// Routes (all GET):
//   /api/staff/messages?partner=&type=&direction=&since=&until=&limit=   the list (newest first)
//   /api/staff/messages/latest?partner=&type=&direction=&part=input|output   the newest matching file itself
//   /api/staff/messages/{id}/{part}                                       one exact file (part: input | output)
// partner: the partner's code (e.g. aza); type: the message type (e.g. INVRPT); since / until: YYYY-MM-DD (UTC).
// Every answer is logged in fetch_log (who, which message, which part, IP).
//
// Excel (Power Query) doesn't allow an Authorization header of its own, but it can sign in with "Basic" (user name
// + password, kept in Excel's credential store, not in the workbook). So for /api/staff/ only, Basic with the token
// as the password (any user name) is turned into "Bearer <token>" BEFORE P1 checks the token (PocketBase loads the
// auth at priority -1020; this runs at -1025). A 401 says "WWW-Authenticate: Basic", so Excel offers that login.

// Declared here, not in lib/scopes.js: alpha.18 keeps only one call of $scopes.declare per file.
{
  const name = "staff:files"
  const label = "Read the firm's message files (original and converted), for employees (staff)"
  const paths = ["/api/staff/"]
  const methods = ["GET"]
  if (typeof $scopes !== "undefined") $scopes.declare({ [name]: { label, for: ["staff"], paths, methods } })
  else $apiTokens.registerScope({ name, description: label, paths, methods }) // before alpha.18
}

// Employees sign in only with API tokens (password login is off), but PocketBase still wants a password on an auth
// record: a new employee without one gets a random one nobody knows. Runs before the field checks.
onRecordCreateRequest((e) => {
  if (!e.record.getString("password")) e.record.setPassword($security.randomString(48))
  e.next()
}, "staff")

// Base64 → string (quickjs has no atob); for the Basic header only (ASCII).
function staffB64(s) {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  let bits = 0, n = 0, out = ""
  for (const ch of s.replace(/[\s=]/g, "")) {
    const v = abc.indexOf(ch)
    if (v < 0) return ""
    bits = (bits << 6) | v; n += 6
    if (n >= 8) { n -= 8; out += String.fromCharCode((bits >> n) & 0xff) }
  }
  return out
}

routerUse(new Middleware((e) => {
  if (e.request.url.path.startsWith("/api/staff/")) {
    // set before anything answers, so every 401 (also P1's own: no token, a wrong one) carries it; a 200 ignores it
    e.response.header().set("WWW-Authenticate", 'Basic realm="EDI one staff", charset="UTF-8"')
    const m = /^Basic\s+(\S+)$/i.exec(e.request.header.get("Authorization") || "")
    if (m) {
      const plain = staffB64(m[1])
      const pass = plain.slice(plain.indexOf(":") + 1)
      // only a token is passed on; anything else is dropped, so it fails as "no token"
      if (/^pbt_[A-Za-z0-9_-]+$/.test(pass)) e.request.header.set("Authorization", "Bearer " + pass)
      else e.request.header.del("Authorization")
    }
  }
  return e.next()
}, -1025, "staffBasicToBearer"))

// Checks the employee and builds the filter from the query; returns { staff, filter, params } or { error }.
function staffQuery(e) {
  const s = e.auth
  if (!s) {
    e.response.header().set("WWW-Authenticate", 'Basic realm="EDI one staff", charset="UTF-8"')
    return { error: [401, "Send an employee's API token: Authorization: Bearer pbt_…, or Basic with the token as the password."] }
  }
  if (s.collection().name !== "staff") return { error: [403, "Only employees (staff) use these routes."] }
  if (!s.getBool("active")) return { error: [403, "This employee is blocked."] }
  const q = (name) => (e.request.url.query().get(name) || "").trim()
  const parts = ["id != ''"]
  const params = {}
  if (q("partner")) { parts.push("partner.code = {:p}"); params.p = q("partner").toLowerCase() }
  if (q("type")) { parts.push("message_type = {:ty}"); params.ty = q("type").toUpperCase() }
  if (q("direction")) {
    if (!/^(inbound|outbound)$/.test(q("direction"))) return { error: [400, "direction: inbound or outbound."] }
    parts.push("direction = {:d}"); params.d = q("direction")
  }
  for (const [name, op] of [["since", ">="], ["until", "<"]]) {
    if (!q(name)) continue
    if (!/^\d{4}-\d{2}-\d{2}$/.test(q(name))) return { error: [400, name + ": a date YYYY-MM-DD."] }
    parts.push("created " + op + " {:" + name + "}"); params[name] = q(name) + " 00:00:00.000Z"
  }
  return { staff: s, filter: parts.join(" && "), params }
}

function staffLog(e, staff, r, part, filename, size) {
  try {
    const l = new Record($app.findCollectionByNameOrId("fetch_log"))
    l.load({
      staff: staff.id, message: r ? r.id : "", part, filename, size,
      ip: e.realIP(), user_agent: (e.request.header.get("User-Agent") || "").slice(0, 255),
    })
    $app.save(l)
  } catch (err) {
    $app.logger().error("Staff: logging a fetch failed", "error", String(err))
  }
}

const STAFF_TYPES = { xml: "application/xml", json: "application/json", csv: "text/csv", edi: "application/edifact", txt: "text/plain" }

// Sends one part of a message as it is stored (bytes unchanged).
function staffSend(e, staff, r, part) {
  const file = r.getString(part)
  if (!file) return e.json(404, { status: 404, message: part === "output" ? "This message has no converted file yet." : "This message has no file." })
  const vault = require(`${__hooks}/lib/vault.js`)
  const bytes = vault.readFile(r, part)   // opened: the bytes as they came
  // the name: the original file name for the input; the stored name without PocketBase's random suffix for the output
  const filename = vault.text(r, "filename")
  const name = (part === "input" && filename ? filename : file.replace(/_[a-z0-9]{10}(\.[^.]+)$/, "$1"))
    .replace(/[^A-Za-z0-9._-]/g, "_")
  const ext = (/\.([A-Za-z0-9]+)$/.exec(name) || [])[1] || ""
  const type = (part === "input" && r.getString("content_type")) || STAFF_TYPES[ext.toLowerCase()] || "application/octet-stream"
  const h = e.response.header()
  h.set("Content-Disposition", 'inline; filename="' + name + '"')
  h.set("Cache-Control", "no-store")
  h.set("X-Message-Id", r.id)
  h.set("X-Message-Created", r.getString("created"))
  staffLog(e, staff, r, part, name, bytes.length)
  return e.blob(200, type, bytes)
}

routerAdd("GET", "/api/staff/messages", (e) => {
  const s = staffQuery(e)
  if (s.error) return e.json(s.error[0], { status: s.error[0], message: s.error[1] })
  const limit = Math.min(Math.max(parseInt(e.request.url.query().get("limit") || "50", 10) || 50, 1), 500)
  const rows = $app.findRecordsByFilter("messages", s.filter, "-created", limit, 0, s.params)
  $app.expandRecords(rows, ["partner"], null)
  const items = rows.map((r) => {
    const p = r.expandedOne("partner")
    return {
      id: r.id, created: r.getString("created"), direction: r.getString("direction"), type: r.getString("message_type"),
      partner: p ? p.getString("code") : "", partnerName: p ? p.getString("name") : "", status: r.getString("status"),
      test: r.getBool("test"), filename: require(`${__hooks}/lib/vault.js`).text(r, "filename"), size: r.getInt("size"),
      input: "/api/staff/messages/" + r.id + "/input",
      output: r.getString("output") ? "/api/staff/messages/" + r.id + "/output" : null,
    }
  })
  staffLog(e, s.staff, null, "list", "", items.length)
  return e.json(200, { items })
}, require(`${__hooks}/lib/scopes.js`).require("staff:files"))

routerAdd("GET", "/api/staff/messages/latest", (e) => {
  const s = staffQuery(e)
  if (s.error) return e.json(s.error[0], { status: s.error[0], message: s.error[1] })
  const part = e.request.url.query().get("part") || "input"
  if (!/^(input|output)$/.test(part)) return e.json(400, { status: 400, message: "part: input or output." })
  let r
  try {
    r = $app.findRecordsByFilter("messages", s.filter + " && " + part + " != ''", "-created", 1, 0, s.params)[0]
  } catch (_) {}
  if (!r) return e.json(404, { status: 404, message: "No message matches" + (part === "output" ? " with a converted file." : ".") })
  return staffSend(e, s.staff, r, part)
}, require(`${__hooks}/lib/scopes.js`).require("staff:files"))

routerAdd("GET", "/api/staff/messages/{id}/{part}", (e) => {
  const s = staffQuery(e)
  if (s.error) return e.json(s.error[0], { status: s.error[0], message: s.error[1] })
  const part = e.request.pathValue("part")
  if (!/^(input|output)$/.test(part)) return e.json(400, { status: 400, message: "part: input or output." })
  let r = null
  try { r = $app.findRecordById("messages", e.request.pathValue("id")) } catch (_) {}
  if (!r) return e.json(404, { status: 404, message: "No such message." })
  return staffSend(e, s.staff, r, part)
}, require(`${__hooks}/lib/scopes.js`).require("staff:files"))
