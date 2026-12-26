// /converter, A3: the design-time checks. For each rule (arc) we know what comes in (the source field's XSD rules, as
// a "shape"), what the steps do to it (each catalog function's `effect`, in functions.js) and what the destination
// allows (its format, M/C, and neighbours like the 2379 date format code). When they don't fit, the rule gets a
// finding with suggested fixes. Pure: no DOM, no network; runs in the browser (window.ConvChecks) and in Node.
//
//   ConvChecks.checkRules(rules, api) -> Map(rule id -> [finding])
//     api: { dest(key) -> structure node, sourceShape(absPath) -> shape | null, contextOf(target) -> abs context,
//            resolve(ctx, path) -> abs path, valueMaps }
//   finding: { code, message, fixes: [{ label, step: { fn, args }, ask? } | { label, datePattern }] }
//   ConvChecks.applyFix(rule, fix, answer) -> a new rule; ConvChecks.accept(rule, code) -> a new rule ("It's fine")
//   ConvChecks.shapeOfSource(facets, optional) -> shape, from the XSD reader's facets
//
// Codes: length, number, digits, fixed, date, optional, value. A rule's `accept: [codes]` hides those findings.
;(function (root) {
  "use strict"

  const inNode = typeof module !== "undefined" && module.exports
  const lib = inNode ? require("./functions.js") : root.ConvFunctions
  const engine = inNode ? require("./engine.js") : root.ConvEngine
  const FUNCTIONS = lib.FUNCTIONS
  const { UNKNOWN, charsOf, wider, union } = lib.shapes

  /* the source: XSD facets -> shape */

  // a simple XSD pattern (no groups) -> { minLen, maxLen, chars }, or null when it's too complex to read
  function analyzePattern(p) {
    if (/[()]/.test(p)) return null
    const alts = []
    for (const alt of p.split(/(?<!\\)\|/)) {
      let min = 0
      let max = 0
      let chars = null
      let i = 0
      while (i < alt.length) {
        let c
        const ch = alt[i]
        if (ch === "[") {
          const end = alt.indexOf("]", i + 1)
          if (end < 0) return null
          c = classChars(alt.slice(i + 1, end))
          i = end + 1
        } else if (ch === "\\") {
          const e = alt[i + 1]
          c = e === "d" ? "digits" : "wsSDW".includes(e) ? "any" : charsOf([e]) || "any"
          i += 2
        } else if (ch === ".") {
          c = "any"
          i++
        } else if ("*+?{".includes(ch)) return null // a quantifier without an atom
        else {
          c = charsOf([ch]) || "any"
          i++
        }
        // the quantifier
        let lo = 1
        let hi = 1
        const q = /^(?:\{(\d+)(,(\d*))?\}|[?*+])/.exec(alt.slice(i))
        if (q) {
          if (q[0] === "?") (lo = 0), (hi = 1)
          else if (q[0] === "*") (lo = 0), (hi = Infinity)
          else if (q[0] === "+") (lo = 1), (hi = Infinity)
          else {
            lo = Number(q[1])
            hi = q[2] === undefined ? lo : q[3] === "" ? Infinity : Number(q[3])
          }
          i += q[0].length
        }
        min += lo
        max += hi
        chars = chars ? wider(chars, c) : c
      }
      alts.push({ minLen: min, maxLen: max, chars: chars || "any" })
    }
    return {
      minLen: Math.min(...alts.map((a) => a.minLen)),
      maxLen: Math.max(...alts.map((a) => a.maxLen)),
      chars: alts.map((a) => a.chars).reduce(wider),
    }
  }
  function classChars(t) {
    if (t.startsWith("^")) return "any"
    const digits = /0-9|\\d/.test(t)
    const letters = /A-Z|a-z/.test(t)
    const rest = t.replace(/0-9|\\d|A-Z|a-z/g, "")
    if (rest) return "any"
    return digits && letters ? "any" : digits ? "digits" : letters ? "letters" : "any"
  }

  const NUMBERS = /^(decimal|integer|int|long|short|byte|nonNegativeInteger|positiveInteger|negativeInteger|nonPositiveInteger|unsignedLong|unsignedInt|unsignedShort|unsignedByte|double|float)$/
  const UNSIGNED = /^(nonNegativeInteger|positiveInteger|unsignedLong|unsignedInt|unsignedShort|unsignedByte)$/

  function shapeOfSource(facets, optional) {
    if (!facets || !facets.base && !facets.maxLength && !facets.length && !facets.pattern && !facets.enumeration) return { kind: "unknown", optional }
    const b = facets.base || "string"
    if (NUMBERS.test(b)) return { kind: "number", chars: UNSIGNED.test(b) ? "digits" : "numeric", maxDigits: facets.totalDigits, optional }
    if (b === "date") return { kind: "date", optional }
    if (b === "dateTime") return { kind: "datetime", optional }
    if (b === "time") return { kind: "time", optional }
    if (b === "boolean") return { kind: "bool", values: ["true", "false"], optional }
    if (b === "list" || b === "union") return { kind: "unknown", optional }
    const sh = { kind: "text", chars: "any", optional }
    if (facets.length != null) sh.minLen = sh.maxLen = facets.length
    if (facets.maxLength != null) sh.maxLen = facets.maxLength
    if (facets.minLength != null) sh.minLen = facets.minLength
    for (const p of facets.pattern || []) {
      const a = analyzePattern(p)
      if (!a) continue
      if (a.maxLen !== Infinity && (sh.maxLen == null || a.maxLen < sh.maxLen)) sh.maxLen = a.maxLen
      if (sh.minLen == null || a.minLen > sh.minLen) sh.minLen = a.minLen
      sh.chars = a.chars
    }
    if (facets.enumeration && facets.enumeration.length) {
      sh.values = facets.enumeration.slice()
      sh.maxLen = Math.max(...sh.values.map((v) => v.length))
      sh.chars = charsOf(sh.values)
    }
    return sh
  }

  /* an expression -> shape */

  function constShape(v) {
    const t = String(v)
    return { kind: "text", values: [t], maxLen: t.length, minLen: t.length, chars: charsOf([t]) }
  }

  function shapeOf(expr, ctx, api) {
    if (expr === undefined || expr === null) return UNKNOWN
    if (typeof expr !== "object") return constShape(expr)
    if (Array.isArray(expr)) return expr.length ? expr.map((e) => shapeOf(e, ctx, api)).reduce((a, b) => union(a, b)) : UNKNOWN
    if (expr.pipe !== undefined) {
      const base = Object.assign({}, expr)
      delete base.pipe
      return (Array.isArray(expr.pipe) ? expr.pipe : []).reduce((sh, step) => {
        const f = step && FUNCTIONS[step.fn]
        if (!f || !f.effect || f.pipeArg === null) return UNKNOWN
        const args = (step.args || []).map((a) => shapeOf(a, ctx, api))
        args.splice(Math.min(f.pipeArg || 0, args.length), 0, sh) // the value at the function's pipeArg
        return f.effect(args, { valueMaps: api.valueMaps })
      }, shapeOf(base, ctx, api))
    }
    if (typeof expr.src === "string") {
      const sh = api.sourceShape(api.resolve(ctx, expr.src)) || UNKNOWN
      return expr.src.includes("[]") ? Object.assign({}, sh, { list: true }) : sh
    }
    if (typeof expr.map === "string") return Object.assign({}, shapeOf(expr.expr, api.resolve(ctx, expr.map), api), { list: true })
    if (expr.fn !== undefined) {
      const f = FUNCTIONS[expr.fn]
      if (!f || !f.effect) return UNKNOWN
      return f.effect((expr.args || []).map((a) => shapeOf(a, ctx, api)), { valueMaps: api.valueMaps })
    }
    return UNKNOWN
  }

  /* the checks */

  // 2379, the date/time/period format code -> the formatDate pattern, and its name in the directory
  const DATE_CODES = {
    101: ["yyMMdd", "YYMMDD"],
    102: ["yyyyMMdd", "CCYYMMDD"],
    201: ["yyMMddHHmm", "YYMMDDHHMM"],
    203: ["yyyyMMddHHmm", "CCYYMMDDHHMM"],
    204: ["yyyyMMddHHmmss", "CCYYMMDDHHMMSS"],
    401: ["HHmm", "HHMM"],
  }

  const parseFormat = (f) => {
    const m = /^(a|n|an)(\.\.)?(\d+)$/.exec(f || "")
    return m ? { type: m[1], fixed: !m[2], max: Number(m[3]) } : null
  }
  const nodeKeyOf = (target) => String(target || "").replace(/\[[^\]]*\]/g, "")
  const usesSource = (expr) => expr !== null && typeof expr === "object" && /"(src|map)"\s*:/.test(JSON.stringify(expr))
  const lastId = (target) => target.slice(target.lastIndexOf("/") + 1).replace(/#\d+$/, "")

  function checkRules(rules, api) {
    const out = new Map()
    // the segment a target is in, with its instance labels: "SG2[BY]/NAD/C082/3039" -> "SG2[BY]/NAD"
    const segmentOf = (target) => {
      const parts = target.split("/")
      for (let i = parts.length; i > 0; i--) {
        const t = parts.slice(0, i).join("/")
        const n = api.dest(nodeKeyOf(t))
        if (n && n.type === "segment") return t
      }
      return ""
    }
    for (const rule of rules) {
      if (rule.expr === undefined || typeof rule.target !== "string") continue
      const key = nodeKeyOf(rule.target)
      const node = api.dest(key)
      if (!node || node.type !== "element") continue
      const parent = api.dest(key.slice(0, key.lastIndexOf("/")))
      const composite = parent && parent.type === "composite" ? parent : null
      const seg = segmentOf(rule.target)
      const inSeg = rules.filter((r) => r !== rule && seg && r.target.startsWith(seg + "/"))
      const sh = shapeOf(rule.expr, api.contextOf(rule.target), api)
      // a conditional composite is still written when other rules fill it (e.g. NAD C082/3055 = "9")
      const compTarget = composite ? rule.target.slice(0, rule.target.lastIndexOf("/")) : ""
      const found = check(rule, node, {
        shape: sh,
        repeats: parent ? parent.children.filter((c) => c.id === node.id).length : 1,
        first: !/#\d+$/.test(key),
        compositeWritten: !composite || composite.min >= 1 || inSeg.some((r) => r.target.startsWith(compTarget + "/")),
        siblingConst: (id) => {
          const r = inSeg.find((x) => lastId(x.target) === id && x.expr !== null && typeof x.expr !== "object")
          return r ? String(r.expr) : undefined
        },
        fedElsewhere: inSeg.some((r) => usesSource(r.expr)) || rules.some((r) => r.target === seg && r.when !== undefined),
      })
      const accepted = new Set(rule.accept || [])
      const list = found.filter((f) => !accepted.has(f.code))
      if (list.length) out.set(rule.id, list)
    }
    return out
  }

  function check(rule, node, c) {
    const sh = c.shape
    const fmt = parseFormat(node.format)
    const id = node.id
    const out = []
    const add = (code, message, fixes = []) => out.push({ code, message, fixes })
    const cut = (max) => {
      const fixes = []
      if (c.repeats > 1 && c.first && !sh.list) fixes.push({ label: `Split into ${c.repeats} × ${max} (fills the ${c.repeats} repeats of ${id})`, step: { fn: "split", args: [max, c.repeats] } })
      fixes.push({ label: `Cut at ${max} characters (the rest is lost)`, step: { fn: "truncate", args: [max] } })
      return fixes
    }

    // known values (constants, code lists, value maps): checked one by one, nothing else to guess
    if (sh.values && sh.values.length && sh.kind !== "bool") {
      for (const v of [...new Set(sh.values)]) {
        const p = engine.checkFormat(v, node.format)
        if (p) add("value", `The value "${v}" doesn't fit ${id}: ${p}.`)
      }
      return out
    }

    if (fmt && fmt.type !== "n") {
      if (sh.kind === "text") {
        if (sh.maxLen != null && sh.maxLen > fmt.max) add("length", `Up to ${sh.maxLen} characters, but ${id} allows ${fmt.max}.`, cut(fmt.max))
        else if (sh.maxLen == null && !sh.code && fmt.max <= 35)
          add("length", `The length is unknown (the source has no maximum length), and ${id} allows only ${fmt.max} characters.`, cut(fmt.max))
      } else if (sh.kind === "number" && sh.maxDigits != null && sh.maxDigits > fmt.max) {
        add("length", `Up to ${sh.maxDigits} digits, but ${id} allows ${fmt.max} characters.`)
      }
    }
    if (fmt && fmt.type === "n") {
      if (sh.kind === "text" && sh.chars !== "digits" && sh.chars !== "numeric")
        add("number", `The value is text, but ${id} must be a number (${node.format}).`, [
          { label: 'Read it as a number with "," as decimal mark (1.234,50)', step: { fn: "parseNumber", args: [","] } },
          { label: 'Read it as a number with "." as decimal mark (1,234.50)', step: { fn: "parseNumber", args: ["."] } },
        ])
      else if (sh.kind === "date" || sh.kind === "datetime" || sh.kind === "time") add("number", `A date or time can't go into ${id}: it must be a number (${node.format}).`)
      const digits = sh.maxDigits != null ? sh.maxDigits : sh.chars === "digits" || sh.chars === "numeric" ? sh.maxLen : undefined
      if (digits != null && digits > fmt.max) add("digits", `Up to ${digits} digits, but ${id} allows ${fmt.max}.`)
    }
    if (fmt && fmt.fixed && (sh.kind === "text" || sh.kind === "number") && !(sh.minLen === fmt.max && sh.maxLen === fmt.max))
      add("fixed", `${id} must have exactly ${fmt.max} characters (${node.format}).`, fmt.type === "n" ? [{ label: `Fill with zeros on the left to ${fmt.max}`, step: { fn: "padLeft", args: [fmt.max] } }] : [])

    // dates: 2380 is read with the format code in 2379 (DTM/C507)
    if (id === "2380") {
      const code = c.siblingConst("2379")
      const want = DATE_CODES[code]
      if (want) {
        if (sh.kind === "date" || sh.kind === "datetime")
          add("date", `The source is an ISO ${sh.kind === "date" ? "date (2026-11-21)" : "date and time"}, but 2379 = ${code} expects ${want[1]}.`, [
            { label: `Convert it to ${want[1]}`, step: { fn: "formatDate", args: ["iso", want[0]] } },
          ])
        else if (sh.datePattern && sh.datePattern !== want[0])
          add("date", `The date is written as ${sh.datePattern}, but 2379 = ${code} expects ${want[1]} (${want[0]}).`, [{ label: `Write it as ${want[0]}`, datePattern: want[0] }])
      }
    }

    // an optional source into a mandatory element, in a segment that other source fields write anyway
    if (node.min >= 1 && c.compositeWritten && sh.optional && c.fedElsewhere)
      add("optional", `The source is optional, but ${id} is mandatory: when it's missing, the segment is written without it (an error).`, [
        { label: "Add a default value", ask: "Default value", step: { fn: "default", args: [] } },
      ])
    return out
  }

  /* fixes */

  function applyFix(rule, fix, answer) {
    const r = JSON.parse(JSON.stringify(rule))
    if (fix.step) {
      const step = { fn: fix.step.fn }
      const args = fix.step.args.concat(fix.ask ? [answer == null ? "" : answer] : [])
      if (args.length) step.args = args
      if (r.expr === null || typeof r.expr !== "object" || Array.isArray(r.expr)) return r // a constant has no pipeline
      r.expr.pipe = (Array.isArray(r.expr.pipe) ? r.expr.pipe : []).concat(step)
      return r
    }
    if (fix.datePattern) {
      const walk = (e) => {
        if (!e || typeof e !== "object") return
        if (e.fn === "formatDate" && Array.isArray(e.args)) e.args[2] = fix.datePattern
        if (e.fn === "runDate" && Array.isArray(e.args)) e.args[0] = fix.datePattern
        for (const s of Array.isArray(e.pipe) ? e.pipe : []) {
          if (s.fn === "formatDate" && Array.isArray(s.args)) s.args[1] = fix.datePattern
          if (s.fn === "runDate") s.args = [fix.datePattern]
        }
        ;(e.args || []).forEach(walk)
      }
      walk(r.expr)
    }
    return r
  }

  function accept(rule, code) {
    const r = Object.assign({}, rule)
    r.accept = [...new Set((rule.accept || []).concat(code))]
    return r
  }

  const api = { checkRules, applyFix, accept, shapeOfSource, shapeOf, analyzePattern, DATE_CODES }
  if (inNode) module.exports = api
  else root.ConvChecks = api
})(typeof window !== "undefined" ? window : globalThis)
//# sourceURL=app/mappings/checks.js
