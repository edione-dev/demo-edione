// Our invoice (JSON) → XRechnung (UBL Invoice), checked with the official rules, answered to the caller.
// The mapper is the Mappings page's mapping "Invoice JSON to XRechnung (UBL)", version 2. The validate step runs
// the EN 16931 (CEN) and XRechnung (KoSIT) rules on its output: an invalid invoice is never sent (422 with the
// rules that failed). A test flow: it shows .validate() in a chain. How flows are written: FLOWS.md.
const { flow, http, mapping, reply } = require("../../lib/flow.js")

module.exports = flow("Invoice → XRechnung, validated (test)", { partner: "aza", message: "INVOICE", test: true })
  .start(http("POST", "/api/flows/aza/invoice-xrechnung", { auth: "none" }))
  .map(mapping("Invoice JSON to XRechnung (UBL)", { version: 2 }))
  .validate("xrechnung")
  .end(reply({ contentType: "application/xml" }))
  .tests(tests)

// ---- an example: our invoice (the mapping's sample, invoice.json on the Mappings page) ----

const INVOICE = {
  number: "RE-2026-0815",
  date: "2026-12-01",
  dueDate: "2026-12-31",
  deliveryDate: "2026-11-28",
  currency: "EUR",
  leitwegId: "04011000-1234512345-06",
  orderNumber: "PO-4711",
  vatRate: 19,
  seller: {
    name: "Muster Software GmbH",
    vatId: "DE123456789",
    email: "rechnung@muster-software.example",
    street: "Hauptstraße 1",
    city: "Berlin",
    zip: "10115",
    country: "DE",
    iban: "DE02120300000000202051",
    contact: { name: "Anna Beispiel", phone: "+49 30 1234567", email: "anna.beispiel@muster-software.example" },
  },
  buyer: {
    name: "Stadtverwaltung Musterstadt",
    email: "einkauf@musterstadt.example",
    street: "Rathausplatz 2",
    city: "Musterstadt",
    zip: "12345",
    country: "DE",
  },
  paymentTerms: "Zahlbar innerhalb von 30 Tagen ohne Abzug.",
  lines: [
    { number: 1, description: "Software licence, 12 months", quantity: 5, unit: "C62", price: 120.0 },
    { number: 2, description: "Installation support", quantity: 4, unit: "HUR", price: 95.0 },
  ],
}

// the same invoice with values the mapping accepts but the rules don't: a country and a unit that aren't in the
// official code lists (BR-CL-14, BR-CL-23)
const BAD_CODES = Object.assign({}, INVOICE, {
  buyer: Object.assign({}, INVOICE.buyer, { country: "ZZ" }),
  lines: [Object.assign({}, INVOICE.lines[0], { unit: "XXX" }), INVOICE.lines[1]],
})

// ---- tests (the Partners page; node tests/flows.cjs skips them: the mapping and the rules run only on the instance) ----

function tests() {
  return [
    { name: "the example invoice → a valid XRechnung", request: { body: INVOICE, contentType: "application/json" }, answer: { status: 200, contentType: "application/xml" } },
    { name: "codes outside the code lists → 422, not sent", request: { body: BAD_CODES, contentType: "application/json" }, answer: { status: 422 } },
  ]
}
