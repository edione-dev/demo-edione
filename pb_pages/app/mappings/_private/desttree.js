// A schema as a mapping's DESTINATION (step 4 of the catalog plan, converter.md): the tree the editor shows and
// the engine fills (engine.js compileTree / runTree), and the writers that turn the engine's result into the
// document: XML for an XSD, JSON for a JSON Schema. Runs in the browser (window.DestTree), Node and P1.
//
//   const s = DestTree.fromSchema(Xsd.parse(text), "Order", "xsd")   // or "json-schema"; a 4th argument { lazy: true }
//                                                                     // is passed to schema.tree()
//     -> { kind, name: "Order", message: "Order", root: "Order", namespace, warnings, tree: [node…] }
//        every node has its key ("Line/Item", as Mapping.targetKeys gives it)
//   DestTree.write(s, entries)   -> the document as text (entries: engine.runTree(...).tree)
//
// The nodes, from xsd.js / jsonschema.js nodes (sequence, choice and all are flattened; a choice's options
// become optional, as only one of them is written):
//   record  { type: "record", id: "Line", name, min, max, children }     an element with children / a JSON object
//   field   { type: "element", id: "Item" | "@number" | "#text", as: "element" | "attribute" | "text",
//             name, min, max, format, facets, json: "string" | "number" | "boolean" }
// A lazy schema tree (xsd.js: a node with `lazy: true`) gives lazy records: `children` is built (and its keys set,
// as Mapping.targetKeys would) when it is first read, and `lazy` is true until then.
// The source side reads documents the same way (source.js): "@name" for an attribute, "#text" for the text of an
// element that also has attributes, an array for anything that may repeat. So XML → XML and JSON → JSON map one
// to one.
;(function (root) {
  "use strict"

  const COMPOSITORS = { sequence: 1, choice: 1, all: 1 }

  // a pseudo EDIFACT format from the schema's length rules, so the design-time checks (checks.js) can compare
  // lengths: string ..35 → "an..35", exactly 13 → "an13"; numbers and dates have none
  function formatOf(f) {
    if (!f || (f.base && f.base !== "string" && f.base !== "token" && f.base !== "normalizedString")) return ""
    if (f.length != null) return "an" + f.length
    if (f.maxLength != null) return "an.." + f.maxLength
    return ""
  }
  function jsonType(f) {
    const b = (f && f.base) || ""
    if (/integer|decimal|double|float|long|int|short|byte|number/i.test(b)) return "number"
    if (b === "boolean") return "boolean"
    return "string"
  }

  // the keys of a list of nodes, as Mapping.targetKeys: "Line/Item", a second child with the same id "#2"
  function keys(list, prefix) {
    const seen = {}
    for (const n of list) {
      seen[n.id] = (seen[n.id] || 0) + 1
      n.key = (prefix ? prefix + "/" : "") + n.id + (seen[n.id] > 1 ? "#" + seen[n.id] : "")
    }
  }
  // the keys of a tree, as far as it is built (a lazy record sets its children's when it builds them)
  function withKeys(list, prefix) {
    keys(list, prefix)
    for (const n of list) if (!n.lazy && n.children) withKeys(n.children, n.key)
    return list
  }
  function lazyRecord(rec, build) {
    let kids = null
    rec.lazy = true
    Object.defineProperty(rec, "children", {
      configurable: true,
      enumerable: false,
      get() {
        if (!kids) {
          rec.lazy = false
          kids = build()
          keys(kids, rec.key)
        }
        return kids
      },
      set(v) {
        kids = v
        rec.lazy = false
      },
    })
    return rec
  }

  function fromSchema(schema, rootName, kind, opts) {
    const warnings = []
    const top = schema.tree(rootName, opts) // opts.lazy: always lazy (tests); xsd.js turns it on for big schemas
    // the children of a schema node as destination nodes; optional: inside a choice
    function convert(list, optional) {
      const out = []
      for (const n of list || []) {
        if (COMPOSITORS[n.kind]) {
          if (n.max > 1) warnings.push(`A repeating ${n.kind} under ${rootName} is written once per its elements' own rules.`)
          out.push(...convert(n.children, optional || n.kind === "choice" || n.min === 0))
          continue
        }
        if (n.kind === "any" || n.kind === "anyAttribute") continue
        const min = optional ? 0 : n.min
        const doc = n.doc || n.details || ""
        if (n.kind === "attribute") {
          out.push({ type: "element", id: "@" + n.name, as: "attribute", name: doc, min, max: 1, format: formatOf(n.facets), facets: n.facets, json: jsonType(n.facets), details: n.details || "" })
        } else if (n.kind === "text") {
          out.push({ type: "element", id: "#text", as: "text", name: doc || "the element's text", min: 0, max: 1, format: formatOf(n.facets), facets: n.facets, json: jsonType(n.facets), details: n.details || "" })
        } else if (n.kind === "element") {
          const wasLazy = !!n.lazy // read before n.children (reading builds it)
          const complex = (n.children || []).some((c) => c.kind !== "text") || n.recursive
          if (complex || (n.children || []).some((c) => c.kind === "attribute")) {
            if (n.recursive) warnings.push(`${n.name} is recursive: its content isn't shown again.`)
            const rec = { type: "record", id: n.name, name: doc, min, max: n.max, schemaType: n.type }
            if (n.ns) rec.ns = n.ns
            if (n.recursive) rec.children = []
            else if (wasLazy) lazyRecord(rec, () => convert(n.children, false))
            else rec.children = convert(n.children, false)
            out.push(rec)
          } else {
            out.push({ type: "element", id: n.name, as: "element", name: doc, min, max: n.max, format: formatOf(n.facets), facets: n.facets, json: jsonType(n.facets), details: n.details || "", ...(n.ns ? { ns: n.ns } : {}) })
          }
        }
      }
      return out
    }
    return {
      kind,
      name: rootName,
      message: rootName,
      root: rootName,
      namespace: schema.targetNamespace || "",
      namespaces: schema.namespaces || {}, // namespace -> prefix, for elements of other namespaces (UBL: cac, cbc)
      warnings: warnings.concat(schema.warnings || []),
      tree: withKeys(convert(top.children, false), ""),
    }
  }

  /* writers */

  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  const escAttr = (s) => esc(s).replace(/"/g, "&quot;")

  // XML, indented by two spaces; an element with only text stays on one line. An element of another namespace
  // than the document's (node.ns) gets its prefix (s.namespaces, or ns1, ns2 …), declared on the root.
  function toXml(s, entries) {
    const lines = ['<?xml version="1.0" encoding="UTF-8"?>']
    const used = new Map() // namespace -> prefix
    const taken = new Set(Object.values(s.namespaces || {}))
    const qname = (node) => {
      const ns = node.ns
      if (!ns || ns === s.namespace) return node.id
      if (!used.has(ns)) {
        let p = (s.namespaces || {})[ns]
        for (let i = 1; !p; i++) if (!taken.has("ns" + i)) p = "ns" + i
        taken.add(p)
        used.set(ns, p)
      }
      return used.get(ns) + ":" + node.id
    }
    const NS_MARK = "\u0000ns\u0000"
    const element = (name, list, depth, rootAttrs) => {
      const pad = "  ".repeat(depth)
      let attrs = rootAttrs || ""
      let text = null
      const kids = []
      for (const e of list) {
        if (e.node.as === "attribute") attrs += ` ${e.node.id.slice(1)}="${escAttr(e.values[0])}"`
        else if (e.node.as === "text") text = e.values[0]
        else kids.push(e)
      }
      if (!kids.length) {
        lines.push(text == null || text === "" ? `${pad}<${name}${attrs}/>` : `${pad}<${name}${attrs}>${esc(text)}</${name}>`)
        return
      }
      lines.push(`${pad}<${name}${attrs}>` + (text ? esc(text) : ""))
      for (const e of kids) {
        const q = qname(e.node)
        if (e.values) for (const v of e.values) lines.push(`${pad}  <${q}>${esc(v)}</${q}>`)
        else for (const item of e.items) element(q, item, depth + 1)
      }
      lines.push(`${pad}</${name}>`)
    }
    element(s.root, entries || [], 0, (s.namespace ? ` xmlns="${escAttr(s.namespace)}"` : "") + NS_MARK)
    const decls = [...used].map(([ns, p]) => ` xmlns:${p}="${escAttr(ns)}"`).join("")
    return lines.join("\n").replace(NS_MARK, decls) + "\n"
  }

  // JSON: a field is a value (an array when it may repeat), a record an object (an array of objects when it may
  // repeat); numbers and booleans as the schema says, when the text is one
  function jsonValue(node, text) {
    if (node.json === "number" && text.trim() !== "" && isFinite(Number(text))) return Number(text)
    if (node.json === "boolean" && (text === "true" || text === "false")) return text === "true"
    return text
  }
  function toObject(entries) {
    const obj = {}
    for (const e of entries) {
      const key = e.node.id
      if (e.values) {
        const vals = e.values.map((v) => jsonValue(e.node, v))
        obj[key] = e.node.max > 1 ? vals : vals[0]
      } else {
        const items = e.items.map(toObject)
        obj[key] = e.node.max > 1 ? items : items[0]
      }
    }
    return obj
  }
  const toJson = (s, entries) => JSON.stringify(toObject(entries || []), null, 2) + "\n"

  const write = (s, entries) => (s.kind === "json-schema" ? toJson(s, entries) : toXml(s, entries))

  const api = { fromSchema, write, toXml, toJson }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else root.DestTree = api
})(typeof window !== "undefined" ? window : globalThis)
//# sourceURL=app/mappings/desttree.js
