// A limit for the flows that anyone may call (trigger auth "none": test flows, lib/flows.js): each call saves a
// message, and some cost seconds. Checked before anything is saved or run. Not for roles (they have a token) nor
// superusers.
//   per caller (IP address): counted in memory only ($app.store, shared by all VMs), empty after a restart
//   for all callers together: counted from the saved messages, so it holds after a restart and when a caller
//   changes the address
const MINUTE = 60e3
const DAY = 24 * 3600e3
const LIMITS = {
  caller: { minute: 20, day: 200 },
  all: { minute: 60, day: 1000 },
  bytes: 256 * 1024, // one body
}
const KEY = "flowlimit"

// one more call of `ip` in the counters `all` ({ ip: [minute's start, calls, day's start, calls] }), at the time
// `now` → 0 (allowed, counted) or the seconds to wait. Changes `all`.
function count(all, ip, now) {
  let c = all[ip] || [now, 0, now, 0]
  if (now - c[0] >= MINUTE) { c[0] = now; c[1] = 0 }
  if (now - c[2] >= DAY) { c[2] = now; c[3] = 0 }
  if (c[3] >= LIMITS.caller.day) return Math.ceil((c[2] + DAY - now) / 1000)
  if (c[1] >= LIMITS.caller.minute) return Math.ceil((c[0] + MINUTE - now) / 1000)
  c[1]++
  c[3]++
  all[ip] = c
  // forget callers whose day is over, so that the counters stay small
  if (Object.keys(all).length > 2000) for (const k of Object.keys(all)) if (now - all[k][2] >= DAY) delete all[k]
  return 0
}

// an IPv6 network gives one caller many addresses: count its first half
const callerOf = (ip) => (ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip)

// → null (allowed) or { status, message, wait (seconds) }
function check(e) {
  if (e.auth && e.auth.isSuperuser()) return null
  if (Number(e.request.contentLength) > LIMITS.bytes) return tooBig()
  const busy = (since, max) => $app.countRecords("messages", $dbx.exp(
    "[[flow]] != '' AND [[sender]] = '' AND [[direction]] = 'inbound' AND [[created]] >= {:t}",
    { t: new Date(Date.now() - since).toISOString().replace("T", " ") })) >= max
  if (busy(DAY, LIMITS.all.day)) return { status: 429, wait: 3600, message: "The test flows got enough messages for today. Try again tomorrow." }
  if (busy(MINUTE, LIMITS.all.minute)) return { status: 429, wait: 60, message: "The test flows are busy. Try again in a minute." }
  let wait = 0
  $app.store().setFunc(KEY, (old) => {
    let all = {}
    try { all = JSON.parse(old || "{}") } catch (_) {}
    wait = count(all, callerOf(String(e.realIP())), Date.now())
    return JSON.stringify(all)
  })
  return wait ? { status: 429, wait, message: "Too many test messages: at most " + LIMITS.caller.minute + " a minute and " + LIMITS.caller.day + " a day. Try again in " + wait + " s." } : null
}
const tooBig = () => ({ status: 413, wait: 0, message: "A test message may have at most " + LIMITS.bytes / 1024 + " KB." })

module.exports = { LIMITS, count, check, tooBig }
