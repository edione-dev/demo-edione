// A small XML reader for the server (P1 has no DOMParser), with just the DOM parts xsd.js and source.js use:
//
//   MiniDom.parseFromString(text) -> a document: documentElement, getElementsByTagName("parsererror"),
//     getElementsByTagNameNS(ns, localName) (all elements, in document order)
//   an element: tagName, localName, prefix, namespaceURI, parentElement, children, attributes (name, localName,
//     prefix, namespaceURI, value), getAttribute, hasAttribute, lookupNamespaceURI, textContent, querySelector
//
// Like the browser, it never throws on bad XML: the document then holds one <parsererror> element whose text is
// the message (line and column). Supported: the XML declaration, comments, processing instructions, CDATA, the 5
// named entities and character references (&#…; / &#x…;), namespaces. A DOCTYPE is refused: no DTDs, no entities
// of its own (nothing is ever loaded from outside the text).
;(function (root) {
  "use strict"

  const XMLNS = "http://www.w3.org/2000/xmlns/"
  const XML_NS = "http://www.w3.org/XML/1998/namespace"
  const NAMED = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }
  const NAME = /[A-Za-z_:À-￯][-A-Za-z0-9_:.·À-￯]*/y

  class Element {
    constructor(tagName, parent) {
      this.tagName = tagName
      const i = tagName.indexOf(":")
      this.prefix = i < 0 ? null : tagName.slice(0, i)
      this.localName = i < 0 ? tagName : tagName.slice(i + 1)
      this.parentElement = parent
      this.children = []
      this.attributes = []
      this.nodes = [] // elements and text, in order (for textContent)
      this.ns = null // own xmlns declarations: { prefix|"": uri }
      this.namespaceURI = null
    }
    getAttribute(name) {
      for (const a of this.attributes) if (a.name === name) return a.value
      return null
    }
    hasAttribute(name) {
      return this.getAttribute(name) !== null
    }
    lookupNamespaceURI(prefix) {
      if (prefix === "xml") return XML_NS
      if (prefix === "xmlns") return XMLNS
      const key = prefix || ""
      for (let el = this; el; el = el.parentElement) {
        if (el.ns && Object.prototype.hasOwnProperty.call(el.ns, key)) return el.ns[key] || null
      }
      return null
    }
    get textContent() {
      let s = ""
      for (const n of this.nodes) s += typeof n === "string" ? n : n.textContent
      return s
    }
    // only what the callers ask for: the browsers' <div> inside <parsererror>, which this reader doesn't make
    querySelector() {
      return null
    }
  }

  function errorDocument(message) {
    const el = new Element("parsererror", null)
    el.nodes.push(message)
    return { documentElement: el, getElementsByTagName: (n) => (n === "parsererror" ? [el] : []) }
  }

  function decode(text, at, fail) {
    if (text.indexOf("&") < 0) return text
    return text.replace(/&([^;&\s]*);?/g, (m, ref, off) => {
      if (!m.endsWith(";")) fail("an '&' must start an entity like &amp;", at + off)
      if (ref[0] === "#") {
        const code = ref[1] === "x" ? parseInt(ref.slice(2), 16) : /^#\d+$/.test(ref) ? parseInt(ref.slice(1), 10) : NaN
        if (!(code > 0 && code <= 0x10ffff)) fail("bad character reference &" + ref + ";", at + off)
        return String.fromCodePoint(code)
      }
      if (!(ref in NAMED)) fail("unknown entity &" + ref + "; (only lt, gt, amp, quot, apos)", at + off)
      return NAMED[ref]
    })
  }

  function parseFromString(text) {
    const src = String(text)
    let pos = 0
    const fail = (message, at) => {
      const before = src.slice(0, at == null ? pos : at)
      const line = before.split("\n").length
      const col = before.length - before.lastIndexOf("\n")
      const err = new Error("line " + line + ", column " + col + ": " + message)
      err.xml = true
      throw err
    }
    const name = () => {
      NAME.lastIndex = pos
      const m = NAME.exec(src)
      if (!m) fail("a name was expected")
      pos += m[0].length
      return m[0]
    }
    const skipSpace = () => {
      while (pos < src.length && " \t\r\n".includes(src[pos])) pos++
    }
    const until = (end, what) => {
      const i = src.indexOf(end, pos)
      if (i < 0) fail(what + " isn't closed (" + end + ")")
      const s = src.slice(pos, i)
      pos = i + end.length
      return s
    }

    try {
      if (src.charCodeAt(0) === 0xfeff) pos = 1
      let rootEl = null
      let cur = null
      const stack = []
      while (pos < src.length) {
        const lt = src.indexOf("<", pos)
        // text up to the next tag
        const end = lt < 0 ? src.length : lt
        if (end > pos) {
          const raw = src.slice(pos, end)
          if (cur) cur.nodes.push(decode(raw, pos, fail))
          else if (raw.trim()) fail("text outside the root element")
          pos = end
          continue
        }
        if (src.startsWith("<!--", pos)) {
          pos += 4
          until("-->", "a comment")
        } else if (src.startsWith("<![CDATA[", pos)) {
          if (!cur) fail("CDATA outside the root element")
          pos += 9
          cur.nodes.push(until("]]>", "a CDATA section"))
        } else if (src.startsWith("<?", pos)) {
          pos += 2
          until("?>", "a processing instruction")
        } else if (src.startsWith("<!", pos)) {
          fail("a DOCTYPE or DTD isn't allowed")
        } else if (src[pos + 1] === "/") {
          pos += 2
          const tag = name()
          skipSpace()
          if (src[pos] !== ">") fail("'>' expected")
          pos++
          if (!cur) fail("the end tag </" + tag + "> has no start tag")
          if (tag !== cur.tagName) fail("the end tag </" + tag + "> doesn't match <" + cur.tagName + ">")
          cur = stack.pop() || null
        } else {
          const start = pos
          pos++
          const el = new Element(name(), cur)
          // attributes
          for (;;) {
            const hadSpace = " \t\r\n".includes(src[pos])
            skipSpace()
            if (src[pos] === ">" || src.startsWith("/>", pos)) break
            if (!hadSpace) fail("a space is needed between attributes")
            const an = name()
            skipSpace()
            if (src[pos] !== "=") fail("'=' expected after the attribute " + an)
            pos++
            skipSpace()
            const q = src[pos]
            if (q !== '"' && q !== "'") fail("the value of " + an + " must be in quotes")
            pos++
            const vstart = pos
            const raw = until(q, "the value of " + an)
            if (raw.includes("<")) fail("'<' isn't allowed in an attribute value", vstart)
            if (el.getAttribute(an) !== null) fail("the attribute " + an + " is there twice", vstart)
            // attribute values: whitespace characters become spaces (XML 1.0, 3.3.3)
            // (before the references are decoded: &#10; stays a newline)
            const value = decode(raw.replace(/\r\n|[\t\r\n]/g, " "), vstart, fail)
            const i = an.indexOf(":")
            el.attributes.push({ name: an, prefix: i < 0 ? null : an.slice(0, i), localName: i < 0 ? an : an.slice(i + 1), value, namespaceURI: null })
            if (an === "xmlns") (el.ns = el.ns || {})[""] = value
            else if (an.startsWith("xmlns:")) (el.ns = el.ns || {})[an.slice(6)] = value
          }
          // namespaces, now that this element's own declarations are known
          el.namespaceURI = el.lookupNamespaceURI(el.prefix)
          if (el.prefix && !el.namespaceURI) fail("the prefix " + el.prefix + " isn't declared", start)
          for (const a of el.attributes) {
            if (a.name === "xmlns" || a.prefix === "xmlns") a.namespaceURI = XMLNS
            else if (a.prefix) {
              a.namespaceURI = el.lookupNamespaceURI(a.prefix)
              if (!a.namespaceURI) fail("the prefix " + a.prefix + " isn't declared", start)
            }
          }
          if (cur) {
            cur.children.push(el)
            cur.nodes.push(el)
          } else if (rootEl) fail("a second root element <" + el.tagName + ">", start)
          else rootEl = el
          if (src.startsWith("/>", pos)) pos += 2
          else {
            pos++
            if (cur) stack.push(cur)
            cur = el
          }
        }
      }
      if (cur) fail("<" + cur.tagName + "> isn't closed")
      if (!rootEl) fail("no root element")
      const byNS = (ns, localName) => {
        const out = []
        const walk = (el) => {
          if ((ns === "*" || el.namespaceURI === ns) && (localName === "*" || el.localName === localName)) out.push(el)
          for (const c of el.children) walk(c)
        }
        walk(rootEl)
        return out
      }
      return { documentElement: rootEl, getElementsByTagName: () => [], getElementsByTagNameNS: byNS }
    } catch (err) {
      if (err.xml) return errorDocument(err.message)
      throw err
    }
  }

  const api = { parseFromString }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else root.MiniDom = api
})(typeof window !== "undefined" ? window : globalThis)
