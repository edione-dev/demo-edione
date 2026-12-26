// Order to cash, step 3: INVOIC (EDIFACT D.96A) → XML, answered to the caller. The supplier's invoice for PO-4711: it bills the 8 pieces that were sent.
// The three steps (o2c-1-orders, o2c-2-desadv, o2c-3-invoic) tell one story, with the same order number. In real life
// such messages come over AS2; here a plain HTTP call is enough to try them. All data is made up, and one partner (AZA)
// stands for both sides. The mapper is the Mappings page's mapping "Sample: invoic.edi to invoice.xml", version 1.
// How flows are written: FLOWS.md.
const { flow, http, mapping, reply } = require("../../lib/flow.js")

module.exports = flow("Order to cash 3: INVOIC → XML (test)", { partner: "aza", message: "INVOIC", test: true })
  .start(http("POST", "/api/flows/aza/o2c-3-invoic", { auth: "none" }))
  .map(mapping("Sample: invoic.edi to invoice.xml", { version: 1 }))
  .end(reply({ contentType: "application/xml" }))
  .tests(tests)

// ---- the example: samples/invoic.edi → XML ----

const EDIFACT = `UNA:+.? '
UNB+UNOC:3+4098765000006:14+4012345000009:14+261120:1500+3'
UNH+1+INVOIC:D:96A:UN'
BGM+380+INV-2026-042+9'
DTM+137:20261120:102'
RFF+ON:PO-4711'
RFF+AAK:DN-0815'
NAD+BY+4012345000009::9'
NAD+SU+4098765000006::9'
TAX+7+VAT+++:::19+S'
CUX+2:EUR:4'
LIN+1++4000862141404:EN'
QTY+47:8:PCE'
MOA+203:100'
PRI+AAA:12.5'
LIN+2++4000862141411:EN'
QTY+47:3:PCE'
MOA+203:21.75'
PRI+AAA:7.25'
UNS+S'
CNT+2:2'
MOA+125:121.75'
MOA+124:23.13'
MOA+77:144.88'
UNT+23+1'
UNZ+1+3'
`
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice>
  <Number>INV-2026-042</Number>
  <Date>2026-11-20</Date>
  <Order>PO-4711</Order>
  <Despatch>DN-0815</Despatch>
  <Buyer>4012345000009</Buyer>
  <Supplier>4098765000006</Supplier>
  <Currency>EUR</Currency>
  <Lines>
    <Line number="1">
      <Item>4000862141404</Item>
      <Quantity unit="PCE">8</Quantity>
      <Price>12.5</Price>
      <Amount>100</Amount>
    </Line>
    <Line number="2">
      <Item>4000862141411</Item>
      <Quantity unit="PCE">3</Quantity>
      <Price>7.25</Price>
      <Amount>21.75</Amount>
    </Line>
  </Lines>
  <Totals>
    <Net>121.75</Net>
    <VatRate>19</VatRate>
    <Vat>23.13</Vat>
    <Gross>144.88</Gross>
  </Totals>
</Invoice>
`

// ---- tests (the Partners page; node tests/flows.cjs skips them: a mapping runs only on the instance) ----

function tests() {
  return [
    { name: "the example INVOIC → XML", request: { body: EDIFACT, contentType: "application/edifact" }, answer: { status: 200, contentType: "application/xml", body: XML } },
    { name: "another message type → 422", request: { body: EDIFACT.replace("+INVOIC:", "+ORDERS:"), contentType: "application/edifact" }, answer: { status: 422 } },
  ]
}
