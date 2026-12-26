// Generic mapping engine: applies a mapping (rules as JSON data) to a source
// object and writes the message as EDIFACT-XML (M_ORDERS, G_SG25, S_LIN,
// C_C212, D_7140: the names of edi_converter's tools/structure-xsd.cjs), for
// edifact-write.js to write as EDIFACT text.
// From edi_converter (pb_hooks/lib/mapping/engine.js). Changed here: the XML
// writer instead of segment text (the module writes UNH and UNT), and the
// wrapper: it runs in the browser (window.ConvEngine), Node and PocketPages.
;(function (root) {
//
// A mapping is { name, source, target, rules: [...] }. Each rule has a stable
// `id` and a `target` path in the target structure:
//
//   "SG25/SG28/PRI/C509/5118"   groups, segment, composite, element
//   "SG2[BY]/NAD/3035"          [label]: a separate instance of a repeating
//                               group or segment; instances are written in
//                               the order their labels first appear
//   "PIA/C212#2/7140"           #n: the n-th child with that id (default 1)
//
// Rules on a group or segment control its instances:
//   { forEach: "lines" }        one instance per array item, `src` paths
//                               inside are relative to the item
//   { context: "buyer" }        one instance for that object, none if empty
//   { when: <expr> }            only if the expression is true
// Rules on an element give its value: { expr: <expr> }. An array value fills
// the repeats of the element (e.g. FTX C108/4440 x5).
//
// Expressions:
//   "220", 3                    constant
//   { src: "buyer.gln" }        path in the current context; "/x" starts at
//                               the root, "lines[].price" collects a list
//   { map: "/lines", expr }     evaluates expr for every item, gives a list
//   { fn: "formatDate", args }  function from functions.js
//   { src: "note", pipe: [{ fn: "trim" }, { fn: "truncate", args: [70] }] }
//                               a pipeline: the expression without `pipe` gives the value, then each step is
//                               called with the value as its first argument (any expression may have a pipe)
//
// A segment is written when at least one of its elements that reads the
// source (src/map) has a value: constants alone don't create segments, and
// neither does position(). A `when` on the segment overrides this. A group is written when it has at
// least one segment. UNH and UNT are written by the engine.

const lib = typeof module !== 'undefined' && module.exports ? require('./functions.js') : root.ConvFunctions

const FUNCTIONS = lib.FUNCTIONS
const isEmpty = lib.isEmpty
const AUTO = { UNH: true, UNT: true }

const keyOf = (node) => (node.type === 'segment' ? node.tag : node.id)

/* ------------------------------------------------------------------------ */
/* EDIFACT-XML names, as tools/structure-xsd.cjs makes them                 */
/* ------------------------------------------------------------------------ */

// Consecutive repeats of the same child share one name (FTX C108 D_4440 x5);
// a later, non-consecutive repeat gets a suffix (D_1131_2, S_MOA_2).
const NAMES = new WeakMap()
function namesOf(parent) {
  let names = NAMES.get(parent)
  if (names) return names
  names = new Map()
  const seen = {}
  let lastBase = null
  let lastName = null
  ;(parent.children || []).forEach((n) => {
    const base = (n.type === 'group' ? 'G_' : n.type === 'segment' ? 'S_' : n.type === 'composite' ? 'C_' : 'D_') + keyOf(n)
    if (base !== lastBase) {
      seen[base] = (seen[base] || 0) + 1
      lastName = seen[base] > 1 ? base + '_' + seen[base] : base
      lastBase = base
    }
    names.set(n, lastName)
  })
  NAMES.set(parent, names)
  return names
}

const xmlText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const tagged = (name, inner) => '<' + name + '>' + inner + '</' + name + '>'

/* ------------------------------------------------------------------------ */
/* Compile: resolve rule targets against the structure                      */
/* ------------------------------------------------------------------------ */

// A map node is one instance of a structure group or segment:
// { node, label, path, rule, instances: Map(child node -> [map node]), leaves: Map(element node -> rule) }
function mapNode(node, label, path) {
  return { node: node, label: label, path: path, rule: null, instances: new Map(), leaves: new Map() }
}

// the expression without its pipeline, and the pipeline's steps (or null)
function splitPipe(expr) {
  if (expr === null || typeof expr !== 'object' || Array.isArray(expr) || expr.pipe === undefined) return { base: expr, pipe: null }
  const base = Object.assign({}, expr)
  delete base.pipe
  return { base: base, pipe: expr.pipe }
}

function usesSource(expr) {
  if (expr === null || typeof expr !== 'object') return false
  if (Array.isArray(expr)) return expr.some(usesSource)
  if (expr.pipe !== undefined) {
    const p = splitPipe(expr)
    return usesSource(p.base) || (Array.isArray(p.pipe) && p.pipe.some((step) => (step && step.args || []).some(usesSource)))
  }
  if (expr.src !== undefined || expr.map !== undefined) return true
  return (expr.args || []).some(usesSource)
}

function checkExpr(expr, fail) {
  if (expr === null || typeof expr !== 'object') return
  if (Array.isArray(expr)) return expr.forEach((e) => checkExpr(e, fail))
  if (expr.pipe !== undefined) {
    const p = splitPipe(expr)
    if (!Array.isArray(p.pipe)) return fail('pipe must be a list of steps')
    if (!Object.keys(p.base).length) fail('a pipe needs a value to start from (src, map or fn)')
    else checkExpr(p.base, fail)
    p.pipe.forEach((step, i) => {
      if (!step || typeof step !== 'object' || typeof step.fn !== 'string') return fail('pipe step ' + (i + 1) + ' must be { fn, args }')
      if (!FUNCTIONS[step.fn]) return fail('unknown function "' + step.fn + '" in pipe step ' + (i + 1))
      if (FUNCTIONS[step.fn].pipeArg === null) return fail(step.fn + ' takes no value, so it can\'t be a pipe step (step ' + (i + 1) + ')')
      if (step.args !== undefined && !Array.isArray(step.args)) return fail('pipe step ' + (i + 1) + ': args must be a list')
      ;(step.args || []).forEach((e) => checkExpr(e, fail))
    })
    return
  }
  if (expr.src !== undefined) {
    if (typeof expr.src !== 'string') fail('src must be a path string')
    return
  }
  if (expr.map !== undefined) {
    if (typeof expr.map !== 'string') fail('map must be a path string')
    return checkExpr(expr.expr, fail)
  }
  if (expr.fn !== undefined) {
    if (!FUNCTIONS[expr.fn]) fail('unknown function "' + expr.fn + '"')
    return (expr.args || []).forEach((e) => checkExpr(e, fail))
  }
  fail('expression must be a constant, {src}, {map, expr} or {fn, args}: ' + JSON.stringify(expr))
}

const STEP_RE = /^([A-Za-z0-9]+)(?:\[([^\]]+)\])?(?:#(\d+))?$/

function compile(structure, mapping) {
  const errors = []
  const root = mapNode({ type: 'root', children: structure.tree }, '', '')

  ;(mapping.rules || []).forEach((rule, index) => {
    const id = rule.id || '#' + (index + 1)
    const fail = (message) => errors.push({ rule: id, target: rule.target, message: message })
    if (typeof rule.target !== 'string' || !rule.target) return fail('target is required')

    let current = root // map node of the innermost group/segment
    let node = root.node // structure node reached so far
    let parent = null
    let segmentStep = -1
    let path = ''
    const steps = rule.target.split('/')
    for (let i = 0; i < steps.length; i++) {
      const m = STEP_RE.exec(steps[i])
      if (!m) return fail('invalid path step "' + steps[i] + '"')
      const matches = (node.children || []).filter((c) => keyOf(c) === m[1])
      const child = matches[(m[3] ? Number(m[3]) : 1) - 1]
      if (!child) return fail('"' + steps.slice(0, i + 1).join('/') + '" is not in ' + structure.name)
      if (AUTO[child.tag]) return fail(child.tag + ' is written by the engine')
      path += (path ? '/' : '') + steps[i]
      if (child.type === 'group' || child.type === 'segment') {
        if (current.node !== node) return fail('invalid path')
        const label = m[2] || ''
        const list = current.instances.get(child) || []
        let next = list.find((x) => x.label === label)
        if (!next) {
          next = mapNode(child, label, path)
          list.push(next)
          current.instances.set(child, list)
        }
        current = next
        if (child.type === 'segment') segmentStep = i
      } else if (m[2]) {
        return fail('[label] is only allowed on groups and segments')
      }
      parent = node
      node = child
    }

    if (node.type === 'element') {
      if (rule.expr === undefined) return fail('an element rule needs expr')
      if (current.leaves.has(node)) return fail('element already mapped by rule ' + current.leaves.get(node).id)
      checkExpr(rule.expr, fail)
      // An array value fills this element and its repeats (same id, from here on).
      const from = parent.children.indexOf(node)
      current.leaves.set(node, {
        id: id,
        target: rule.target,
        expr: rule.expr,
        fromSource: usesSource(rule.expr),
        inSegment: '/' + steps.slice(segmentStep + 1).join('/'),
        repeats: parent.children.slice(from).filter((x) => x.type === 'element' && x.id === node.id),
      })
      return
    }
    if (node.type === 'composite') return fail('map the elements of a composite, not the composite')
    if (rule.expr !== undefined) return fail('expr is only allowed on elements')
    if (current.rule) return fail('instance already controlled by rule ' + current.rule.id)
    if (rule.forEach !== undefined && rule.context !== undefined) return fail('use forEach or context, not both')
    ;['forEach', 'context'].forEach((k) => {
      if (rule[k] !== undefined && typeof rule[k] !== 'string') fail(k + ' must be a path string')
    })
    if (rule.when !== undefined) checkExpr(rule.when, fail)
    current.rule = { id: id, target: rule.target, forEach: rule.forEach, context: rule.context, when: rule.when }
  })

  return { structure: structure, mapping: mapping, root: root, errors: errors }
}

/* ------------------------------------------------------------------------ */
/* Evaluate                                                                 */
/* ------------------------------------------------------------------------ */

// "lines[].price" relative to scope.data, "/x" from the root.
// A filter picks items by a value inside them (inbound EDIFACT: by qualifier):
//   "SG2[NAD.3035=BY].NAD.C082.3039"    the first SG2 whose NAD 3035 is BY
//   "SG2[NAD.3035=BY][].NAD.C082.3039"  all of them (a list)
//   "DTM[C507.2005=137].C507.2380"      works on any list (or single object) the same way
const PATH_PART = /(?:[^.[]|\[[^\]]*\])+/g
const FILTER = /^\[([^\]=]+)=([^\]]*)\]$/
function splitPath(p) {
  return (p.match(PATH_PART) || []).map((part) => {
    const m = /^([^[]*)((?:\[[^\]]*\])*)$/.exec(part)
    const brackets = (m ? m[2] : '').match(/\[[^\]]*\]/g) || []
    const filters = brackets.filter((b) => b !== '[]').map((b) => {
      const f = FILTER.exec(b)
      return f ? { path: f[1].trim(), value: f[2].trim() } : { bad: b }
    })
    return { name: m ? m[1] : part, many: brackets.includes('[]'), filters: filters }
  })
}
function resolve(path, scope) {
  let p = path
  let base = scope.data
  if (p.charAt(0) === '/') {
    base = scope.root
    p = p.slice(1)
  }
  if (p === '' || p === '.') return base
  let values = [base]
  let list = false
  splitPath(p).forEach((part) => {
    const name = part.name
    const next = []
    values.forEach((v) => {
      let x = v === null || v === undefined || name === '' ? v : v[name]
      if (part.filters.length) {
        let items = Array.isArray(x) ? x : isEmpty(x) ? [] : [x]
        part.filters.forEach((f) => {
          items = f.bad ? [] : items.filter((item) => {
            const got = resolve(f.path, { data: item, root: scope.root })
            return got !== undefined && got !== null && String(got) === f.value
          })
        })
        if (part.many) next.push.apply(next, items)
        else if (items.length) next.push(items[0])
        return
      }
      if (part.many && Array.isArray(x)) next.push.apply(next, x)
      else if (!part.many || !isEmpty(x)) next.push(x)
    })
    values = next
    if (part.many) list = true
  })
  return list ? values : values[0]
}

