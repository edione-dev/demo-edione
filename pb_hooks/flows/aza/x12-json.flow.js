// X12 → JSON (test): a partner posts an X12 interchange, it comes back as JSON, in the same call. No mapping.
// The reader knows only the X12 **syntax**: the delimiters (taken from the ISA segment), the envelopes (ISA/IEA,
// GS/GE, ST/SE) and their control counts. It has no X12 dictionary (no element names, no code meanings, no loops):
// those are ASC X12's copyright (converter.md, "X12"). So the JSON is positional: { id: "BCT", BCT01: "RC", … },
// in the order of the message; values stay text; a composite element (with the component separator) is an array.
// A flow for one partner then names the fields it needs in its own map step (orderNumber: beg.BEG03), from the
// partner's implementation guide. Keys are BCT01, not "01": JS would put number-like keys ("10") first.
// How flows are written: FLOWS.md.
const { flow, http, reply } = require("../../lib/flow.js")

module.exports = flow("X12 → JSON (test)", { partner: "aza", message: "X12", test: true })
  .start(http("POST", "/api/flows/aza/x12-json", { auth: "none" }), readX12)
  .map(toJson)
  .end(reply({ contentType: "application/json" }))
  .tests(tests)

// ---- an example: a price catalog (832) → its JSON ----

const X12 = `ISA*00*          *00*          *ZZ*SENDER         *12*RECEIVER       *231014*1243*U*00401*000000001*0*P*>~
GS*IN*APP SENDER*APP RECEIVER*20231014*1243*0001*X*004010~
ST*832*0001~
BCT*RC*CATALOG1*10*******00~
DTM*043*20231114~
N1*SE*SELLINGPARTY*92*1234~
LIN**BP*MATERIAL1~
DTM*043*20231114~
PID*F****DESCRIPTION~
CTP*RS*SLP*100.00*1*UN~
CUR*SE*USD~
LIN**BP*MATERIAL2~
DTM*043*20231114~
PID*F****DESCRIPTION~
CTP*RS*SLP*120.00*1*UN~
CUR*SE*USD~
CTT*2~
SE*16*0001~
GE*1*0001~
IEA*1*000000001~
`
const JSON_OUT = {
  ISA: { ISA01: "00", ISA03: "00", ISA05: "ZZ", ISA06: "SENDER", ISA07: "12", ISA08: "RECEIVER", ISA09: "231014", ISA10: "1243", ISA11: "U", ISA12: "00401", ISA13: "000000001", ISA14: "0", ISA15: "P", ISA16: ">" },
  groups: [{
    GS: { GS01: "IN", GS02: "APP SENDER", GS03: "APP RECEIVER", GS04: "20231014", GS05: "1243", GS06: "0001", GS07: "X", GS08: "004010" },
    transactions: [{
      ST: { ST01: "832", ST02: "0001" },
      segments: [
        { id: "BCT", BCT01: "RC", BCT02: "CATALOG1", BCT03: "10", BCT10: "00" },
        { id: "DTM", DTM01: "043", DTM02: "20231114" },
        { id: "N1", N101: "SE", N102: "SELLINGPARTY", N103: "92", N104: "1234" },
        { id: "LIN", LIN02: "BP", LIN03: "MATERIAL1" },
        { id: "DTM", DTM01: "043", DTM02: "20231114" },
        { id: "PID", PID01: "F", PID05: "DESCRIPTION" },
        { id: "CTP", CTP01: "RS", CTP02: "SLP", CTP03: "100.00", CTP04: "1", CTP05: "UN" },
        { id: "CUR", CUR01: "SE", CUR02: "USD" },
        { id: "LIN", LIN02: "BP", LIN03: "MATERIAL2" },
        { id: "DTM", DTM01: "043", DTM02: "20231114" },
        { id: "PID", PID01: "F", PID05: "DESCRIPTION" },
        { id: "CTP", CTP01: "RS", CTP02: "SLP", CTP03: "120.00", CTP04: "1", CTP05: "UN" },
        { id: "CUR", CUR01: "SE", CUR02: "USD" },
        { id: "CTT", CTT01: "2" },
      ],
      SE: { SE01: "16", SE02: "0001" },
    }],
    GE: { GE01: "1", GE02: "0001" },
  }],
  IEA: { IEA01: "1", IEA02: "000000001" },
}

// ---- the steps ----

// START: the body must be an X12 interchange. The ISA segment has a fixed length (106 characters): its 4th
// character is the element separator, the 105th the component separator, the 106th the segment terminator.
// → { comp, segments: [["BCT", "RC", "CATALOG1", …], …] }
function readX12(req, ctx) {
  const text = String(req.body || "").replace(/^﻿/, "").replace(/^\s+/, "")
  if (!text.startsWith("ISA") || text.length < 106) ctx.reject(400, "Not X12: the message must start with an ISA segment (106 characters).")
  const sep = text[3], comp = text[104], term = text[105]
  if (/[A-Za-z0-9 ]/.test(sep + comp + term)) ctx.reject(400, "Not X12: the ISA segment's separators are letters, digits or spaces (is it 106 characters long?).")
  const segments = text.split(term)
    .map((s) => s.replace(/^[\r\n]+|[\r\n]+$/g, ""))
    .filter((s) => s.trim() !== "")
    .map((s) => s.split(sep))
  return { comp, segments }
}

