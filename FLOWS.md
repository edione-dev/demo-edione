# Flows as code (proposal, 2026-12-04)

**AI first:** the firm's admin, together with their LLM, writes each flow in plain JavaScript. The app gives the
plumbing (routes, auth, the message monitor, mappings, roles) and a few rules. No flow forms, no low-code designer.

Status: three flows run on PH: the AZA echo (`flows/aza/echo.flow.js`), **AZA → Globex PROACT**
(`flows/aza/proact-globex.flow.js`: XML → Globex JSON → POST to Globex (a mock) → Globex's answer as XML back to AZA) and
**AZA order → Globex** (`flows/aza/order-globex.flow.js`, trigger hook: a released order in the `orders` table → Globex).

## 1. Why

- An LLM writes plain JS very well, and it can read, change and test a file. A form-based designer must grow for
  every new case (we saw it: sync answers, two mappings, roles…), and an LLM can't use it well.
- One file = the whole flow: easy to review, to compare (git diff) and to copy for a new partner.
- The app stays small: it keeps only what every flow needs.

## 2. The rules for a flow file: a chain (decided 2026-12-05)

**Transparency first:** a consultant must understand a flow in one minute. So a flow file starts with its chain,
then one example, then the steps as plain functions.

- **Where:** `pb_hooks/flows/<partner>/<name>.flow.js` (small letters, digits, `-`). The flow's **id** is the path
  without `.flow.js`, e.g. `aza/echo`. Not `*.pb.js`: P1 must not load it as a hook; the app loads it.
- **One file per flow, the whole flow in it.** It requires only `lib/flow.js` (the chain, the triggers, the ends).
  No base classes, no shared helpers between flows: when two flows need the same thing, each has its own copy (the
  LLM keeps the copies in step). A class with `extends` was tried on 2026-12-04 and dropped: too much to follow.

```js
const { flow, hook, post } = require("../../lib/flow.js")

module.exports = flow("AZA order → Globex (test)", { partner: "aza", message: "ORDER", test: true })
  .start(hook("orders", ["create", "update"], "status = 'released' && partner.code = 'aza'"), readOrder)
  .map(toGlobexOrder)
  .end(post({ test: "mock:globex-orders", live: "https://api.globex.example/orders", credentials: "globex" }))
  .tests(tests)

// an example: ORDER (our record) → GLOBEX_ORDER (what Globex gets). The same constants are the tests' data.
// the steps: function readOrder(order, ctx) {…}, function toGlobexOrder(order) {…}, function toGlobexItem(line) {…}
// function tests() { return [ … ] }
```

| Part | Required | Without it | What |
|---|---|---|---|
| `flow(name, info)` | **yes** | – | `info`: `partner` (a partner's code), `message` (the monitor's type), `test` (`true`: a test flow) |
| `.start(trigger, read)` | **yes** (the trigger) | `read`: the body (http) or the record (hook), as it is | `trigger`: `http(…)` or `hook(…)` (below). `read(input, ctx)` checks what came in → what `map` gets |
| `.map(fn)` | no | the input as it is | `fn(input, ctx)` → the output (text, or an object = JSON); saved as the message's **output**. Or `mapping("<name>", { version: n })`: a mapping of the Mappings page (below) |
| `.validate(rules)` | no | no check | checks the output before the End: `"xrechnung"`, `"en16931"` or `"peppol-order"` (the official Schematron rules, `lib/schematron.js`), or a function `fn(output, ctx)` that calls `ctx.reject(…)`. An error → **422** with the rules that failed: an invalid document is never sent |
| `.end(send, answer)` | **yes** (`send`) | `answer`: what `send` returned | `send`: `post({ test, live, credentials })` to a system, or `reply({ contentType })` to answer the caller with the output. `answer(res, ctx)` turns the system's answer into the caller's answer `{ status, contentType, body }` |
| `.error(fn)` | no | JSON `{ status, message, id }` | `fn(err, ctx)` → the caller's answer when a step throws |
| `.tests(fn)` | no, but please | no tests | below |

**Steps are plain functions** (`function name(input, ctx)`), below the chain, with clear names in business words
(`readOrder`, `toGlobexOrder`). The flow's column links each one to its line in the debugger. In a mapping, write simple
fields one per line (`orderNumber: order.number`), and a separate small function only where there is real logic.

**The mapper: a function or a mapping (the consultant chooses, 2026-12-05).** Words: a *mapping* is the rules
from one format to another (SAP Integration Advisor calls it a MAG); the *Mappings page* (`/app/mappings`, called
Converter until 2026-12-05) edits and runs them; a *MIG* (one partner's use of a format) is not built yet.
A plain function in the file is best for small reshapes (JSON ↔ JSON, PROACT → Globex). For EDIFACT, a mapping made on the Mappings page
(`/app/mappings`: rule tables, the XSD tree, versions with notes) can be the mapper:

```js
.map(mapping("Sample: order.xml to ORDERS D.96A", { version: 1 }))   // source text (XML/JSON) → EDIFACT text
```

- The rules live in the database (Mappings page), not in the file. So the **version is pinned in the flow**: the
  file says exactly what runs, and a new version goes live only when the flow names it (a missing version is an
  error). Options: `syntax` (UNOA/UNOB/UNOC, default UNOC), `envelope` (UNB/UNZ), `newlines`.
- Bad input or a failing rule → **422** with the mapping's errors.
- The flow's column shows the Map step as `mapping · <name> v<n>`, linked to it on the Mappings page.
- The mapping is in the database, so it runs only on the instance; the conversion is `async`. So the
  flow's tests run in the flow's column (Partners page); `node tests/flows.cjs` skips them (`~ … skipped`). Tests run with a fixed
  date (2026-01-01), so a rule using `runDate` gives the same output every day.
- A step that waits (a promise) makes the run wait; flows without one stay synchronous (the debugger's dry run
  needs that).
- Examples: `flows/aza/order-edifact.flow.js` (XML → EDIFACT); `flows/aza/o2c-1-orders`, `o2c-2-desadv` and
  `o2c-3-invoic` (EDIFACT → XML): order to cash, one story with the same order number. Their mappings come from
  `samples/*-mapping.json`, added by the migration `1798900000`; `node tests/o2c.cjs` checks them on the computer.

**The validate step (2026-12-06).** The rules check each **document**, not the mapping: a mapping that passed its
tests can still make an invalid invoice from other data (totals, codes, a missing field). So every outbound
e-invoice is checked before it is sent (decided by the user, `converter.md` section 24):

```js
.map(mapping("Invoice JSON to XRechnung (UBL)", { version: 2 }))
.validate("xrechnung")                       // EN 16931 (CEN) + XRechnung (KoSIT)
.end(post({ … }))
```

- Errors (flag fatal/error) → **422** `validation xrechnung: 2 errors: BR-CL-14: …; BR-CL-23: …`; the message is
  **failed**, its **output** (the invalid document) is kept in the monitor. Warnings are only logged.
- Runs only on the instance (a Worker with the Rust program `schematron.pb.wasm`): `node tests/flows.cjs` skips its tests. Time on P1:
  ~2-2.5 s for xrechnung (4 calls), ~0.7 s for peppol-order.
- A rule set name that doesn't exist → the flow is refused.
- Example: `flows/aza/invoice-xrechnung.flow.js`.

**The flow is checked.** The app refuses a flow (404/500 at its URL, an error in the flow's column, ✗ in
`node tests/flows.cjs`), with a message that says what's wrong, when: the file doesn't export a chain; the name, the
partner, the trigger or the end is missing; http's method isn't POST / PUT; http's path isn't the file's path;
`auth: "none"` without `test: true`; hook's table is `messages` or its events aren't create / update; a step isn't a
function; `mapping()` without a pinned version.

**Triggers:** `http` and `hook` are built; the others are the plan.

```js
http("POST", "/api/flows/aza/proact-globex", { auth: "AZA" })
hook("orders", ["create", "update"], "status = 'released' && partner.code = 'aza'")
// plan: as2({ from: "AZA-AS2", to: "ACME-TEST" }), every("*/10 * * * *", { from: "sftp", credentials: "aza-sftp", path: "/out/*.xml" })
```

- **`http(method, path, { auth })`**: a partner (or our ERP) calls us. `method`: POST or PUT. `path`: written in
  the file so a reader sees it; it must be the file's path (`flows/aza/proact-globex.flow.js` →
  `/api/flows/aza/proact-globex`). `auth`: `"none"` (test flows only) or a **role's name** (Roles page): the caller
  sends one of its tokens. `read` gets `{ body (text), contentType, headers, method }`.
  With `"none"` the calls are limited (`pb_hooks/lib/limit.js`): 20 a minute and 200 a day for one caller, 60 a minute and
  1000 a day for all together (429 with `Retry-After`), 256 KB for one body (413). A role's calls aren't limited.
- **`hook(table, events, filter)`** (built 2026-12-05): a record is created or updated, e.g. the ERP writes an
  order through the record API. No path, no auth: the platform starts the flow.
  - `filter` (optional, PocketBase syntax, like in the admin UI): the **database** checks it on the saved record.
  - `read` gets the record as plain JSON (as the API shows it); `ctx.trigger` is `"hook"`.
  - **Once per record:** after a delivered message for this flow and record, saving the record again sends
    nothing. A failed one is tried again at the next save (later: a Retry button in the monitor).
  - It runs after the save, so a failing flow never blocks or undoes the save. But the save's request waits for
    the flow (e.g. Globex's answer): fine for now; later it may run in the background.
  - There is no caller: the answer is only logged; the message (outbound) keeps input, output, Globex's response and
    the status. A 4xx/5xx from the End marks it failed.
  - Not on `messages` (a flow saves messages: it would start itself). `delete`: not built.
  - Tests: `{ name, record: {…}, answer: {…} }` instead of `request`.
- **`as2`** (plan): an AS2 message from the partner's AS2 id to ours. The platform decrypts, checks the signature
  and sends the MDN; `read` gets the payload.
- **`every`** (plan): files fetched on a schedule (cron syntax) from SFTP or an HTTP GET, with credentials by name.
  One file = one message; the platform remembers what it fetched (no file twice).

**Ends:** `post({ test, live, credentials })` sends the output to a system: the `test` URL while the flow is a test
(a `mock:` URL: nothing leaves the instance), else `live`; `credentials` is a NAME. It returns the system's answer
`{ status, contentType, body }`. `reply({ contentType })` answers the caller with the output itself (the echo).

**Who writes which logic.** The **platform** (`lib/flow.js`, `lib/flows.js`) does the plumbing: tokens, AS2
signatures, fetching files, saving the message for the monitor, mocks. It is the same for every flow, and a mistake
there is a security hole, so it lives in one place, written and tested once. The **flow** writes everything else,
in its own functions. To refuse a message, a step calls `ctx.reject(400, "why")`.

**What the steps get as `ctx`:**
- `ctx.messageId`, `ctx.test` (a test flow), `ctx.role` (the caller's role, "" with auth none), `ctx.trigger`.
- `ctx.log(text)`: a line in the P1 logs, with the flow and the message.
- `ctx.reject(status, text)`: throws; the caller gets that status (through `error`).
- `ctx.xml(text)`: reads XML (`lib/xml.js`; no DOCTYPE) → the root element: `el.name`, `el.attr(n)`,
  `el.child(n)`, `el.children(n)`, `el.text()`, `el.value(n)`. `ctx.xml.escape(v)` for writing XML.
- `ctx.http.post(url, body, opts)` (and `put`, `get`) → `{ status, contentType, body }`, for a flow that needs more
  than `post()`. Only `https://` URLs. **`mock:<name>`** URLs are answered by `pb_hooks/lib/mocks/<name>.js`. The
  last answer is the message's **response** in the monitor.
- `ctx.convert(mapping, text, { version })` → a promise of the EDIFACT text: what `mapping()` calls, for a step
  that needs more around it (e.g. pick the mapping by the message).
- `ctx.validate(rules, text)` → a promise of `{ valid, errors, warnings, … }`: what `.validate("<set>")` calls
  (errors → 422), for a step that picks the rule set itself.
- Next: `ctx.wasm`, credentials (the table isn't built: a live call with `credentials` fails until then).

**Tests** (`.tests(tests)`), run by `node tests/flows.cjs` and in the flow's column (Partners page):
- the whole flow: `{ name, request: { body }, answer: { status, body } }` (or `record:` for a hook) → start → map →
  end (mock: URLs only) → the answer is compared (only the keys you give; a body object is compared as JSON);
- one step: `{ name, step: toGlobexOrder, input, output }`: any of the flow's functions.
Use the example constants at the top of the file (`ORDER`, `GLOBEX_ORDER`): the example is the documentation and the test.

**No secrets in a flow file.** Never a password, API key, token, certificate key or client secret: the file is in
git, and the LLM reads it. Secrets live in the encrypted credentials table (to be built); a flow names them only
(`credentials: "globex"`). A check before deploy (`node tests/flows.cjs`) should refuse a file that looks like it holds
one (later).

## 3. What the app does (`pb_hooks/lib/flows.js`)

For one call: load the flow (and refuse it if it's broken) → the method and the auth (the trigger) →
save the message (**input**, status received, `messages.flow` = the id) → `read` → `map` (saved as the
**output**) → `validate` → `end` (the last `ctx.http` answer is saved as the **response**, with its status) → the caller gets
what `answer` (or `end`) returned (nothing → 202 + the message id). The message is **delivered**, or **failed** when the End
answered 4xx / 5xx ("The End answered 422."). A step throws → `error` gives the answer, the message is **failed**
with the error text. Every answer has the header `X-Flow-Message: <messages id>`. The monitor shows it all.

**Stored encrypted, kept 30 days** (2026-12-11, `pb_hooks/lib/vault.js`, `pb_hooks/vault.pb.js`): the files (input,
output, response; an AS2 payload) and the free text (file name, error, headers, AS2 subject; in `orders` the lines and
`store_gln`) are encrypted with AES-256-GCM and the secret `DATA_KEY` (32 characters, PH dashboard). What the app
searches or keeps unique on stays plain (ids, status, dates, `external_id`, the AS2 Message-ID, `orders.number`), so
the monitor's search finds the reference and the id, not words in a file name or error. A flow sees everything
opened. Cron `vault_purge` deletes messages, AS2 messages, orders and `fetch_log` older than 30 days; cron
`vault_fix` seals anything still plain (older records, a file uploaded in the admin UI).

## 4. The UI

A flow is shown on the **Partners page**, in **column 3** (`/app/partners/?partner=<id>&tab=flows&flow=<partner>/<name>`;
the separate Flows page of 2026-12-04 was folded into it on 2026-12-06, `/app/flows/?flow=…` redirects there). It
shows the flow read-only, from the chain itself: the four steps
(green = the flow's own function, a link to its line in the debugger; grey = the default), the connectors (start,
auth, end, credentials), the tests (run by the browser once the column is shown, through `/app/partners/api/tests`: a mapping or validate test takes seconds) and the last messages. "Open in the debugger" opens the file at
its chain. No Mermaid or other descriptor file: a second file would soon disagree with the code. The Roles page and
the monitor stay as they are.

## 5. How an admin changes a flow

1. Ask the LLM: "make a flow: AZA posts PROACT XML, convert it to Globex's JSON, post it to Globex, give Globex's answer
   back". It writes the file and its tests, following this page.
2. `node tests/flows.cjs` on the computer.
3. `ph deploy --restart` (P1 keeps loaded files in memory until a restart).
4. Watch the first messages in the monitor.

## 6. Limits and open points

- The flow code runs with **full rights** in the instance (like any hook). Fine with one firm per instance
  (demo.edione.dev); not for strangers sharing one.
- Every change needs a deploy with restart.
- **Debugging:** the hooks debugger shows the flow files; breakpoints go in the flow's functions.
- The old form-based flows (partner profiles, endpoints, the flow forms, `/api/in/…`) were deleted on 2026-12-05
  (migration 1797800000): flows are only code now.
- Next steps: the credentials table (for live calls), real AZA / Globex samples, the
  other triggers (`as2`, `every`).