function evaluate(expr, scope, env, inputs) {
  if (expr === null || typeof expr !== 'object') return expr
  if (Array.isArray(expr)) return expr.map((e) => evaluate(e, scope, env, inputs))
  if (expr.pipe !== undefined) {
    const p = splitPipe(expr)
    const ctx = { position: scope.position, valueMaps: env.valueMaps, codeLists: env.codeLists, runDate: env.runDate, error: (message) => env.error(message) }
    return p.pipe.reduce((value, step) => FUNCTIONS[step.fn].fn(withValue(step, value, (step.args || []).map((e) => evaluate(e, scope, env, inputs))), ctx), evaluate(p.base, scope, env, inputs))
  }
  if (expr.src !== undefined) {
    const value = resolve(expr.src, scope)
    if (inputs) inputs.push({ src: expr.src, value: value === undefined ? null : value })
    return value
  }
  if (expr.map !== undefined) {
    const items = resolve(expr.map, scope)
    const list = Array.isArray(items) ? items : isEmpty(items) ? [] : [items]
    // Inputs of every item would flood the trace: record the list instead.
    if (inputs) inputs.push({ src: expr.map, value: list.length + ' items' })
    return list.map((item, i) => evaluate(expr.expr, child(scope, item, i + 1), env, null))
  }
  const ctx = { position: scope.position, valueMaps: env.valueMaps, codeLists: env.codeLists, runDate: env.runDate, error: (message) => env.error(message) }
  return FUNCTIONS[expr.fn].fn((expr.args || []).map((e) => evaluate(e, scope, env, inputs)), ctx)
}