// MAP: the segments → the envelopes, each segment positional. The control counts and numbers are checked.
function toJson(x12, ctx) {
  const out = { ISA: null, groups: [], IEA: null }
  let group = null, tx = null
  const at = (s, i) => "segment " + (i + 1) + " (" + s[0] + ")"
  x12.segments.forEach((s, i) => {
    const id = s[0]
    if (i === 0 && id !== "ISA") ctx.reject(400, "The first segment must be ISA.")
    if (out.IEA) ctx.reject(400, at(s, i) + ": nothing may follow IEA.")
    if (id === "ISA") {
      if (i > 0) ctx.reject(400, at(s, i) + ": only one interchange per message.")
      out.ISA = fields(s, null, true)
    } else if (id === "GS") {
      if (group) ctx.reject(400, at(s, i) + ": GS before the previous group's GE.")
      group = { GS: fields(s, x12.comp), transactions: [], GE: null }
    } else if (id === "ST") {
      if (!group) ctx.reject(400, at(s, i) + ": ST outside a group (GS … GE).")
      if (tx) ctx.reject(400, at(s, i) + ": ST before the previous transaction's SE.")
      tx = { ST: fields(s, x12.comp), segments: [], SE: null, first: i }
    } else if (id === "SE") {
      if (!tx) ctx.reject(400, at(s, i) + ": SE without ST.")
      tx.SE = fields(s, x12.comp)
      const count = i - tx.first + 1
      if (tx.SE.SE01 !== String(count)) ctx.reject(400, at(s, i) + ": SE01 says " + tx.SE.SE01 + " segments, the transaction has " + count + ".")
      if (tx.SE.SE02 !== tx.ST.ST02) ctx.reject(400, at(s, i) + ": SE02 " + tx.SE.SE02 + " isn't ST02 " + tx.ST.ST02 + ".")
      delete tx.first
      group.transactions.push(tx)
      tx = null
    } else if (id === "GE") {
      if (!group || tx) ctx.reject(400, at(s, i) + ": GE without GS, or before SE.")
      group.GE = fields(s, x12.comp)
      if (group.GE.GE01 !== String(group.transactions.length)) ctx.reject(400, at(s, i) + ": GE01 says " + group.GE.GE01 + " transactions, the group has " + group.transactions.length + ".")
      if (group.GE.GE02 !== group.GS.GS06) ctx.reject(400, at(s, i) + ": GE02 " + group.GE.GE02 + " isn't GS06 " + group.GS.GS06 + ".")
      out.groups.push(group)
      group = null
    } else if (id === "IEA") {
      if (group) ctx.reject(400, at(s, i) + ": IEA before GE.")
      out.IEA = fields(s, x12.comp)
      if (out.IEA.IEA01 !== String(out.groups.length)) ctx.reject(400, at(s, i) + ": IEA01 says " + out.IEA.IEA01 + " groups, the interchange has " + out.groups.length + ".")
      if (out.IEA.IEA02 !== out.ISA.ISA13) ctx.reject(400, at(s, i) + ": IEA02 " + out.IEA.IEA02 + " isn't ISA13 " + out.ISA.ISA13 + ".")
    } else {
      if (!tx) ctx.reject(400, at(s, i) + ": outside a transaction (ST … SE).")
      tx.segments.push(Object.assign({ id }, fields(s, x12.comp)))
    }
  })
  if (!out.IEA) ctx.reject(400, "The message ends without IEA.")
  return out
}

// one segment's elements by position (BCT01, BCT02, …); empty ones are left out. ISA: fixed width, so trimmed, and
// its last element is the component separator itself (not split).
function fields(s, comp, isa) {
  const f = {}
  s.slice(1).forEach((v, k) => {
    if (isa) v = v.trim()
    if (v === "") return
    f[s[0] + String(k + 1).padStart(2, "0")] = comp && v.includes(comp) ? v.split(comp) : v
  })
  return f
}

// END: reply() answers with the JSON.

// ---- tests (node tests/flows.cjs and the Partners page) ----

function tests() {
  const bad = X12.replace("SE*16*0001", "SE*15*0001")
  return [
    { name: "the example catalog (832) → JSON", request: { body: X12, contentType: "application/edi-x12" }, answer: { status: 200, body: JSON_OUT } },
    { name: "a wrong segment count in SE → 400", request: { body: bad }, answer: { status: 400 } },
    { name: "not X12 → 400", request: { body: "hello" }, answer: { status: 400 } },
  ]
}
