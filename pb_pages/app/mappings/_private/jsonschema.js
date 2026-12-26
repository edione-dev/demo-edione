// Reads a JSON Schema (draft-07 and 2019-09/2020-12, the common parts) and builds the same tree as xsd.js, so the
// Mappings page, the checks and the engine work with it unchanged: a property is an "element", an array is an
// element that repeats (max > 1), oneOf/anyOf is a "choice". The data the rules read is the JSON itself
// (SourceData.fromJson), so the paths are the property names. Runs in the browser and on the server.
//
//   const schema = JsonSchema.parse(text)   // { roots: ["Order"], warnings: [] }; throws when it isn't a JSON Schema
//   const tree = schema.tree("Order")       // one node, as xsd.js makes them
//
// Xsd.parse(text) calls this when the text starts with "{", so a mapping's source can be either kind.
// Supported: type (also ["string","null"]), properties, required, items, $ref to "#/…" (definitions, $defs),
// allOf (merged), oneOf/anyOf, enum, const, format (date, date-time, time), minLength/maxLength, pattern,
// minimum/maximum, minItems/maxItems, title/description. Not supported (a warning says so): $ref to other files,
// patternProperties, additionalProperties as a schema, if/then/else.
;(function (root) {
  "use strict"

  const MAX_NODES = 20000

  function parse(text) {
    let s
    try {
      s = JSON.parse(String(text).replace(/^﻿/, ""))
    } catch (e) {
      throw new Error("The JSON schema doesn't parse: " + e.message)
    }
    if (!s || typeof s !== "object" || Array.isArray(s)) throw new Error("A JSON Schema must be an object.")
    if (!s.$schema && !s.type && !s.properties && !s.$ref && !s.definitions && !s.$defs) {
      throw new Error("Not a JSON Schema: no $schema, type or properties. (A sample JSON file isn't a schema.)")
    }
    const warnings = []
    const warned = new Set()
    const warn = (m) => {
      if (!warned.has(m)) warned.add(m), warnings.push(m)
    }

    // "#/$defs/Address" -> that part of the schema
    function resolve(ref) {
      if (typeof ref !== "string" || !ref.startsWith("#")) {
        warn(`$ref "${ref}" points to another file: only references inside this file are read.`)
        return null
      }
      let cur = s
      for (const raw of ref.slice(1).split("/").filter(Boolean)) {
        const k = raw.replace(/~1/g, "/").replace(/~0/g, "~")
        cur = cur && typeof cur === "object" ? cur[k] : undefined
      }
      if (!cur || typeof cur !== "object") warn(`$ref "${ref}" points to nothing.`)
      return cur && typeof cur === "object" ? cur : null
    }
    const refName = (ref) => String(ref).split("/").pop()

    // follows $ref and merges allOf: one schema with all the properties and rules
    function flat(sch, stack) {
      if (!sch || typeof sch !== "object") return { sch: {}, refs: [] }
      let out = Object.assign({}, sch)
      const refs = []
      if (out.$ref) {
        const name = out.$ref
        if (stack.includes(name)) return { sch: out, refs: [name], recursive: true }
        const target = resolve(name)
        refs.push(name)
        if (target) {
          const inner = flat(target, stack.concat(name))
          if (inner.recursive) return inner
          const own = Object.assign({}, out)
          delete own.$ref
          out = merge(inner.sch, own)
          refs.push(...inner.refs)
        }
      }
      if (Array.isArray(out.allOf)) {
        let merged = Object.assign({}, out)
        delete merged.allOf
        for (const part of out.allOf) {
          const p = flat(part, stack)
          if (p.recursive) continue
          merged = merge(merged, p.sch)
        }
        out = merged
      }
      return { sch: out, refs }
    }
    function merge(a, b) {
      const out = Object.assign({}, a, b)
      if (a.properties || b.properties) out.properties = Object.assign({}, a.properties, b.properties)
      if (a.required || b.required) out.required = [...new Set([...(a.required || []), ...(b.required || [])])]
      return out
    }

    // the types a schema allows, without "null"
    function typesOf(sch) {
      let t = sch.type
      if (!t) {
        if (sch.properties) t = "object"
        else if (sch.items) t = "array"
        else if (sch.const !== undefined) t = typeof sch.const
        else if (Array.isArray(sch.enum) && sch.enum.length) t = [...new Set(sch.enum.filter((v) => v !== null).map((v) => typeof v))]
      }
      return (Array.isArray(t) ? t : t ? [t] : []).filter((x) => x !== "null")
    }

    // a value's rules: the short text (details) and the facets for the checks (as xsd.js makes them)
    function simple(sch, type) {
      const f = {}
      const said = []
      const fmt = sch.format
      if (type === "string") {
        f.base = fmt === "date" ? "date" : fmt === "date-time" ? "dateTime" : fmt === "time" ? "time" : "string"
        if (sch.minLength != null) f.minLength = sch.minLength
        if (sch.maxLength != null) f.maxLength = sch.maxLength
        if (sch.pattern) f.pattern = [String(sch.pattern).replace(/^\^/, "").replace(/\$$/, "")]
        said.push(fmt || "string")
        if (f.minLength != null && f.maxLength != null) said[0] += f.minLength === f.maxLength ? `, ${f.maxLength} chars` : `, ${f.minLength}..${f.maxLength} chars`
        else if (f.maxLength != null) said[0] += `, ..${f.maxLength} chars`
        else if (f.minLength) said[0] += `, ${f.minLength}.. chars`
        if (sch.pattern) said.push("pattern " + f.pattern[0])
      } else if (type === "number" || type === "integer") {
        f.base = type === "integer" ? (sch.minimum != null && sch.minimum >= 0 ? "nonNegativeInteger" : "integer") : "decimal"
        said.push(type)
        if (sch.minimum != null || sch.maximum != null) said.push(`${sch.minimum ?? ""}..${sch.maximum ?? ""}`)
      } else if (type === "boolean") {
        f.base = "boolean"
        said.push("true | false")
      }
      const values = sch.const !== undefined ? [sch.const] : Array.isArray(sch.enum) ? sch.enum.filter((v) => v !== null) : null
      if (values && values.length) {
        f.enumeration = values.map(String)
        said.push(values.length > 8 ? values.slice(0, 8).join(" | ") + " | …" : values.join(" | "))
      }
      return { details: said.join(", "), facets: f }
    }

    let count = 0
    let cut = false
    const node = (n) => {
      if (++count > MAX_NODES) {
        if (!cut) warnings.push(`The tree was cut at ${MAX_NODES} nodes.`)
        cut = true
        return null
      }
      return { kind: n.kind, name: n.name || "", min: n.min ?? 1, max: n.max ?? 1, type: n.type || "",
        details: n.details || "", doc: n.doc || "", children: n.children || [], recursive: !!n.recursive,
        facets: n.facets || null }
    }
    const push = (list, n) => n && list.push(n)

    // a property (or the root) named `name`: an element node, repeating when it's an array
    function element(name, raw, required, stack) {
      const { sch, refs, recursive } = flat(raw, stack)
      const doc = (sch.description || sch.title || "").replace(/\s+/g, " ").trim()
      const typeName = refs.length ? refName(refs[0]) : ""
      if (recursive) return node({ kind: "element", name, min: required ? 1 : 0, recursive: true, type: typeName, doc })
      const types = typesOf(sch)
      if (types.includes("array") && types.length === 1) {
        if (Array.isArray(sch.items)) warn(`"${name}": a tuple (items as a list) is read as its first item.`)
        const items = (Array.isArray(sch.items) ? sch.items[0] : sch.items) || {}
        if (typesOf(flat(items, stack).sch).includes("array")) warn(`"${name}": an array of arrays: the inner arrays are shown as one value.`)
        const n = element(name, items, required, stack.concat(refs))
        if (!n) return null
        n.min = required ? sch.minItems || 0 : 0
        n.max = sch.maxItems != null ? sch.maxItems : Infinity
        if (n.max <= 1) n.max = 2 // still an array in the data: the rules read it as a list
        n.type = "array" + (n.type ? " of " + n.type : "")
        n.doc = doc || n.doc
        return n
      }
      const nullable = Array.isArray(sch.type) && sch.type.includes("null")
      const base = { kind: "element", name, min: required && !nullable ? 1 : 0, max: 1, doc }
      if (types.includes("object") || (!types.length && (sch.properties || sch.oneOf || sch.anyOf))) {
        const n = node(Object.assign(base, { type: typeName || "object" }))
        if (!n) return null
        n.children = content(sch, stack.concat(refs))
        if (sch.patternProperties) warn(`"${name}": patternProperties aren't shown.`)
        if (sch.additionalProperties && typeof sch.additionalProperties === "object") warn(`"${name}": additionalProperties with a schema aren't shown.`)
        return n
      }
      if (types.length > 1) return node(Object.assign(base, { type: types.join(" | "), details: types.join(" | ") }))
      if (types.length === 1) {
        const { details, facets } = simple(sch, types[0])
        return node(Object.assign(base, { type: typeName || types[0] + (sch.format ? " (" + sch.format + ")" : ""), details, facets }))
      }
      if (sch.oneOf || sch.anyOf) return node(Object.assign(base, { type: typeName, details: "one of several types" }))
      return node(Object.assign(base, { type: typeName || "any", details: "any value" }))
    }

    // an object's properties, then its oneOf/anyOf as a choice of property sets
    function content(sch, stack) {
      const out = []
      const req = new Set(sch.required || [])
      for (const [k, v] of Object.entries(sch.properties || {})) push(out, element(k, v, req.has(k), stack))
      const alts = sch.oneOf || sch.anyOf
      if (Array.isArray(alts) && alts.some((a) => flat(a, stack).sch.properties)) {
        const ch = node({ kind: "choice", name: sch.oneOf ? "oneOf" : "anyOf", min: 1, max: 1 })
        if (ch) {
          alts.forEach((a, i) => {
            const f = flat(a, stack)
            const seq = node({ kind: "sequence", name: f.sch.title || (f.refs.length ? refName(f.refs[0]) : "option " + (i + 1)), min: 1, max: 1 })
            if (!seq) return
            seq.children = content(f.sch, stack.concat(f.refs))
            ch.children.push(seq)
          })
          out.push(ch)
        }
      }
      return out
    }

    const top = flat(s, []).sch
    const topTypes = typesOf(top)
    if (topTypes.length && !topTypes.includes("object")) {
      throw new Error("The schema's root must be an object (type: \"object\"): the mapping reads its properties.")
    }
    const rootName = String(s.title || "root").replace(/[^\w.-]+/g, "_").slice(0, 60) || "root"
    return {
      roots: [rootName],
      warnings,
      json: true,
      tree(name) {
        if (name !== rootName) throw new Error("No root " + name + ": this schema's root is " + rootName)
        count = 0
        cut = false
        const n = element(rootName, s, true, [])
        n.type = n.type === "object" ? "JSON object" : n.type
        return n
      },
    }
  }

  const api = { parse }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else root.JsonSchema = api
})(typeof window !== "undefined" ? window : globalThis)
//# sourceURL=app/mappings/jsonschema.js