// a pipe step's arguments with the value put in at the function's pipeArg (default 0: first)
function withValue(step, value, args) {
  const at = FUNCTIONS[step.fn].pipeArg || 0
  const out = args.slice()
  out.splice(Math.min(at, out.length), 0, value)
  return out
}

// For the pipeline editor's live preview: evaluates `expr` against `data`, in the first instance of the context path
// (e.g. "Lines.Line" -> the first line). Returns { value, errors }.
function preview(expr, data, ctxPath, options) {
  const opts = options || {}
  let item = data
  // resolve(), so that a step may have a filter: "SG10[CPS.7075=3][].SG15"
  for (const part of (ctxPath && String(ctxPath).match(PATH_PART)) || []) {
    item = item === null || item === undefined ? item : resolve(part, { data: item, root: data })
    if (Array.isArray(item)) item = item[0]
  }
  const errors = []
  const env = { trace: null, errors: errors, valueMaps: opts.valueMaps, codeLists: opts.codeLists, runDate: opts.runDate || new Date(), current: {} }
  env.error = (message) => errors.push(message)
  let value
  try {
    value = evaluate(expr, { data: item, root: data, position: 1 }, env, null)
  } catch (err) {
    errors.push(err.message)
  }
  return { value: value, errors: errors.map((e) => (typeof e === 'string' ? e : e.message)) }
}

