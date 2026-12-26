// AZA order (XML) → EDIFACT ORDERS D.96A, answered to the caller. The mapper is the Mappings page's mapping
// "Sample: order.xml to ORDERS D.96A", version 1 (its rules are on the Mappings page, not in this file).
// A test flow: it shows mapping() in a chain. How flows are written: FLOWS.md.
const { flow, http, mapping, reply } = require("../../lib/flow.js")

module.exports = flow("AZA order → EDIFACT (test)", { partner: "aza", message: "ORDERS", test: true })
  .start(http("POST", "/api/flows/aza/order-edifact", { auth: "none" }))
  .map(mapping("Sample: order.xml to ORDERS D.96A", { version: 1 }))
  .end(reply({ contentType: "application/edifact" }))
  .tests(tests)

// ---- an example: the order AZA sends → the EDIFACT it gets back ----

const ORDER = `<?xml version="1.0" encoding="UTF-8"?>
<Order>
  <Number>PO-4711</Number>
  <Date>2026-11-14</Date>
  <Currency>EUR</Currency>
  <Buyer>4012345000009</Buyer>
  <Supplier>4098765000006</Supplier>
  <Delivery>4012345000016</Delivery>
  <Lines>
    <Line number="1"><Item>4000862141404</Item><Quantity unit="PCE">10</Quantity><Price>12.50</Price></Line>
    <Line number="2"><Item>4000862141411</Item><Quantity unit="PCE">3</Quantity><Price>7.25</Price></Line>
  </Lines>
</Order>`
const EDIFACT = [
  "UNH+1+ORDERS:D:96A:UN'",
  "BGM+220+PO-4711+9'",
  "DTM+137:20261114:102'",
  "NAD+BY+4012345000009::9'",
  "NAD+SU+4098765000006::9'",
  "NAD+DP+4012345000016::9'",
  "CUX+2:EUR:9'",
  "LIN+1++4000862141404:EN'",
  "QTY+21:10:PCE'",
  "PRI+AAA:12.5'",
  "LIN+2++4000862141411:EN'",
  "QTY+21:3:PCE'",
  "PRI+AAA:7.25'",
  "UNS+S'",
  "CNT+2:2'",
  "UNT+16+1'",
].join("\n") + "\n"

// ---- tests (the Partners page; node tests/flows.cjs skips them: a mapping runs only on the instance) ----

function tests() {
  return [
    { name: "the example order → EDIFACT ORDERS", request: { body: ORDER, contentType: "application/xml" }, answer: { status: 200, body: EDIFACT } },
    { name: "neither XML nor JSON → 422 with the mapping's error", request: { body: "hello" }, answer: { status: 422 } },
  ]
}
