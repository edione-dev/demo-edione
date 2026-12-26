// Order to cash, step 2: DESADV (EDIFACT D.96A) → XML, answered to the caller. The supplier's despatch advice for PO-4711: one package, only 8 of the 10 pieces.
// The three steps (o2c-1-orders, o2c-2-desadv, o2c-3-invoic) tell one story, with the same order number. In real life
// such messages come over AS2; here a plain HTTP call is enough to try them. All data is made up, and one partner (AZA)
// stands for both sides. The mapper is the Mappings page's mapping "Sample: desadv.edi to despatch.xml", version 1.
// How flows are written: FLOWS.md.
const { flow, http, mapping, reply } = require("../../lib/flow.js")

module.exports = flow("Order to cash 2: DESADV → XML (test)", { partner: "aza", message: "DESADV", test: true })
  .start(http("POST", "/api/flows/aza/o2c-2-desadv", { auth: "none" }))
  .map(mapping("Sample: desadv.edi to despatch.xml", { version: 1 }))
  .end(reply({ contentType: "application/xml" }))
  .tests(tests)

// ---- the example: samples/desadv.edi → XML ----

const EDIFACT = `UNA:+.? '
UNB+UNOC:3+4098765000006:14+4012345000009:14+261117:0900+2'
UNH+1+DESADV:D:96A:UN'
BGM+351+DN-0815+9'
DTM+137:20261117:102'
RFF+ON:PO-4711'
NAD+BY+4012345000009::9'
NAD+SU+4098765000006::9'
NAD+DP+4012345000016::9'
CPS+1'
CPS+2+1+3'
PAC+1'
PCI+33E'
GIN+BJ+340987650000000011'
LIN+1++4000862141404:EN'
QTY+12:8:PCE'
LIN+2++4000862141411:EN'
QTY+12:3:PCE'
CNT+2:2'
UNT+18+1'
UNZ+1+2'
`
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<Despatch>
  <Number>DN-0815</Number>
  <Date>2026-11-17</Date>
  <Order>PO-4711</Order>
  <Buyer>4012345000009</Buyer>
  <Supplier>4098765000006</Supplier>
  <Delivery>4012345000016</Delivery>
  <Packages>
    <Package>
      <Sscc>340987650000000011</Sscc>
      <Line number="1">
        <Item>4000862141404</Item>
        <Quantity unit="PCE">8</Quantity>
      </Line>
      <Line number="2">
        <Item>4000862141411</Item>
        <Quantity unit="PCE">3</Quantity>
      </Line>
    </Package>
  </Packages>
</Despatch>
`

// ---- tests (the Partners page; node tests/flows.cjs skips them: a mapping runs only on the instance) ----

function tests() {
  return [
    { name: "the example DESADV → XML", request: { body: EDIFACT, contentType: "application/edifact" }, answer: { status: 200, contentType: "application/xml", body: XML } },
    { name: "another message type → 422", request: { body: EDIFACT.replace("+DESADV:", "+ORDERS:"), contentType: "application/edifact" }, answer: { status: 422 } },
  ]
}