const child = (scope, data, position) => ({ data: data, root: scope.root, position: position })

function truthy(value) {
  return value === true || (value !== false && !isEmpty(value))
}

// Characters counted for a format: digits only for numeric ("n..15").
function checkFormat(value, format) {
  const m = /^(a|n|an)(\.\.)?(\d+)$/.exec(format || '')
  if (!m) return null
  const max = Number(m[3])
  if (m[1] === 'n') {
    if (!/^-?\d*\.?\d*$/.test(value)) return 'must be numeric (' + format + ')'
    const digits = value.replace(/[^0-9]/g, '').length
    return digits > max || (!m[2] && digits !== max) ? 'length ' + digits + ' digits, format ' + format : null
  }
  return value.length > max || (!m[2] && value.length !== max) ? 'length ' + value.length + ', format ' + format : null
}

function toText(value, fail) {
  if (isEmpty(value)) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number') {
    if (!isFinite(value)) return fail('not a finite number'), ''
    return String(value)
  }
  return fail('value must be text or a number, got ' + JSON.stringify(value)), ''
}

// Writes one segment instance; returns its XML (S_…) or null.
function writeSegment(mn, scope, label, env, name) {
  const node = mn.node
  let hasData = false
  // values: Map(element node -> text)
  const values = new Map()

  mn.leaves.forEach((rule, leaf) => {
    const target = label + rule.inSegment
    const inputs = env.trace ? [] : null
    env.current = { rule: rule.id, target: target }
    const raw = evaluate(rule.expr, scope, env, inputs)
    const fail = (message) => env.error(message)
    let texts
    if (Array.isArray(raw)) {
      texts = raw.map((v) => toText(v, fail))
      if (texts.length > rule.repeats.length) fail(texts.length + ' values for ' + rule.repeats.length + ' repeats of ' + leaf.id)
      rule.repeats.forEach((r, k) => {
        if (k < texts.length && texts[k] !== '') values.set(r, texts[k])
      })
    } else {
      texts = [toText(raw, fail)]
      if (texts[0] !== '') values.set(leaf, texts[0])
    }
    if (rule.fromSource && texts.some((t) => t !== '')) hasData = true
    if (env.trace) env.trace.push({ rule: rule.id, target: target, inputs: inputs, value: Array.isArray(raw) ? texts : texts[0] })
  })

  // A `when` (already true here) writes the segment even with constants only.
  // Evaluation errors (e.g. a date that doesn't parse) are kept either way:
  // they are often the reason the segment has no data.
  if (!hasData && !(mn.rule && mn.rule.when !== undefined)) return null

  // Elements and composites in structure order; empty ones are left out of the XML below.
  const elements = node.children.map((c) => {
    const check = (n, value, where) => {
      if (value === undefined) {
        if (n.min) env.errorAt(where, 'mandatory ' + n.type + ' ' + n.id + ' is missing')
        return ''
      }
      const problem = checkFormat(value, n.format)
      if (problem) env.errorAt(where, problem)
      return value
    }
    if (c.type === 'element') return check(c, values.get(c), label + '/' + c.id)
    const parts = c.children.map((x) => values.get(x))
    if (parts.every((v) => v === undefined)) {
      if (c.min) env.errorAt(label + '/' + c.id, 'mandatory composite ' + c.id + ' is missing')
      return ''
    }
    return parts.map((v, k) => check(c.children[k], v, label + '/' + c.id + '/' + c.children[k].id))
  })
  // the positions with a value, by their names; empty ones are left out (the module knows the positions)
  const names = namesOf(node)
  let inner = ''
  node.children.forEach((c, i) => {
    const v = elements[i]
    if (c.type === 'element') {
      if (v !== '') inner += tagged(names.get(c), xmlText(v))
      return
    }
    if (!Array.isArray(v)) return
    const cn = namesOf(c)
    const parts = v.map((x, k) => (x === '' || x === undefined ? '' : tagged(cn.get(c.children[k]), xmlText(x)))).join('')
    if (parts) inner += tagged(names.get(c), parts)
  })
  env.segments++
  return tagged(name, inner)
}

