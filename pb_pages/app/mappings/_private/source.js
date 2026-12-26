// /converter: source data -> the object the rules read (see mapping.js for the paths). Runs in the browser
// (window.SourceData) and on the server (module.exports; there the XML is read by minidom.js).
//
//   SourceData.fromXml(text, tree, rootName) -> { data, warnings }   tree: Xsd.parse(…).tree(rootName)
//   SourceData.fromJson(text)                -> { data, warnings }
//   SourceData.fromEdifact(text, structure)  -> { data, warnings, envelope }   structure: the message from the
//                                               structures catalog (edifact-read.js: the object's shape)
//
// XML, shaped by its XSD: the root element's content is the root object; a child element is a property, an array
// when the XSD lets it repeat (maxOccurs > 1, even if this document has it once); an attribute is "@name"; the
// text of an element that also has attributes is "#text"; a simple element is its text. Elements the XSD doesn't
// know are kept (as text or object) and listed in the warnings. DOMParser loads nothing from outside the text.
;(function (root) {
  "use strict"

  // the browser's DOMParser; on the server (Node, P1) the small reader minidom.js, with the same DOM parts
  const parseXml = typeof DOMParser !== "undefined"
    ? (text) => new DOMParser().parseFromString(text, "application/xml")
    : (text) => require("./minidom.js").parseFromString(text)

  // the elements, attributes and text a schema node allows, through sequence/choice/all
  function parts(node) {
    const out = { elements: new Map(), attributes: new Set(), text: false }
    const walk = (list) => {
      for (const c of list) {
        if (c.kind === "element") out.elements.set(c.name, c)
        else if (c.kind === "attribute") out.attributes.add(c.name)
        else if (c.kind === "text") out.text = true
        else if (c.kind === "sequence" || c.kind === "choice" || c.kind === "all") walk(c.children)
      }
    }
    walk(node.children || [])
    return out
  }

  // an element the schema doesn't describe: text, or an object of its attributes and children
  function loose(el) {
    const kids = [...el.children]
    if (!kids.length && !el.attributes.length) return el.textContent
    const obj = {}
    for (const a of el.attributes) obj["@" + a.name] = a.value
    for (const k of kids) {
      const v = loose(k)
      if (k.localName in obj) obj[k.localName] = [].concat(obj[k.localName], [v])
      else obj[k.localName] = v
    }
    if (!kids.length) obj["#text"] = el.textContent
    return obj
  }

  function convert(el, node, path, warnings) {
    const p = parts(node)
    // a simple element (no children, no attributes in the schema): its text
    if (!p.elements.size && !p.attributes.size && !p.text && !node.recursive) {
      if (el.children.length) warnings.push(`${path}: the XSD describes a value, the document has child elements.`)
      return el.children.length ? loose(el) : el.textContent
    }
    const obj = {}
    for (const a of el.attributes) {
      if (a.name.startsWith("xmlns") || a.prefix === "xsi") continue
      if (!p.attributes.has(a.localName)) warnings.push(`${path}/@${a.localName}: not in the XSD.`)
      obj["@" + a.localName] = a.value
    }
    if (p.text) obj["#text"] = el.textContent
    for (const c of el.children) {
      const name = c.localName
      const cn = p.elements.get(name)
      if (!cn) warnings.push(`${path}/${name}: not in the XSD.`)
      const v = cn ? convert(c, cn, path + "/" + name, warnings) : loose(c)
      if (cn && cn.max > 1) (obj[name] = obj[name] || []).push(v)
      else if (name in obj) {
        warnings.push(`${path}/${name}: occurs more than once, the XSD allows it once.`)
        obj[name] = [].concat(obj[name], [v])
      } else obj[name] = v
    }
    return obj
  }

  function fromXml(text, tree, rootName) {
    const doc = parseXml(text)
    const err = doc.getElementsByTagName("parsererror")[0]
    if (err) throw new Error("The XML isn't well-formed: " + (err.querySelector("div") || err).textContent.replace(/\s+/g, " ").trim().slice(0, 300))
    const el = doc.documentElement
    if (el.localName !== rootName) throw new Error(`The document's root is <${el.localName}>; the mapping's source starts at <${rootName}>.`)
    const warnings = []
    const data = convert(el, tree, rootName, warnings)
    return { data: typeof data === "object" ? data : { "#text": data }, warnings: warnings.slice(0, 50) }
  }

  function fromJson(text) {
    let data
    try {
      data = JSON.parse(text)
    } catch (e) {
      throw new Error("The JSON doesn't parse: " + e.message)
    }
    if (data === null || typeof data !== "object") throw new Error("The JSON must be an object (or an array).")
    return { data, warnings: [] }
  }

  function fromEdifact(text, structure) {
    const R = typeof EdifactRead !== "undefined" ? EdifactRead : root.EdifactRead || require("./edifact-read.js")
    return R.read(text, structure)
  }

  const api = { fromXml, fromJson, fromEdifact }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else root.SourceData = api
})(typeof window !== "undefined" ? window : globalThis)
//# sourceURL=app/mappings/source.js
