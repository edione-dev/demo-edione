// The app's version, and whether a newer one is published. The user menu (pb_pages/app/_private/nav.ejs) shows it to
// superusers; /app/api/version checks.
//   This copy's version: pb_hooks/data/version.json (in pb_hooks, because a deploy sends only the pb_* folders).
//   The newest version: the same file in the public repository. So raise it there only for a release (CHANGELOG.md).
// The check is one GET to GitHub, at most once a day, when a superuser has a page open (no cron: an instance may sleep).
// It sends nothing about the user or the data; GitHub sees the server's address. UPDATE_CHECK=0 (environment variable)
// turns it off. From the answer only the number is used; the links are fixed here.
const REPO = "https://github.com/edione-dev/demo-edione"
const LATEST = "https://raw.githubusercontent.com/edione-dev/demo-edione/main/pb_hooks/data/version.json"
const LINKS = { changes: REPO + "/blob/main/CHANGELOG.md", update: REPO + "/blob/main/INSTALL.md#a-new-version" }
const KEY = "edione/latest" // in $kv: { version, at (last try), ok }
const HOUR = 3600e3

const valid = (v) => typeof v === "string" && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(v)
// is version a newer than b? (numbers, so 0.10.0 is newer than 0.9.0)
function newer(a, b) {
  if (!valid(a) || !valid(b)) return false
  const x = a.split(".").map(Number), y = b.split(".").map(Number)
  const i = x.findIndex((n, k) => n !== y[k])
  return i >= 0 && x[i] > y[i]
}
// time for a check? After an answer: a day later. After a failed try: an hour later.
const due = (last, now) => !last || !(now - last.at < (last.ok ? 24 : 1) * HOUR)

const enabled = () => process.env.UPDATE_CHECK !== "0"
const current = () => JSON.parse(toString($os.readFile(__hooks + "/data/version.json"))).version

// → { version, latest ("" when this is the newest one, or not known), due (a check is worth it now), links }
function info() {
  const version = current()
  let last = null
  try { last = $kv.get(KEY) } catch (_) {}
  return { version, latest: enabled() && last && newer(last.version, version) ? last.version : "", due: enabled() && due(last, Date.now()), links: LINKS }
}

// asks GitHub when it's time, then → info(). Never throws: without an answer the app shows only its own version.
function check() {
  if (info().due) {
    let last = null
    try { last = $kv.get(KEY) } catch (_) {}
    let version = ""
    try {
      const r = $http.send({ url: LATEST, method: "GET", timeout: 8 })
      if (r.statusCode === 200 && r.json && valid(r.json.version)) version = r.json.version
    } catch (_) {}
    try { $kv.set(KEY, { version: version || (last && last.version) || "", at: Date.now(), ok: !!version }) } catch (_) {}
  }
  return info()
}

module.exports = { newer, due, info, check }
