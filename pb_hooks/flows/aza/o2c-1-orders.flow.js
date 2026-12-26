// Order to cash, step 1: ORDERS (EDIFACT D.96A) → XML, answered to the caller. The buyer's order, PO-4711: 10 and 3 pieces.
// The three steps (o2c-1-orders, o2c-2-desadv, o2c-3-invoic) tell one story, with the same order number. In real life
// such messages come over AS2; here a plain HTTP call is enough to try them. All data is made up, and one partner (AZA)
// stands for both sides. The mapper is the Mappings page's mapping "Sample: order.edi to order.xml", version 1.
// How flows are written: FLOWS.md.
const { flow, http, mapping, reply } = require("../../lib/flow.js")

module.exports = flow("Order to cash 1: ORDERS → XML (test)", { partner: "aza", message: "ORDERS", test: true })
  .start(http("POST", "/api/flows/aza/o2c-1-orders", { auth: "none" }))
  .map(mapping("Sample: order.edi to order.xml", { version: 1 }))
  .end(reply({ contentType: "application/xml" }))
  .tests(tests)

// ---- the example: samples/order.edi → XML ----

const EDIFACT = `UNA:+.? '
UNB+UNOC:3+4012345000009:14+4098765000006:14+261114:1200+1'
UNH+1+ORDERS:D:96A:UN'
BGM+220+PO-4711+9'
DTM+137:20261114:102'
NAD+BY+4012345000009::9'
NAD+SU+4098765000006::9'
NAD+DP+4012345000016::9'
CUX+2:EUR:9'
LIN+1++4000862141404:EN'
QTY+21:10:PCE'
PRI+AAA:12.5'
LIN+2++4000862141411:EN'
QTY+21:3:PCE'
PRI+AAA:7.25'
UNS+S'
CNT+2:2'
UNT+16+1'
UNZ+1+1'
`
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<Order>
  <Number>PO-4711</Number>
  <Date>2026-11-14</Date>
  <Currency>EUR</Currency>
  <Buyer>4012345000009</Buyer>
  <Supplier>4098765000006</Supplier>
  <Delivery>4012345000016</Delivery>
  <Lines>
    <Line number="1">
      <Item>4000862141404</Item>
      <Quantity unit="PCE">10</Quantity>
      <Price>12.5</Price>
    </Line>
    <Line number="2">
      <Item>4000862141411</Item>
      <Quantity unit="PCE">3</Quantity>
      <Price>7.25</Price>
    </Line>
  </Lines>
</Order>
`

// ---- tests (the Partners page; node tests/flows.cjs skips them: a mapping runs only on the instance) ----

function tests() {
  return [
    { name: "the example ORDERS → XML", request: { body: EDIFACT, contentType: "application/edifact" }, answer: { status: 200, contentType: "application/xml", body: XML } },
    { name: "another message type → 422", request: { body: EDIFACT.replace("+ORDERS:", "+INVOIC:"), contentType: "application/edifact" }, answer: { status: 422 } },
  ]
}
