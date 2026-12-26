// Reads an XSD (XML Schema 1.0) in the browser and builds the tree of the documents it allows: elements,
// attributes, and the choices between them. Nothing is sent anywhere. Also runs on the server (module.exports;
// there the XML is read by minidom.js).
//
//   const schema = Xsd.parse(text)   // { roots: ["Order", …], warnings: [], targetNamespace, namespaces, files };
//                                    // throws on XML that doesn't parse (a JSON Schema, text starting with "{", is
//                                    // read by jsonschema.js instead)
//   const schema = Xsd.parse(text, { path: "maindoc/UBL-Order-2.4.xsd", files: { "common/UBL-CommonBasicComponents-2.4.xsd": text, … } })
//                                    // a schema in several files: xs:import and xs:include are read from `files`
//                                    // (their schemaLocation, relative to the file that has it; or, if no path
//                                    // matches, the only file with that file name). A file that isn't there: a warning.
//   const text = Xsd.bundle(files, "maindoc/UBL-Order-2.4.xsd") // the same as ONE text (see BUNDLE); parse(text) reads it
//   Xsd.bundle(files, main, profile)  // the same with a PROFILE (see withProfile): tree(root) is then the profile's part
//   Xsd.kindOf(text)                  // "xsd" | "json-schema"
//   const tree = schema.tree("Order") // one node, with children
//   const tree = schema.tree("Order", { lazy: true }) // always lazy (see below)
//
// A LAZY tree: a schema whose tree would have more than MAX_NODES nodes (UBL: millions, as its types nest in each
// other) is built lazily: the root's content at once, then an element of a named complex type gets its children
// only when something reads them (opening it in the editor, a mapping's path, a writer). Such a node has
// `lazy: true` until then, and `children` is a getter that builds them once. Code that walks the WHOLE tree (search,
// expand all, keys) must skip the children of a node that is still lazy: `n.lazy ? [] : n.children`.
//
// Every global definition belongs to its file's targetNamespace, so two types with the same name in two
// namespaces (UBL: cbc:IDType and udt:IDType) stay apart. The roots are the main file's global elements (and its
// includes'), not the imported ones'.
//
// A node: { kind, name, min, max, type, details, doc, children, recursive, ns }
//   ns: an element's or attribute's namespace (only when it has one): a global element's targetNamespace; a local
//       one's when elementFormDefault (attributeFormDefault) or its form is "qualified". Its prefix: namespaces[ns].
//   kind: "element" | "attribute" | "sequence" | "choice" | "all" | "any" | "anyAttribute" | "text"
//   min/max: numbers; max is Infinity for "unbounded"
//   type: the type's name (e.g. "xs:date", "OrderType") or "" for an anonymous one
//   details: the type's rules in short, e.g. "string, 1..35 chars", "pattern [0-9]{13}", "EUR | RON | USD"
//   facets: the same rules as data, for the design-time checks (elements, attributes and text with a simple type):
//     { base: "string" | "date" | "decimal" | …, length, minLength, maxLength, totalDigits, fractionDigits,
//       pattern: [], enumeration: [] } (only what the schema says; derived types inherit their base's rules)
//
// Not supported (a warning says so): xs:redefine / xs:override (read as a plain include), substitution groups.
;(function (root) {
  "use strict"

  // the browser's DOMParser; on the server (Node, P1) the small reader minidom.js, with the same DOM parts
  const parseXml = typeof DOMParser !== "undefined"
    ? (text) => new DOMParser().parseFromString(text, "application/xml")
    : (text) => require("./minidom.js").parseFromString(text)

  const XS = "http://www.w3.org/2001/XMLSchema"
  const MAX_NODES = 20000 // a schema that would make a larger tree is cut there, with a warning

  // the child elements of `el` in the XS namespace, optionally only those with these local names
  const kids = (el, ...names) =>
    [...el.children].filter((c) => c.namespaceURI === XS && (!names.length || names.includes(c.localName)))
  const kid = (el, name) => kids(el, name)[0] || null

  const local = (qname) => (qname || "").replace(/^.*:/, "")

  function occurs(el, defMin = 1, defMax = 1) {
    const min = el.hasAttribute("minOccurs") ? Number(el.getAttribute("minOccurs")) : defMin
    const mx = el.getAttribute("maxOccurs")
    const max = mx == null ? defMax : mx === "unbounded" ? Infinity : Number(mx)
    return { min, max }
  }

  function docOf(el) {
    const ann = el && kid(el, "annotation")
    const d = ann && kid(ann, "documentation")
    return d ? d.textContent.replace(/\s+/g, " ").trim() : ""
  }

  // a JSON Schema instead of an XSD (text starting with "{"): jsonschema.js makes the same tree
  const jsonSchema = () => (typeof module !== "undefined" && module.exports ? require("./jsonschema.js") : root.JsonSchema)

  // "a/b/../c.xsd" -> "a/c.xsd"
  function normPath(p) {
    const out = []
    for (const part of String(p).replace(/\\/g, "/").split("/")) {
      if (part === "" || part === ".") continue
      if (part === "..") out.pop()
      else out.push(part)
    }
    return out.join("/")
  }
  const dirOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/") + 1) : "")
  const baseName = (p) => String(p).replace(/^.*[\\/]/, "")

  function readXml(text, path) {
    const xml = parseXml(text)
    const err = xml.getElementsByTagName("parsererror")[0]
    if (err) {
      // Chrome and Safari put the message in a <div> inside <parsererror>; Firefox puts it in the element itself
      const msg = (err.querySelector("div") || err).textContent.replace(/\s+/g, " ").trim()
      throw new Error((path ? path + ": " : "") + "Not well-formed XML: " + msg.slice(0, 300))
    }
    const schema = xml.documentElement
    if (schema.namespaceURI !== XS || schema.localName !== "schema") {
      throw new Error((path ? path + ": " : "") + "Not an XML Schema: the root element must be xs:schema (namespace " + XS + ").")
    }
    return schema
  }

  // A BUNDLE: a schema in several files as one text (the catalog's content, a mapping's copy): JSON
  //   { "xsdBundle": 1, "main": "maindoc/UBL-Order-2.4.xsd", "files": { path: text, … } }
  // The files go in unchanged (OASIS: UBL's files may be copied, not modified). parse() reads a bundle like the
  // files it holds; bundle(files, main) makes one with only the files the main one reaches.
  const BUNDLE = /^\s*\{\s*"xsdBundle"\s*:/
  const isBundle = (text) => BUNDLE.test(String(text).replace(/^\uFEFF/, ""))
  // "xsd" or "json-schema": what the text is (a bundle is XSD)
  const kindOf = (text) => (!isBundle(text) && /^\s*\{/.test(String(text).replace(/^\uFEFF/, "")) ? "json-schema" : "xsd")
  function unbundle(text) {
    const b = JSON.parse(String(text).replace(/^\uFEFF/, ""))
    if (!b || typeof b.main !== "string" || !b.files || typeof b.files[b.main] !== "string") throw new Error("a schema bundle needs main and its file")
    return b
  }
  function bundle(files, main, profile) {
    const s = parse(files[main], { path: main, files })
    const out = {}
    for (const f of s.files) out[f] = files[f]
    return JSON.stringify(profile ? { xsdBundle: 1, main, profile, files: out } : { xsdBundle: 1, main, files: out })
  }

  // A PROFILE (in a bundle, `profile`): a smaller, readable part of a big schema, like a UBL Order for everyday use.
  //   { id, name, description, root: "Order", keep: ["ID", "OrderLine/LineItem/Quantity/@unitCode", …], required: […] }
  // Paths start under the root, element names without prefixes, "@" for attributes; a path keeps its parents. The
  // tree of `root` then has only these nodes, plus what the schema itself makes mandatory under them (an amount's
  // @currencyID, a line's ID), plus every element's text. `required` paths become mandatory (min 1). A path the
  // schema doesn't have: a warning. The files stay as they are: the profile only chooses.
  function withProfile(s, p) {
    if (!p || !Array.isArray(p.keep) || typeof p.root !== "string") throw new Error("a profile needs root and keep")
    const whole = s.tree.bind(s)
    const req = new Set(p.required || [])
    const keep = new Set([...p.keep, ...req])
    const listed = new Set()
    for (const k of keep) {
      const parts = k.split("/")
      for (let i = 1; i <= parts.length; i++) listed.add(parts.slice(0, i).join("/"))
    }
    const copy = (n, kids) => {
      const m = Object.assign({}, n)
      delete m.lazy
      m.children = kids
      return m
    }
    const COMPOSITOR = { sequence: 1, choice: 1, all: 1 }
    function walk(n, path, seen, depth) {
      const out = []
      for (const c of n.children || []) {
        if (COMPOSITOR[c.kind]) {
          const k = walk(c, path, seen, depth)
          if (k.length) out.push(copy(c, k))
          continue
        }
        if (c.kind === "text") { out.push(copy(c, [])); continue }
        if (c.kind !== "element" && c.kind !== "attribute") continue
        const q = (path ? path + "/" : "") + (c.kind === "attribute" ? "@" : "") + c.name
        const on = listed.has(q)
        if (!on && !(c.min > 0 && depth < 20 && !c.recursive)) continue
        if (on) seen.add(q)
        const m = copy(c, c.kind === "element" ? walk(c, q, seen, depth + 1) : [])
        if (req.has(q)) m.min = Math.max(1, m.min || 0)
        out.push(m)
      }
      return out
    }
    let warned = false
    s.profile = { id: p.id || "", name: p.name || "profile", description: p.description || "", root: p.root, fields: keep.size }
    if (s.roots.includes(p.root)) s.roots = [p.root]
    else s.warnings.push(`The profile's root ${p.root} isn't in the schema.`)
    // tree(root): the profile's tree (small, built at once); tree(root, { whole: true }): the whole schema
    s.tree = function (rootName, o = {}) {
      if (rootName !== p.root || o.whole) return whole(rootName, o)
      const t = whole(rootName, { lazy: true })
      const seen = new Set()
      const out = copy(t, walk(t, "", seen, 0))
      s.lazy = false
      if (!warned) {
        warned = true
        const missing = [...keep].filter((k) => !seen.has(k))
        if (missing.length) s.warnings.push(`The profile names ${missing.length} path(s) the schema doesn't have: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ", …" : ""}.`)
      }
      return out
    }
    return s
  }

  function parse(text, opts = {}) {
    if (isBundle(text)) {
      const b = unbundle(text)
      const s = parse(b.files[b.main], { path: b.main, files: b.files })
      return b.profile ? withProfile(s, b.profile) : s
    }
    if (/^\s*\{/.test(String(text).replace(/^\uFEFF/, ""))) return jsonSchema().parse(text)
    const files = opts.files || {}
    const warnings = []

    // the files: the main one, then every xs:include / xs:import, each once
    const docs = new Map() // xs:schema element -> { path, tns, own, qualified, attrQualified, main }
    const byPath = new Map() // path -> xs:schema element
    const findFile = (loc, from) => {
      const p = normPath(dirOf(from) + loc)
      if (Object.prototype.hasOwnProperty.call(files, p)) return p
      const same = Object.keys(files).filter((k) => baseName(k) === baseName(loc))
      return same.length === 1 ? same[0] : null
    }
    function load(schema, path, tns, main) {
      const own = schema.hasAttribute("targetNamespace")
      const info = {
        path, main, own,
        tns: own ? schema.getAttribute("targetNamespace") : tns || "", // an include without one takes the includer's (chameleon)
        qualified: schema.getAttribute("elementFormDefault") === "qualified",
        attrQualified: schema.getAttribute("attributeFormDefault") === "qualified",
      }
      docs.set(schema, info)
      if (path) byPath.set(path, schema)
      for (const inc of kids(schema, "include", "import", "redefine", "override")) {
        const loc = inc.getAttribute("schemaLocation") || ""
        const what = `xs:${inc.localName} ${loc || inc.getAttribute("namespace") || ""}`
        if (inc.localName === "redefine" || inc.localName === "override") warnings.push(what + ": read as a plain xs:include (the changes in it are ignored).")
        if (!loc && inc.localName === "import") {
          // an import with only a namespace: fine when another file brings that namespace (checked at the end)
          nsOnly.push({ ns: inc.getAttribute("namespace") || "", what })
          continue
        }
        const p = loc && findFile(loc, path || "")
        if (!p) {
          warnings.push(what + ": " + (Object.keys(files).length ? "the file isn't among the uploaded ones" : "other files aren't loaded") + ", so its types show as unknown.")
          continue
        }
        if (byPath.has(p)) continue
        const child = readXml(files[p], p)
        // an include shares the includer's namespace (and counts as the main file, for the roots)
        load(child, p, inc.localName === "import" ? "" : info.tns, main && inc.localName !== "import")
      }
    }
    const nsOnly = []
    const mainPath = opts.path ? normPath(opts.path) : ""
    const schema = readXml(text, mainPath)
    load(schema, mainPath, "", true)
    const loadedNs = new Set([...docs.values()].map((d) => d.tns))
    for (const x of nsOnly) if (!loadedNs.has(x.ns)) warnings.push(x.what + ": no file for this namespace, so its types show as unknown.")

    // the file an element of a schema is in
    const docOfEl = (el) => {
      let e = el
      while (e && !(e.namespaceURI === XS && e.localName === "schema")) e = e.parentElement
      return docs.get(e)
    }
    const key = (ns, name) => (ns || "") + "|" + name

    // the global definitions, by namespace and local name
    const globals = { element: {}, complexType: {}, simpleType: {}, group: {}, attributeGroup: {}, attribute: {} }
    const mainElements = []
    for (const [s, info] of docs) {
      for (const c of kids(s)) {
        if (!globals[c.localName] || !c.hasAttribute("name")) continue
        const k = key(info.tns, c.getAttribute("name"))
        if (!globals[c.localName][k]) globals[c.localName][k] = c
        if (c.localName === "element" && info.main) mainElements.push(c.getAttribute("name"))
      }
    }

    // a QName written at `at`: its namespace (a prefix, the default namespace, or a chameleon include's)
    const nsOf = (qname, at) => {
      const i = qname.indexOf(":")
      let ns = at.lookupNamespaceURI(i < 0 ? null : qname.slice(0, i)) || ""
      if (!ns && i < 0) {
        const d = docOfEl(at)
        if (d && !d.own) ns = d.tns
      }
      return ns
    }
    const qkey = (qname, at) => key(nsOf(qname, at), local(qname))
    // the global definition a QName points to
    const get = (kind, qname, at) => (qname ? globals[kind][qkey(qname, at)] || null : null)

    // is this QName (written in `at`'s scope) a built-in XS type?
    const isBuiltin = (qname, at) => nsOf(qname, at) === XS
    const builtinName = (qname) => "xs:" + local(qname)

    // the prefix each namespace has in the files (the first one found), for the XML writer
    const namespaces = {}
    for (const s of docs.keys()) {
      for (const a of [...s.attributes]) {
        if (a.prefix === "xmlns" && a.value && !(a.value in namespaces) && a.value !== XS) namespaces[a.value] = a.localName
      }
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
        facets: n.facets || null, ...(n.ns ? { ns: n.ns } : {}) }
    }

    // an element's namespace: a global one's targetNamespace; a local one's only when it is qualified
    function elementNs(def) {
      const d = docOfEl(def)
      if (!d) return ""
      const global = def.parentElement && docs.has(def.parentElement)
      const form = def.getAttribute("form")
      return global || form === "qualified" || (form !== "unqualified" && d.qualified) ? d.tns : ""
    }
    function attributeNs(def) {
      const d = docOfEl(def)
      if (!d) return ""
      const global = def.parentElement && docs.has(def.parentElement)
      const form = def.getAttribute("form")
      return global || form === "qualified" || (form !== "unqualified" && d.attrQualified) ? d.tns : ""
    }
    const push = (list, n) => n && list.push(n)

    // lazy mode (see the top): children built on first read
    let lazyMode = false
    function lazy(n, build) {
      let kids = null
      n.lazy = true
      Object.defineProperty(n, "children", {
        configurable: true,
        enumerable: false,
        get() {
          if (!kids) {
            n.lazy = false
            count = 0 // each build has its own budget
            kids = build() || []
          }
          return kids
        },
        set(v) {
          kids = v
          n.lazy = false
        },
      })
    }
    // the short details complex() would give, without reading the content (for a lazy node's row)
    function complexDetails(ct) {
      const parts = []
      if (ct.getAttribute("mixed") === "true") parts.push("mixed text")
      if (ct.getAttribute("abstract") === "true") parts.push("abstract")
      const cc = kid(ct, "complexContent")
      const d = cc && (kid(cc, "extension") || kid(cc, "restriction"))
      if (d && d.getAttribute("base")) parts.push((d.localName === "extension" ? "extends " : "restricts ") + local(d.getAttribute("base")))
      return parts.join(", ")
    }

    /* simple types: a short description of the rules */

    function describeSimple(st, seen = new Set()) {
      if (!st) return ""
      const r = kid(st, "restriction")
      if (r) {
        const parts = []
        const base = r.getAttribute("base")
        let baseText = ""
        if (base) {
          if (isBuiltin(base, r)) baseText = local(base)
          else if (get("simpleType", base, r) && !seen.has(qkey(base, r))) {
            seen.add(qkey(base, r))
            const inner = describeSimple(get("simpleType", base, r), seen)
            baseText = local(base) + (inner ? " (" + inner + ")" : "")
          } else baseText = local(base)
        } else if (kid(r, "simpleType")) baseText = describeSimple(kid(r, "simpleType"), seen)
        if (baseText) parts.push(baseText)
        const facet = (name) => kids(r, name).map((f) => f.getAttribute("value"))
        const len = facet("length")[0]
        const minL = facet("minLength")[0]
        const maxL = facet("maxLength")[0]
        if (len != null) parts.push(`${len} chars`)
        else if (minL != null || maxL != null) parts.push(`${minL ?? 0}..${maxL ?? ""} chars`)
        for (const p of facet("pattern")) parts.push("pattern " + p)
        const enums = facet("enumeration")
        if (enums.length) parts.push(enums.length <= 8 ? enums.join(" | ") : enums.slice(0, 8).join(" | ") + ` | … (${enums.length})`)
        const range = (lo, hi, a, b) => {
          const x = facet(lo)[0]
          const y = facet(hi)[0]
          if (x != null || y != null) parts.push(`${x != null ? a + x : ""}${x != null && y != null ? ", " : ""}${y != null ? b + y : ""}`)
        }
        range("minInclusive", "maxInclusive", "≥ ", "≤ ")
        range("minExclusive", "maxExclusive", "> ", "< ")
        const td = facet("totalDigits")[0]
        const fd = facet("fractionDigits")[0]
        if (td != null) parts.push(`${td} digits`)
        if (fd != null) parts.push(`${fd} decimals`)
        return parts.join(", ")
      }
      const l = kid(st, "list")
      if (l) return "list of " + (l.getAttribute("itemType") ? local(l.getAttribute("itemType")) : describeSimple(kid(l, "simpleType"), seen))
      const u = kid(st, "union")
      if (u) {
        const members = (u.getAttribute("memberTypes") || "").split(/\s+/).filter(Boolean).map(local)
        for (const s of kids(u, "simpleType")) members.push(describeSimple(s, seen) || "anonymous")
        return "one of: " + members.join(" | ")
      }
      return ""
    }

    /* simple types: the same rules as data (for the design-time checks) */

    const NUMS = ["length", "minLength", "maxLength", "totalDigits", "fractionDigits"]
    // st: an xs:simpleType (or an xs:simpleContent) element; returns the facets, the base's first, then its own
    function facetsOf(st, seen = new Set()) {
      if (!st) return null
      const r = kid(st, "restriction")
      if (!r) {
        if (kid(st, "list")) return { base: "list" }
        if (kid(st, "union")) return { base: "union" }
        return null
      }
      let f = {} // no "base" when it isn't known (a merge must not overwrite a known one with "")
      const base = r.getAttribute("base")
      if (base && isBuiltin(base, r)) f.base = local(base)
      else if (base && get("simpleType", base, r) && !seen.has(qkey(base, r))) {
        seen.add(qkey(base, r))
        f = { ...(facetsOf(get("simpleType", base, r), seen) || {}) }
      } else if (kid(r, "simpleType")) f = { ...(facetsOf(kid(r, "simpleType"), seen) || {}) }
      for (const name of NUMS) {
        const v = kid(r, name)
        if (v) f[name] = Number(v.getAttribute("value"))
      }
      const pats = kids(r, "pattern").map((x) => x.getAttribute("value"))
      if (pats.length) f.pattern = pats // a restriction's patterns replace the base's (both must match; the stricter is kept)
      const enums = kids(r, "enumeration").map((x) => x.getAttribute("value"))
      if (enums.length) f.enumeration = enums
      return f
    }
    // a type QName's facets: a built-in type, or a global simple type
    function facetsOfType(qname, at) {
      if (isBuiltin(qname, at)) return { base: local(qname) }
      const st = get("simpleType", qname, at)
      return st ? facetsOf(st) : null
    }

    // a type attribute's name and rules
    function typeInfo(qname, at) {
      if (isBuiltin(qname, at)) return { type: builtinName(qname), details: "" }
      const name = local(qname)
      const st = get("simpleType", qname, at)
      if (st) return { type: name, details: describeSimple(st), simple: st }
      const ct = get("complexType", qname, at)
      if (ct) return { type: name, complex: ct, key: qkey(qname, at) }
      warnings.push(`Unknown type "${qname}".`)
      return { type: qname, details: "unknown type" }
    }

    /* elements, attributes and content models */

    // stack: the names of the types and global elements we're inside, to stop on recursion
    function element(el, stack) {
      const occ = occurs(el)
      let def = el
      if (el.hasAttribute("ref")) {
        const name = local(el.getAttribute("ref"))
        const k = qkey(el.getAttribute("ref"), el)
        def = globals.element[k]
        if (!def) {
          warnings.push(`Unknown element "${el.getAttribute("ref")}".`)
          return node({ kind: "element", name, ...occ, details: "unknown element" })
        }
        if (stack.includes("element:" + k)) return node({ kind: "element", name, ...occ, recursive: true, doc: docOf(def), ns: elementNs(def) })
        stack = stack.concat("element:" + k)
      }
      const n = node({ kind: "element", name: def.getAttribute("name"), ...occ, doc: docOf(el) || docOf(def), ns: elementNs(def) })
      if (!n) return null
      if (def.getAttribute("abstract") === "true") n.details = "abstract"

      if (def.hasAttribute("type")) {
        const t = typeInfo(def.getAttribute("type"), def)
        n.type = t.type
        if (t.complex) {
          if (stack.includes("type:" + t.key)) {
            n.recursive = true
            return n
          }
          const inner = stack.concat("type:" + t.key)
          if (lazyMode && stack.length > 1) {
            // the root's own content is built at once; deeper ones when read
            n.details = complexDetails(t.complex)
            const ct = t.complex
            lazy(n, () => {
              const tmp = { children: [], details: "" }
              const was = lazyMode
              lazyMode = true // deeper elements stay lazy, whatever tree() was called last
              try {
                complex(ct, tmp, inner)
              } finally {
                lazyMode = was
              }
              if (tmp.recursive) n.recursive = true
              return tmp.children
            })
          } else complex(t.complex, n, inner)
          if (!n.doc) n.doc = docOf(t.complex)
        } else {
          n.details = t.details
          n.facets = facetsOfType(def.getAttribute("type"), def)
          if (!n.doc && t.simple) n.doc = docOf(t.simple)
        }
      } else if (kid(def, "complexType")) {
        complex(kid(def, "complexType"), n, stack)
      } else if (kid(def, "simpleType")) {
        n.details = describeSimple(kid(def, "simpleType"))
        n.facets = facetsOf(kid(def, "simpleType"))
      } else {
        n.type = "xs:anyType"
      }
      if (def.hasAttribute("fixed")) n.details = (n.details ? n.details + ", " : "") + "fixed " + def.getAttribute("fixed")
      else if (def.hasAttribute("default")) n.details = (n.details ? n.details + ", " : "") + "default " + def.getAttribute("default")
      if (def.getAttribute("nillable") === "true") n.details = (n.details ? n.details + ", " : "") + "nillable"
      return n
    }

    function attribute(a) {
      let def = a
      if (a.hasAttribute("ref")) {
        def = get("attribute", a.getAttribute("ref"), a)
        if (!def) {
          warnings.push(`Unknown attribute "${a.getAttribute("ref")}".`)
          return node({ kind: "attribute", name: local(a.getAttribute("ref")), details: "unknown attribute" })
        }
      }
      const use = a.getAttribute("use") || "optional"
      if (use === "prohibited") return null
      const n = node({ kind: "attribute", name: def.getAttribute("name"), min: use === "required" ? 1 : 0, max: 1, doc: docOf(a) || docOf(def), ns: attributeNs(def) })
      if (!n) return null
      if (def.hasAttribute("type")) {
        const t = typeInfo(def.getAttribute("type"), def)
        n.type = t.type
        n.details = t.details || ""
        n.facets = facetsOfType(def.getAttribute("type"), def)
      } else if (kid(def, "simpleType")) {
        n.details = describeSimple(kid(def, "simpleType"))
        n.facets = facetsOf(kid(def, "simpleType"))
      } else n.type = "xs:anySimpleType"
      const fd = a.getAttribute("fixed") ?? def.getAttribute("fixed")
      const dv = a.getAttribute("default") ?? def.getAttribute("default")
      if (fd != null) n.details = (n.details ? n.details + ", " : "") + "fixed " + fd
      else if (dv != null) n.details = (n.details ? n.details + ", " : "") + "default " + dv
      return n
    }

    // the attributes of a complexType, extension or restriction (and attribute groups, followed)
    function attributes(el, out, seen = new Set()) {
      for (const c of kids(el, "attribute", "attributeGroup", "anyAttribute")) {
        if (c.localName === "attribute") push(out, attribute(c))
        else if (c.localName === "anyAttribute") push(out, node({ kind: "anyAttribute", name: "any attribute", min: 0, max: 1, details: c.getAttribute("namespace") || "##any" }))
        else {
          const name = qkey(c.getAttribute("ref"), c)
          const g = globals.attributeGroup[name]
          if (!g) warnings.push(`Unknown attribute group "${c.getAttribute("ref")}".`)
          else if (!seen.has(name)) attributes(g, out, new Set(seen).add(name))
        }
      }
    }

    // sequence / choice / all / group ref / any → a list of nodes. A plain sequence that occurs once is flattened.
    function particle(p, stack, out, flatten) {
      const name = p.localName
      if (name === "element") return push(out, element(p, stack))
      if (name === "any") return push(out, node({ kind: "any", name: "any element", ...occurs(p), details: p.getAttribute("namespace") || "##any" }))
      if (name === "group") {
        const gname = local(p.getAttribute("ref"))
        const gkey = qkey(p.getAttribute("ref"), p)
        const g = globals.group[gkey]
        if (!g) {
          warnings.push(`Unknown group "${p.getAttribute("ref")}".`)
          return
        }
        if (stack.includes("group:" + gkey)) return push(out, node({ kind: "sequence", name: gname, ...occurs(p), recursive: true }))
        const inner = kids(g, "sequence", "choice", "all")[0]
        if (!inner) return
        const occ = occurs(p)
        // the group's own compositor, with the occurrences from where it's used
        const n = node({ kind: inner.localName, name: "group " + gname, ...occ, doc: docOf(g) })
        if (!n) return
        for (const c of kids(inner, "element", "sequence", "choice", "all", "group", "any")) particle(c, stack.concat("group:" + gkey), n.children, false)
        return push(out, n)
      }
      if (name === "sequence" || name === "choice" || name === "all") {
        const occ = occurs(p)
        if (flatten && name !== "choice" && occ.min === 1 && occ.max === 1) {
          for (const c of kids(p, "element", "sequence", "choice", "all", "group", "any")) particle(c, stack, out, true)
          return
        }
        const n = node({ kind: name, name, ...occ, doc: docOf(p) })
        if (!n) return
        for (const c of kids(p, "element", "sequence", "choice", "all", "group", "any")) particle(c, stack, n.children, true)
        return push(out, n)
      }
    }

    function content(el, stack, out) {
      for (const c of kids(el, "sequence", "choice", "all", "group")) particle(c, stack, out, true)
    }

    // fills n.children (attributes first, then the content) and n.details from a complexType
    function complex(ct, n, stack) {
      const attrs = []
      const items = []
      if (ct.getAttribute("mixed") === "true") n.details = "mixed text"
      if (ct.getAttribute("abstract") === "true") n.details = (n.details ? n.details + ", " : "") + "abstract"
      const cc = kid(ct, "complexContent")
      const sc = kid(ct, "simpleContent")
      if (cc) {
        const ext = kid(cc, "extension")
        const res = kid(cc, "restriction")
        const d = ext || res
        if (d) {
          const base = d.getAttribute("base")
          if (ext && base && !isBuiltin(base, d)) {
            const bt = get("complexType", base, d)
            const bk = qkey(base, d)
            if (!bt) warnings.push(`Unknown base type "${base}".`)
            else if (stack.includes("type:" + bk)) n.recursive = true
            else {
              // the base type's attributes and content come first
              const tmp = { children: [], details: "" }
              complex(bt, tmp, stack.concat("type:" + bk))
              for (const c of tmp.children) (c.kind === "attribute" || c.kind === "anyAttribute" ? attrs : items).push(c)
            }
            n.details = (n.details ? n.details + ", " : "") + "extends " + local(base)
          } else if (res && base) n.details = (n.details ? n.details + ", " : "") + "restricts " + local(base)
          attributes(d, attrs)
          content(d, stack, items)
        }
      } else if (sc) {
        const d = kid(sc, "extension") || kid(sc, "restriction")
        if (d) {
          const base = d.getAttribute("base") || ""
          let facets = null
          const bst = base && !isBuiltin(base, d) ? get("simpleType", base, d) : null
          const bct = base && !isBuiltin(base, d) ? get("complexType", base, d) : null
          const bk = base ? qkey(base, d) : ""
          if (base && isBuiltin(base, d)) facets = { base: local(base) }
          else if (bst) facets = facetsOf(bst)
          if (d.localName === "restriction") facets = { ...(facets || {}), ...(facetsOf(sc) || {}) }
          let text = ""
          if (base && isBuiltin(base, d)) text = builtinName(base)
          else if (bst) text = local(base) + (describeSimple(bst) ? ": " + describeSimple(bst) : "")
          else if (bct) {
            // a complexType with simple content: take its attributes and text type
            const tmp = { children: [], details: "" }
            if (!stack.includes("type:" + bk)) complex(bct, tmp, stack.concat("type:" + bk))
            for (const c of tmp.children) (c.kind === "text" ? items : attrs).push(c)
            text = local(base)
            const t = tmp.children.find((c) => c.kind === "text")
            if (t && t.facets) facets = d.localName === "restriction" ? { ...t.facets, ...(facetsOf(sc) || {}) } : t.facets
          } else if (base) text = local(base)
          if (d.localName === "restriction") {
            const facets = describeSimple(sc) // reads the facets of the restriction
            if (facets) text = facets
          }
          attributes(d, attrs)
          if (!items.length) push(items, node({ kind: "text", name: "(text)", min: 1, max: 1, type: text, details: "the element's value", facets }))
        }
      } else {
        attributes(ct, attrs)
        content(ct, stack, items)
      }
      n.children = attrs.concat(items)
    }

    // the global elements; those no other element refers to (ref="…") come first, as they're likely the document
    const mainNs = docs.get(schema).tns
    const referenced = new Set()
    for (const s of docs.keys()) {
      // every xs:element with a ref, at any depth (minidom has getElementsByTagNameNS only on the document)
      const walk = (el) => {
        for (const c of el.children) {
          if (c.namespaceURI === XS && c.localName === "element" && c.hasAttribute("ref")) referenced.add(qkey(c.getAttribute("ref"), c))
          walk(c)
        }
      }
      walk(s)
    }
    const names = [...new Set(mainElements)]
    const roots = names.filter((n) => !referenced.has(key(mainNs, n))).concat(names.filter((n) => referenced.has(key(mainNs, n))))
    return {
      roots,
      warnings,
      // the namespace of the documents (empty: none); a destination's XML writer puts it on the root
      targetNamespace: mainNs,
      // namespace -> the prefix the files use for it (for writing elements of other namespaces)
      namespaces,
      // the files read, the main one first
      files: [...docs.values()].map((d) => d.path).filter(Boolean),
      tree(rootName, o = {}) {
        const el = globals.element[key(mainNs, rootName)]
        if (!el) throw new Error("No global element " + rootName)
        const before = warnings.length
        count = 0
        cut = false
        lazyMode = !!o.lazy
        let t = element(el, ["element:" + key(mainNs, rootName)])
        if (cut && !lazyMode) {
          // too big to build at once: build it lazily (and forget the "cut" warning)
          warnings.length = before
          count = 0
          cut = false
          lazyMode = true
          t = element(el, ["element:" + key(mainNs, rootName)])
        }
        this.lazy = lazyMode
        return t
      },
    }
  }

  // the occurrences as text: 1, 0..1, 1..∞, 0..99
  const occText = (n) => (n.min === n.max ? String(n.min) : `${n.min}..${n.max === Infinity ? "∞" : n.max}`)

  const api = { parse, occText, bundle, isBundle, kindOf, unbundle }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  else root.Xsd = api
})(typeof window !== "undefined" ? window : globalThis)
//# sourceURL=app/mappings/xsd.js
