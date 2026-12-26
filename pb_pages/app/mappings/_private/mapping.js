// /converter, step 2: the mapping model, without UI. Rules use the edi_converter repo's format
// (pb_hooks/lib/mapping/engine.js), so its engine can run them in step 3:
//
//   { id: "bgm-1004",      target: "BGM/1004",           expr: { src: "Number" } }
//   { id: "sg25",          target: "SG25",               forEach: "Lines.Line" }
//   { id: "sg25-lin-7140", target: "SG25/LIN/C212/7140", expr: { src: "Item" } }      (relative to the Line)
//   { id: "nad-by",        target: "SG2[BY]",            context: "Buyer" }           ([label]: an instance)
//
// Source paths describe the XML as the object step 3 will make of it: the root element's content is the root
// object; a child element is a property (an array when it can repeat, maxOccurs > 1); an attribute is "@name"; the
// text of an element that also has attributes is "#text". So: "Lines.Line" (an array), "Lines.Line[].Item" (a list
// of all items), "Quantity.#text", "Quantity.@unit". Inside a forEach or context, `src` is relative to the item or
// object; "/x" starts at the root again.
;(function (root) {
  "use strict"

  /* source: what can be dragged */

  // seg: { name, rep } — rep: the element can repeat (an array in the object)
  const pathText = (segs, lastIsArray) =>
    segs.map((s, i) => s.name + (s.rep && !(lastIsArray && i === segs.length - 1) ? "[]" : "")).join(".")

  /* target: paths in the EDIFACT structure */

  // the key of each node: "SG25/LIN/C212/7140"; a second child with the same id gets "#2" (the repo's #n)
  function targetKeys(tree) {
    const walk = (list, prefix) => {
      const seen = {}
      for (const n of list) {
        const id = n.type === "segment" ? n.tag : n.id
        seen[id] = (seen[id] || 0) + 1
        const part = id + (seen[id] > 1 ? "#" + seen[id] : "")
        n.key = prefix ? prefix + "/" + part : part
        walk(n.lazy ? [] : n.children || [], n.key) // a lazy record sets its children's keys when it builds them
      }
    }
    walk(tree, "")
  }

  // "SG2[BY]/NAD/3035" -> "SG2/NAD/3035": the node a rule's target is on (instances share the node)
  const nodeKeyOf = (target) => String(target || "").replace(/\[[^\]]*\]/g, "")
  // "SG2[BY]/NAD/3035" -> "SG2[BY]/NAD": the parent of a rule's target, with its instance labels
  const parentTarget = (target) => (target.includes("/") ? target.slice(0, target.lastIndexOf("/")) : "")

  /* resolving rules: which source fields does a rule read? */

  // "Lines.Line[].Item" in the context "Lines.Line" -> "Lines.Line.Item" (names only, no [])
  // (a filter, "SG2[NAD.3035=BY]", is left out too: the link goes to the field)
  function resolve(ctxAbs, path) {
    const p = String(path).replace(/\[[^\]]*\]/g, "")
    if (p.startsWith("/")) return p.slice(1)
    if (!ctxAbs) return p
    return p ? ctxAbs + "." + p : ctxAbs
  }

  // the absolute source path a target (rule target, with labels) is in: the nearest forEach/context above it
  function contextOf(rules, target, own) {
    let t = own ? target : parentTarget(target)
    const chain = []
    while (t) {
      const loop = (x) => x.forEach != null || x.context != null
      // the exact instance first; a tree node without labels takes the first instance's context
      const r = rules.find((x) => x.target === t && loop(x)) || rules.find((x) => nodeKeyOf(x.target) === t && loop(x))
      if (r) chain.unshift(r.forEach != null ? r.forEach : r.context)
      t = parentTarget(t)
    }
    let abs = ""
    for (const p of chain) abs = resolve(abs, p)
    return abs
  }

  // every source path an expression reads, absolute: { src }, { map, expr }, { fn, args }
  function exprSources(expr, ctxAbs, out) {
    if (expr === null || typeof expr !== "object") return out
    if (Array.isArray(expr)) {
      expr.forEach((x) => exprSources(x, ctxAbs, out))
      return out
    }
    if (typeof expr.src === "string") out.push(resolve(ctxAbs, expr.src))
    if (typeof expr.map === "string") {
      const m = resolve(ctxAbs, expr.map)
      out.push(m)
      exprSources(expr.expr, m, out)
    }
    ;(expr.args || []).forEach((x) => exprSources(x, ctxAbs, out))
    // a pipeline's steps may read other fields too
    if (Array.isArray(expr.pipe)) for (const step of expr.pipe) ((step && step.args) || []).forEach((x) => exprSources(x, ctxAbs, out))
    return out
  }

  // a rule's links: { sources: [absolute paths], kind: "value" | "loop", fx: bool }
  function linksOf(rules, rule) {
    const ctx = contextOf(rules, rule.target, false)
    const sources = []
    let kind = "value"
    if (rule.forEach != null || rule.context != null) {
      sources.push(resolve(ctx, rule.forEach != null ? rule.forEach : rule.context))
      kind = "loop"
    }
    if (rule.expr !== undefined) exprSources(rule.expr, ctx, sources)
    if (rule.when !== undefined) exprSources(rule.when, ctx, sources)
    const plain = rule.expr !== null && typeof rule.expr === "object" && typeof rule.expr.src === "string" && Object.keys(rule.expr).length === 1
    const fx = rule.expr !== undefined && !plain && sources.length > 0
    return { sources: [...new Set(sources)], kind, fx }
  }

  /* dropping a source field on a target node */

  // src: { segs, kind: "element" | "attribute" | "text", repeat, complex, hasText, isRoot }
  // tgt: the structure node ({ type, key, … })
  // -> { ok: true, change: { target, set: { expr | forEach | context } } } or { ok: false, why }
  function drop(rules, src, tgt) {
    if (!src || src.isRoot) return { ok: false, why: "The root element is the whole document: drop one of its children." }
    if (tgt.type === "composite") return { ok: false, why: `${tgt.key} is a composite: drop on one of its data elements.` }
    const ctx = contextOf(rules, tgt.key, false)
    const abs = src.segs.map((s) => s.name).join(".")
    // the path from the context: relative when the field is inside it, from the root ("/…") when it isn't
    const rel = (segs, lastIsArray) => {
      const names = segs.map((s) => s.name)
      const ctxNames = ctx ? ctx.split(".") : []
      const inside = ctxNames.every((n, i) => names[i] === n) && names.length >= ctxNames.length
      if (inside) return pathText(segs.slice(ctxNames.length), lastIsArray)
      return "/" + pathText(segs, lastIsArray)
    }

    if (tgt.type === "element") {
      let segs = src.segs
      if (src.kind === "element" && src.complex) {
        if (!src.hasText) return { ok: false, why: `${abs} has child elements, so it has no single value: drop one of its fields.` }
        segs = segs.concat({ name: "#text", rep: false })
      }
      const path = rel(segs, false)
      if (path.startsWith("/") && !ctx) return { ok: true, change: { target: tgt.key, set: { expr: { src: path.slice(1) } } } }
      return { ok: true, change: { target: tgt.key, set: { expr: { src: path } } } }
    }

    // a group or segment: an array makes one instance per item (forEach), an object one instance (context)
    if (src.kind !== "element") return { ok: false, why: `${abs} is a single value: drop it on one of ${tgt.key}'s data elements.` }
    if (src.repeat) {
      const path = rel(src.segs, true)
      return { ok: true, change: { target: tgt.key, set: { forEach: !ctx && path.startsWith("/") ? path.slice(1) : path } } }
    }
    if (src.complex) {
      const path = rel(src.segs, false)
      return { ok: true, change: { target: tgt.key, set: { context: !ctx && path.startsWith("/") ? path.slice(1) : path } } }
    }
    return { ok: false, why: `${abs} is a single value: drop it on one of ${tgt.key}'s data elements.` }
  }

  // a new id from the target: "SG25/LIN/C212/7140" -> "sg25-lin-c212-7140" (unique)
  function newId(rules, target) {
    const base = target.toLowerCase().replace(/\[([^\]]*)\]/g, "-$1").replace(/[#/]/g, "-").replace(/[^a-z0-9_.-]/g, "").replace(/-+/g, "-") || "rule"
    const ids = new Set(rules.map((r) => r.id))
    let id = base
    for (let i = 2; ids.has(id); i++) id = base + "-" + i
    return id
  }

  // applies a drop: updates the rule on that exact target, or adds one. Returns the new rules and the rule.
  function apply(rules, change) {
    const out = rules.map((r) => Object.assign({}, r))
    let rule = out.find((r) => r.target === change.target)
    if (!rule) {
      rule = { id: newId(out, change.target), target: change.target }
      out.push(rule)
    }
    if (change.set.expr !== undefined) rule.expr = change.set.expr
    if (change.set.forEach !== undefined) {
      rule.forEach = change.set.forEach
      delete rule.context
    }
    if (change.set.context !== undefined) {
      rule.context = change.set.context
      delete rule.forEach
    }
    return { rules: out, rule }
  }

  root.Mapping = { targetKeys, nodeKeyOf, contextOf, linksOf, drop, apply, newId, resolve }
})(window)
//# sourceURL=app/mappings/mapping.js
