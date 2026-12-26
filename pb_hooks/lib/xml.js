// A small XML reader for flows (FLOWS.md: ctx.xml). Plain JS: it runs in P1 and in node (tests/flows.cjs).
// For data XML: elements, attributes, text, CDATA, comments, the 5 entities and &#…;. No DTD (refused), no
// namespaces logic (a prefix stays in the name, e.g. "ns:Item").
//
//   const doc = ctx.xml(msg.body)          → the root element
//   el.name                                 "Proact"
//   el.attr("number")                       an attribute ("" when missing)
//   el.child("Supplier")                    the first child element with that name (null when none)
//   el.children("Item")                     every child element with that name (all of them without a name)
//   el.text()                               the text inside (trimmed; children's text included)
//   el.value("Supplier")                    = el.child("Supplier") ? its text() : ""
// A broken document throws an Error that says where.

function El(name, attrs) {
  this.name = name
  this.attrs = attrs
  this.nodes = [] // child elements and text strings, in order
}
El.prototype.attr = function (n) { return Object.prototype.hasOwnProperty.call(this.attrs, n) ? this.attrs[n] : "" }
El.prototype.children = function (n) { return this.nodes.filter((x) => x instanceof El && (!n || x.name === n)) }
El.prototype.child = function (n) { return this.children(n)[0] || null }
El.prototype.text = function () {
  return this.nodes.map((x) => (x instanceof El ? x.text() : x)).join("").trim()
}
El.prototype.value = function (n) { const c = this.child(n); return c ? c.text() : "" }

const ENT = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }
function decode(s, at) {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (m, e) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    if (ENT[e]) return ENT[e]
    throw new Error("Unknown entity " + m + " at character " + at)
  })
}

function parse(text) {
  const s = String(text == null ? "" : text).replace(/^﻿/, "")
  if (/<!DOCTYPE/i.test(s)) throw new Error("XML with a DOCTYPE isn't accepted")
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)|(<)/g
  const stack = []
  let root = null
  let m
  while ((m = re.exec(s))) {
    const at = m.index
    if (m[7]) throw new Error("Broken markup at character " + at)
    if (m[1] !== undefined) { if (!stack.length) throw new Error("Text outside the root at character " + at); stack[stack.length - 1].nodes.push(m[1]); continue }
    if (m[6] !== undefined) {
      if (stack.length) stack[stack.length - 1].nodes.push(decode(m[6], at))
      else if (m[6].trim()) throw new Error("Text outside the root at character " + at)
      continue
    }
    if (!m[3]) continue // a comment or <?…?>
    if (m[2]) {
      const open = stack.pop()
      if (!open || open.name !== m[3]) throw new Error("</" + m[3] + "> doesn't close " + (open ? "<" + open.name + ">" : "anything") + " at character " + at)
      continue
    }
    const attrs = {}
    const ra = /([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
    let a
    while ((a = ra.exec(m[4]))) attrs[a[1]] = decode(a[2] !== undefined ? a[2] : a[3], at)
    const el = new El(m[3], attrs)
    if (stack.length) stack[stack.length - 1].nodes.push(el)
    else if (root) throw new Error("A second root element <" + m[3] + "> at character " + at)
    else root = el
    if (!m[5]) stack.push(el)
  }
  if (stack.length) throw new Error("<" + stack[stack.length - 1].name + "> is never closed")
  if (!root) throw new Error("No XML element found")
  return root
}

// a value for XML text or an attribute
const escape = (v) => String(v == null ? "" : v).replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]))

module.exports = { parse, escape }