// Expands one map node into its instance scopes (forEach, context, when).
function scopesOf(mn, scope, path, env) {
  const rule = mn.rule
  let scopes = [{ scope: scope, path: path }]
  if (rule && rule.forEach !== undefined) {
    // "lines[]" is the same as "lines"; after a filter, [] means all matches (without it: the first), so it stays
    const items = resolve(rule.forEach.replace(/([^\]])\[\]$/, '$1'), scope)
    const list = Array.isArray(items) ? items : isEmpty(items) ? [] : [items]
    scopes = list.map((item, i) => ({ scope: child(scope, item, i + 1), path: path + '(' + (i + 1) + ')' }))
    if (env.trace) env.trace.push({ rule: rule.id, target: path, forEach: rule.forEach, count: list.length })
  } else if (rule && rule.context !== undefined) {
    const value = resolve(rule.context, scope)
    scopes = isEmpty(value) ? [] : [{ scope: child(scope, value, scope.position), path: path }]
    if (env.trace) env.trace.push({ rule: rule.id, target: path, context: rule.context, value: isEmpty(value) ? 'empty: not written' : 'present' })
  }
  if (rule && rule.when !== undefined) {
    scopes = scopes.filter((s) => {
      env.current = { rule: rule.id, target: s.path }
      const inputs = env.trace ? [] : null
      const value = truthy(evaluate(rule.when, s.scope, env, inputs))
      if (env.trace) env.trace.push({ rule: rule.id, target: s.path, when: value, inputs: inputs })
      return value
    })
  }
  return scopes
}

