// Guests of the public demo: anyone who clicks "View the demo" on /app/login. They only look. Off unless the
// environment variable DEMO_GUEST is "1": switch it on only for an instance whose data is made for the public.
//
// A guest is a cookie (app_guest), not an account: it proves nothing and opens nothing by itself. For the record API,
// the admin UI, the MCP server and the hook routes a guest stays an anonymous visitor (but the files of prepared AS2
// examples are open: isGuest() in as2.pb.js). Only the pages under /app know guests, and only what is listed in
// ALLOW: GET, this exact path, these query names. A new page or a new parameter is closed until it is listed here
// (pb_pages/app/+middleware.js asks allowed()).
//
// The cookie's value is the guest's key: random, made at "View the demo". A test message sent to a flow with the
// header X-Demo-Key: <key> belongs to this guest: they see it in Messages, other guests don't. The message keeps only
// the key's hash (messages.guest_key).
//
// What the loaders hide from guests (ctx.data.guest):
//   - messages and AS2 messages without the field "demo" (a superuser sets it in the admin UI), except the guest's own
//     tests; all request headers;
//   - who made or changed something (emails), who is editing, the partners' contacts, the roles;
//   - the UN/CEFACT data: only the names of the messages, no structure, no code lists.
const COOKIE = "app_guest"
const HEADER = "X-Demo-Key"

const LIST = ["direction", "status", "q", "limit", "page"]
const ALLOW = {
  "/app": [],
  "/app/": [],
  "/app/home/": [],
  "/app/messages/": [],
  "/app/messages/api/messages": [...LIST, "partner", "type", "env", "period"],
  "/app/messages/api/message": ["id"],
  "/app/as2/": [],
  "/app/as2/api/messages": LIST,
  "/app/as2/api/message": ["id"],
  "/app/partners/": ["partner", "tab", "flow"],
  "/app/flows/": ["flow"],
  "/app/mappings/": ["id", "tab"],
  "/app/mappings/structures/": ["id", "tab"],
  "/app/mappings/api/mappings": ["id", "version", "versions"],
  "/app/mappings/api/structures": ["id"],
  "/app/mappings/api/sample": ["name"],
}

const enabled = () => process.env.DEMO_GUEST === "1"

// "?a=1&b=2" → ["a", "b"]; a name that can't be decoded stays as it is (and so isn't in any list)
const names = (search) => String(search || "").replace(/^\?/, "").split("&").filter(Boolean).map((part) => {
  const name = part.split("=")[0]
  try { return decodeURIComponent(name.replace(/\+/g, " ")) } catch (_) { return name }
})

// search: the address's query, "?a=1&b=2". → "ok" | "query" (the page is open, a parameter isn't) | "no"
function allowed(method, path, search) {
  if (method === "POST" && path === "/app/logout") return "ok" // "Leave": only deletes the cookies
  if (method !== "GET" || !Object.prototype.hasOwnProperty.call(ALLOW, path)) return "no"
  return names(search).every((n) => ALLOW[path].includes(n)) ? "ok" : "query"
}

// a new key, for the cookie
const newKey = () => $security.randomString(32)
// the hash of a key as messages.guest_key keeps it; "" when it isn't a key (then the guest sees only the examples)
const hashOf = (key) => (/^[A-Za-z0-9]{32}$/.test(String(key || "")) ? $security.sha256(String(key)) : "")
// which messages the guest with this hash sees: the examples and their own, as a PocketBase filter and as SQL
const visible = (hash) => hash
  ? { pb: "(demo = true || guest_key = {:gk})", sql: "([[demo]] = TRUE OR [[guest_key]] = {:gk})", params: { gk: hash } }
  : { pb: "demo = true", sql: "[[demo]] = TRUE", params: {} }
const maySee = (r, hash) => r.getBool("demo") || (!!hash && r.getString("guest_key") === hash)

// A hook route (they don't pass +middleware.js): is this request from a guest? Then show only records with "demo".
function isGuest(e) {
  if (!enabled()) return false
  try { return !!e.request.cookie(COOKIE).value } catch (_) { return false }
}

module.exports = { COOKIE, HEADER, enabled, allowed, isGuest, newKey, hashOf, visible, maySee }
