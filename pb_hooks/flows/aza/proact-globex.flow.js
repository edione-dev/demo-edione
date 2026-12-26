// AZA → Globex, PROACT (stock report). Synchronous: AZA posts its PROACT as XML, we send it to Globex as JSON, and AZA
// gets Globex's answer as XML in the same call. Errors go back to AZA as XML too.
// The formats are MADE UP (2026-12-04); while in test, Globex is the built-in mock (lib/mocks/globex.js).
// How flows are written: FLOWS.md.
const { flow, http, post } = require("../../lib/flow.js")

module.exports = flow("AZA → Globex PROACT (test)", { partner: "aza", message: "PROACT", test: true })
  .start(http("POST", "/api/flows/aza/proact-globex", { auth: "none" }), readProact)   // later: auth "AZA" (Roles page)
  .map(toGlobexReport)
  .end(post({ test: "mock:globex", live: "https://api.globex.example/proact", credentials: "globex" }), toAzaAnswer)
  .error(toAzaError)
  .tests(tests)

// ---- an example: AZA's PROACT → what Globex gets → what AZA gets back ----

const PROACT = `<Proact number="PA-2026-0042" date="2026-12-04">
  <Supplier gln="4012345000009">AZA Group</Supplier>
  <Location gln="4045678000001">Globex Store 123</Location>
  <Item ean="4006381333931"><Quantity type="stock" unit="PCE">120</Quantity><Quantity type="ordered">30</Quantity></Item>
  <Item ean="4006381333948"><Quantity type="stock" unit="PCE">0</Quantity><Quantity type="sold">7</Quantity></Item>
</Proact>`
const GLOBEX_REPORT = {
  reportId: "PA-2026-0042", reportDate: "2026-12-04", supplierGln: "4012345000009", storeGln: "4045678000001",
  lines: [
    { ean: "4006381333931", unit: "PCE", stock: 120, onOrder: 30 },
    { ean: "4006381333948", unit: "PCE", stock: 0, onOrder: 0 },
  ],
}
const AZA_ANSWER = '<?xml version="1.0" encoding="UTF-8"?><ProactResponse status="accepted" reference="Globex-PA20260042-2" lines="2"/>'

// ---- the steps ----

// START: the body must be a <Proact> XML document
function readProact(req, ctx) {
  let doc = null
  try { doc = ctx.xml(req.body) } catch (err) { ctx.reject(400, "The body isn't valid XML: " + err.message) }
  if (doc.name !== "Proact") ctx.reject(400, "Expected a <Proact> document, got <" + doc.name + ">")
  return doc
}

// MAP: AZA's PROACT → Globex's stock report
function toGlobexReport(doc) {
  return {
    reportId: doc.attr("number"),
    reportDate: doc.attr("date"),
    supplierGln: doc.child("Supplier") ? doc.child("Supplier").attr("gln") : "",
    storeGln: doc.child("Location") ? doc.child("Location").attr("gln") : "",
    lines: doc.children("Item").map(toGlobexLine),
  }
}

// one <Item> → one Globex line. The quantities Globex wants: AZA's type → Globex's field (others are left out)
const QTY = { stock: "stock", ordered: "onOrder" }
function toGlobexLine(item) {
  const line = { ean: item.attr("ean"), unit: "PCE", stock: 0, onOrder: 0 }
  for (const q of item.children("Quantity")) {
    const field = QTY[q.attr("type")]
    if (!field) continue
    line[field] = Number(q.text())
    if (q.attr("unit")) line.unit = q.attr("unit")
  }
  return line
}

// END: post() sends the report to Globex. Then Globex's JSON answer → AZA's XML answer, with Globex's status:
//   201 { status, reference, lines } → <ProactResponse status="accepted" reference="…" lines="n"/>
//   4xx { status, errors: [...] }     → <ProactResponse status="rejected"><Error>…</Error>…</ProactResponse>
function toAzaAnswer(res, ctx) {
  let r = {}
  try { r = JSON.parse(res.body) } catch (_) { r = { status: "error", errors: ["Globex's answer isn't JSON"] } }
  return { status: res.status, contentType: "application/xml", body: proactResponse(r.status || "unknown", r, ctx) }
}

// ERROR: AZA gets the error as XML too: <ProactResponse status="error"><Error>…</Error></ProactResponse>
function toAzaError(err, ctx) {
  return { status: err.status || 500, contentType: "application/xml", body: proactResponse("error", { errors: [err.message] }, ctx) }
}

// <ProactResponse status reference? lines?>[<Error>…</Error>…]</ProactResponse>
function proactResponse(status, r, ctx) {
  const e = ctx.xml.escape
  const attrs = `status="${e(status)}"` + (r.reference ? ` reference="${e(r.reference)}"` : "") + (r.lines ? ` lines="${e(r.lines)}"` : "")
  const errors = (r.errors || []).map((x) => `<Error>${e(x)}</Error>`).join("")
  return '<?xml version="1.0" encoding="UTF-8"?>' + (errors ? `<ProactResponse ${attrs}>${errors}</ProactResponse>` : `<ProactResponse ${attrs}/>`)
}

// ---- tests (node tests/flows.cjs and the Partners page) ----

function tests() {
  const xml = '<?xml version="1.0" encoding="UTF-8"?>'
  return [
    { name: "MAP: the example PROACT → Globex's report", step: toGlobexReport, input: require("../../lib/xml.js").parse(PROACT), output: GLOBEX_REPORT },
    { name: "the whole flow: Globex accepts → AZA gets an XML receipt", request: { body: PROACT }, answer: { status: 201, body: AZA_ANSWER } },
    {
      name: "the whole flow: a bad EAN → Globex refuses → AZA gets the errors",
      request: { body: '<Proact number="PA-1" date="2026-12-04"><Location gln="4045678000001"/><Item ean="12"><Quantity type="stock">5</Quantity></Item></Proact>' },
      answer: { status: 422, body: xml + '<ProactResponse status="rejected"><Error>lines[0].ean must be an EAN (8 or 13 digits)</Error></ProactResponse>' },
    },
    {
      name: "the whole flow: not a <Proact> → 400 as XML",
      request: { body: "<Order/>" },
      answer: { status: 400, body: xml + '<ProactResponse status="error"><Error>Expected a &lt;Proact&gt; document, got &lt;Order&gt;</Error></ProactResponse>' },
    },
  ]
}