// Writes the children of a group (or the message root) in structure order.
function writeChildren(container, scope, path, env, out) {
  const counts = new Map()
  const before = out.length
  const names = namesOf(container.node)
  container.node.children.forEach((c) => {
    const list = container.instances.get(c) || []
    list.forEach((mn) => {
      const base = (path ? path + '/' : '') + keyOf(c) + (mn.label ? '[' + mn.label + ']' : '')
      scopesOf(mn, scope, base, env).forEach((s) => {
        let written = 0
        if (c.type === 'segment') {
          const xml = writeSegment(mn, s.scope, s.path, env, names.get(c))
          if (xml !== null) {
            out.push(xml)
            written = 1
          }
        } else {
          const inner = []
          written = writeChildren(mn, s.scope, s.path, env, inner) ? 1 : 0
          if (written) out.push(tagged(names.get(c), inner.join('')))
        }
        counts.set(c, (counts.get(c) || 0) + written)
      })
    })
  })

  // Occurrences of the children, only for a group that was written.
  const written = out.length > before
  if (!written && container.node.type !== 'root') return false
  container.node.children.forEach((c) => {
    if (AUTO[c.tag]) return
    const n = counts.get(c) || 0
    const where = (path ? path + '/' : '') + keyOf(c)
    if (n < c.min) env.errorAt(where, 'mandatory ' + c.type + ' ' + keyOf(c) + ' is missing')
    if (n > c.max) env.errorAt(where, n + ' occurrences, max ' + c.max)
  })
  return written
}

// options: { trace: true, valueMaps: { name: { from: to } }, codeLists: { name: [codes] }, runDate: Date or ISO text }
// (runDate: the run's date for the runDate function; default: now, read once per run)
// Returns { xml: "<M_ORDERS>…</M_ORDERS>", segments: <count, without UNH and UNT>, trace, errors }.
function run(compiled, input, options) {
  const opts = options || {}
  const structure = compiled.structure
  const env = {
    trace: opts.trace === false ? null : [],
    errors: compiled.errors.slice(),
    valueMaps: opts.valueMaps,
    codeLists: opts.codeLists,
    runDate: opts.runDate || new Date(),
    current: {},
    segments: 0,
  }
  env.error = (message) => env.errors.push({ rule: env.current.rule, target: env.current.target, message: message })
  env.errorAt = (target, message) => env.errors.push({ target: target, message: message })

  const body = []
  writeChildren(compiled.root, { data: input, root: input, position: 1 }, '', env, body)

  const xml = tagged('M_' + structure.message, body.join(''))
  return { xml: xml, segments: env.segments, trace: env.trace, errors: env.errors }
}

/* ------------------------------------------------------------------------ */
/* A schema destination (XSD or JSON Schema): the same rules on a tree      */
/* ------------------------------------------------------------------------ */
//
// The destination tree comes from desttree.js (fromSchema): records (an element with children, a JSON object) and
// fields (type "element": a simple element, an attribute "@name", an element's text "#text", a JSON value):
//   { type: "record" | "element", id, min, max, children }
// Rule targets are the ids joined by "/": "Lines/Line/Item", "Lines/Line/@number", "Quantity/#text", with the
// same [label] and #n as EDIFACT. A record takes forEach / context / when (as a group); a field takes expr.
// A record is written when a field inside it got a value from the source (or its `when` holds), as a segment is.
// runTree returns { tree: [entries], trace, errors }; desttree.js writes the entries as XML or JSON.
//   entry: { node, values: [text…] } for a field, { node, items: [[entries]…] } for a record (one per instance)

const TREE_STEP_RE = /^(#text|[^\[\]#\/]+)(?:\[([^\]]+)\])?(?:#(\d+))?$/

function compileTree(structure, mapping) {
  const errors = []
  const root = mapNode({ type: 'root', children: structure.tree }, '', '')
  ;(mapping.rules || []).forEach((rule, index) => {
    const id = rule.id || '#' + (index + 1)
    const fail = (message) => errors.push({ rule: id, target: rule.target, message: message })
    if (typeof rule.target !== 'string' || !rule.target) return fail('target is required')
    let current = root
    let node = root.node
    let path = ''
    const steps = rule.target.split('/')
    for (let i = 0; i < steps.length; i++) {
      const m = TREE_STEP_RE.exec(steps[i])
      if (!m) return fail('invalid path step "' + steps[i] + '"')
      if (node.type === 'element') return fail('"' + steps.slice(0, i).join('/') + '" is a value: it has no fields')
      const matches = (node.children || []).filter((c) => c.id === m[1])
      const child = matches[(m[3] ? Number(m[3]) : 1) - 1]
      if (!child) return fail('"' + steps.slice(0, i + 1).join('/') + '" is not in ' + structure.name)
      path += (path ? '/' : '') + steps[i]
      if (child.type === 'record') {
        const label = m[2] || ''
        const list = current.instances.get(child) || []
        let next = list.find((x) => x.label === label)
        if (!next) {
          next = mapNode(child, label, path)
          list.push(next)
          current.instances.set(child, list)
        }
        current = next
      } else if (m[2]) {
        return fail('[label] is only allowed on records')
      }
      node = child
    }
    if (node.type === 'element') {
      if (rule.expr === undefined) return fail('a field rule needs expr')
      if (current.leaves.has(node)) return fail('field already mapped by rule ' + current.leaves.get(node).id)
      checkExpr(rule.expr, fail)
      current.leaves.set(node, { id: id, target: rule.target, expr: rule.expr, fromSource: usesSource(rule.expr), field: node.id })
      return
    }
    if (rule.expr !== undefined) return fail('expr is only allowed on fields (values)')
    if (current.rule) return fail('instance already controlled by rule ' + current.rule.id)
    if (rule.forEach !== undefined && rule.context !== undefined) return fail('use forEach or context, not both')
    ;['forEach', 'context'].forEach((k) => {
      if (rule[k] !== undefined && typeof rule[k] !== 'string') fail(k + ' must be a path string')
    })
    if (rule.when !== undefined) checkExpr(rule.when, fail)
    current.rule = { id: id, target: rule.target, forEach: rule.forEach, context: rule.context, when: rule.when }
  })
  return { structure: structure, mapping: mapping, root: root, errors: errors, tree: true }
}

// one record instance: its entries (fields and records in schema order), or null when nothing is written
function writeRecord(mn, scope, path, env, isRoot) {
  const node = mn.node
  let hasData = false
  const values = new Map() // field node -> [text…]
  mn.leaves.forEach((rule, leaf) => {
    const target = (path ? path + '/' : '') + leaf.id
    const inputs = env.trace ? [] : null
    env.current = { rule: rule.id, target: target }
    const raw = evaluate(rule.expr, scope, env, inputs)
    const fail = (message) => env.error(message)
    const texts = (Array.isArray(raw) ? raw : [raw]).map((v) => toText(v, fail)).filter((t) => t !== '')
    if (texts.length > 1 && leaf.max <= 1) fail(texts.length + ' values for ' + leaf.id + ', which takes one')
    if (texts.length) values.set(leaf, leaf.max <= 1 ? texts.slice(0, 1) : texts)
    if (rule.fromSource && texts.length) hasData = true
    if (env.trace) env.trace.push({ rule: rule.id, target: target, inputs: inputs, value: Array.isArray(raw) ? texts : texts[0] || '' })
  })

  const entries = []
  const counts = new Map()
  node.children.forEach((c) => {
    if (c.type === 'element') {
      if (values.has(c)) entries.push({ node: c, values: values.get(c) })
      return
    }
    const items = []
    ;(mn.instances.get(c) || []).forEach((cm) => {
      const base = (path ? path + '/' : '') + c.id + (cm.label ? '[' + cm.label + ']' : '')
      scopesOf(cm, scope, base, env).forEach((s) => {
        const inner = writeRecord(cm, s.scope, s.path, env, false)
        if (inner) items.push(inner)
      })
    })
    if (items.length) {
      entries.push({ node: c, items: items })
      counts.set(c, items.length)
    }
  })

  const written = isRoot || hasData || entries.some((e) => e.items) || (mn.rule && mn.rule.when !== undefined)
  if (!written) return null
  node.children.forEach((c) => {
    const where = (path ? path + '/' : '') + c.id
    const n = c.type === 'element' ? (values.has(c) ? values.get(c).length : 0) : counts.get(c) || 0
    if (n < c.min) env.errorAt(where, 'mandatory ' + (c.type === 'element' ? 'field ' : 'record ') + c.id + ' is missing')
    if (n > c.max) env.errorAt(where, n + ' occurrences, max ' + c.max)
  })
  env.segments++
  return entries
}

// options: as run(). Returns { tree: [entries] (the root's content), records: <count>, trace, errors }.
function runTree(compiled, input, options) {
  const opts = options || {}
  const env = {
    trace: opts.trace === false ? null : [],
    errors: compiled.errors.slice(),
    valueMaps: opts.valueMaps,
    codeLists: opts.codeLists,
    runDate: opts.runDate || new Date(),
    current: {},
    segments: 0,
  }
  env.error = (message) => env.errors.push({ rule: env.current.rule, target: env.current.target, message: message })
  env.errorAt = (target, message) => env.errors.push({ target: target, message: message })
  const tree = writeRecord(compiled.root, { data: input, root: input, position: 1 }, '', env, true)
  return { tree: tree, records: env.segments, trace: env.trace, errors: env.errors }
}

const api = { compile: compile, run: run, compileTree: compileTree, runTree: runTree, resolve: resolve, namesOf: namesOf, checkFormat: checkFormat, preview: preview, withValue: withValue }
if (typeof module !== 'undefined' && module.exports) module.exports = api
else root.ConvEngine = api
})(typeof window !== 'undefined' ? window : globalThis)
//# sourceURL=app/mappings/engine.js
