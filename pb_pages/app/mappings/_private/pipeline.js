// /converter, A2: the pipeline editor, inside a rule's card in the bottom panel. The rule's value (a source field, or
// a function) and its steps: each step from the function catalog (functions.js), with form fields for its arguments,
// ↑ ↓ ✕, and a live preview of every step's result for a sample value (from Simulate's input, or typed). The last
// line shows the design-time check (checks.js) for the chain as it is now. Nothing changes until Apply.
//
//   PipelineEditor.editable(rule) -> true for an element rule whose value isn't a constant
//   PipelineEditor.render(rule, env) -> element
//     env: { node: the destination node, sample() -> { data, ctx } | null, check(rule) -> [finding],
//            apply(rule), status(text, cls) }
//
// Nested functions (e.g. concat of several fields) are shown as the read-only starting value: edit them in JSON.
;(function () {
  "use strict"

  const h = (tag, cls, text) => {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    if (text != null) e.textContent = text
    fiori(e)
    return e
  }
  // every button, input and text area is a Fiori control (a native <select> gets Fiori's field colours in the CSS) (fundamental-styles, compact): "danger" → negative,
  // "primary" → emphasized, "linkish" → a Fiori link. The function list's items (pipe-fn) keep their own look.
  function fiori(e) {
    const c = e.classList
    if (e.tagName === "BUTTON" && c.contains("linkish")) c.add("fd-link")
    else if (e.tagName === "BUTTON" && !c.contains("pipe-fn")) {
      c.add("fd-button", "fd-button--compact")
      if (c.contains("danger")) c.add("fd-button--negative")
      if (c.contains("primary")) c.add("fd-button--emphasized")
    } else if (e.tagName === "INPUT") c.add("fd-input", "fd-input--compact")
    else if (e.tagName === "TEXTAREA") c.add("fd-textarea")
  }
  const button = (text, title, onclick) => {
    const b = h("button", "", text)
    b.type = "button"
    if (title) b.title = title
    b.onclick = (e) => {
      e.stopPropagation()
      onclick(e)
    }
    return b
  }
  const F = ConvFunctions.FUNCTIONS
  const META = ConvFunctions.meta()
  const GROUPS = [["text", "Text"], ["date", "Date"], ["number", "Number"], ["code", "Codes"], ["logic", "Logic"], ["list", "Lists"]]
  // formatDate's "from" patterns to try when a sample date doesn't match
  const DATE_GUESSES = ["iso", "yyyy-MM-dd", "dd.MM.yyyy", "dd/MM/yyyy", "MM/dd/yyyy", "dd-MM-yyyy", "yyyyMMdd", "ddMMyyyy", "dd.MM.yyyy HH:mm", "yyyy-MM-dd HH:mm:ss"]

  const editable = (rule) => rule.expr !== undefined && rule.expr !== null && typeof rule.expr === "object" && !Array.isArray(rule.expr)

  function baseOf(expr) {
    const base = Object.assign({}, expr)
    delete base.pipe
    return base
  }
  const short = (a) =>
    a !== null && typeof a === "object" ? (typeof a.src === "string" ? a.src : a.fn ? a.fn + "(…)" : typeof a.map === "string" ? "map " + a.map : "…") : JSON.stringify(a)
  function baseLabel(base) {
    if (typeof base.src === "string" && Object.keys(base).length === 1) return base.src
    if (typeof base.map === "string") return "map " + base.map + " → " + short(base.expr)
    if (base.fn) return base.fn + "(" + (base.args || []).map(short).join(", ") + ")"
    return JSON.stringify(base)
  }

  // the fields a step shows: the function's arguments except the one the value goes into (a variadic one stays, as
  // "more values")
  function fieldsOf(fn) {
    const m = META[fn]
    const at = m.pipeArg || 0
    return m.args
      .map((a, i) => ({ def: a, i }))
      .filter((x) => x.i !== at || x.def.type.endsWith("..."))
      .map((x) => Object.assign({}, x.def, x.i === at ? { name: "more " + x.def.name } : {}))
  }
  const variadic = (def) => def.type.endsWith("...")
  const isNum = (def) => def.type.startsWith("number")
  function parseField(def, text) {
    const one = (t) => (isNum(def) && /^-?\d+(\.\d+)?$/.test(t.trim()) ? Number(t.trim()) : t)
    if (variadic(def)) return text.split(",").map((t) => t.trim()).filter(Boolean).map(one)
    return text === "" ? "" : one(text)
  }
  // the step's args as the fields show them (a variadic field takes the rest)
  function fieldValues(step) {
    const defs = fieldsOf(step.fn)
    const args = step.args || []
    return defs.map((d, k) => {
      const v = variadic(d) ? args.slice(k) : args[k]
      if (Array.isArray(v)) return { text: v.map((x) => (typeof x === "object" ? short(x) : String(x))).join(", "), fixed: v.some((x) => x !== null && typeof x === "object") }
      if (v !== null && typeof v === "object") return { text: short(v), fixed: true }
      return { text: v === undefined ? "" : String(v), fixed: false }
    })
  }
  function setField(step, k, def, text) {
    const defs = fieldsOf(step.fn)
    const args = (step.args || []).slice(0, variadic(def) ? k : Math.max(k + 1, (step.args || []).length))
    const v = parseField(def, text)
    if (variadic(def)) args.splice(k, args.length - k, ...v)
    else {
      while (args.length < k) args.push("")
      args[k] = v
    }
    // trailing empty optional values are left out
    while (args.length && args[args.length - 1] === "" && defs[args.length - 1] && /optional/.test(defs[args.length - 1].desc || "")) args.pop()
    step.args = args
    if (!step.args.length) delete step.args
  }

  // the required fields of a step that are still empty
  function missingOf(step) {
    if (!META[step.fn]) return []
    const vals = fieldValues(step)
    return fieldsOf(step.fn).filter((d, k) => !variadic(d) && !/optional/.test(d.desc || "") && vals[k].text === "").map((d) => d.name)
  }

  function show(v) {
    if (v === undefined || v === null || v === "") return { text: "(empty)", cls: "muted" }
    if (Array.isArray(v)) return { text: JSON.stringify(v).slice(0, 120) + (JSON.stringify(v).length > 120 ? "…" : "") + `  (${v.length} piece${v.length === 1 ? "" : "s"})`, cls: "" }
    if (typeof v === "string") return { text: JSON.stringify(v.length > 60 ? v.slice(0, 60) + "…" : v) + `  (${v.length})`, cls: "" }
    return { text: String(v), cls: "" }
  }

  function render(rule, env) {
    const orig = rule.expr.pipe ? JSON.parse(JSON.stringify(rule.expr.pipe)) : []
    const base = baseOf(rule.expr)
    let steps = JSON.parse(JSON.stringify(orig))
    let typed = null // a typed sample value, or null: the sample from Simulate
    let picker = false
    const box = h("div", "pipe")
    box.onclick = (e) => e.stopPropagation() // clicks inside don't select the card again (and don't re-render it)
    const draft = () => Object.assign({}, rule, { expr: steps.length ? Object.assign({}, base, { pipe: steps }) : base })
    const results = [] // the result spans: [base, step 1, …]
    let target = null
    const sampleIn = h("input", "mono")

    // the values: the base, then each step (by previewing the chain up to it); errors new at each step
    function compute() {
      let data
      let ctx = ""
      let start = base
      if (typed !== null) {
        data = { __v: typed }
        start = { src: "/__v" }
      } else {
        const s = env.sample()
        if (!s) return null
        data = s.data
        ctx = s.ctx
      }
      const out = []
      let seen = 0
      for (let i = 0; i <= steps.length; i++) {
        const expr = i === 0 ? start : Object.assign({}, start, { pipe: steps.slice(0, i) })
        const r = ConvEngine.preview(expr, data, ctx)
        out.push({ value: r.value, errors: r.errors.slice(seen) })
        seen = r.errors.length
      }
      return out
    }

    function refresh() {
      const vals = compute()
      results.forEach((span, i) => {
        span.className = "pipe-result mono"
        span.replaceChildren()
        const missing = i > 0 ? missingOf(steps[i - 1]) : []
        if (missing.length) {
          span.classList.add("warn-text")
          span.textContent = "fill in: " + missing.join(", ")
          return
        }
        if (!vals) {
          span.textContent = i === 0 ? "no sample: type a value above" : ""
          span.classList.add("muted")
          return
        }
        const v = vals[i]
        if (v.errors.length) {
          span.classList.add("error-text")
          span.textContent = "✗ " + v.errors.join("; ")
          // formatDate on a date it can't read: guess the pattern from the value
          const step = steps[i - 1]
          const before = vals[i - 1] && vals[i - 1].value
          if (step && step.fn === "formatDate" && typeof before === "string") {
            const guess = DATE_GUESSES.find((g) => {
              let ok = true
              F.formatDate.fn([before, g, "yyyyMMdd"], { error: () => (ok = false) })
              return ok
            })
            if (guess && guess !== (step.args || [])[0])
              span.append(" ", button(`try from: ${guess}`, "Use this pattern to read the date", () => {
                const args = (step.args || []).slice()
                args[0] = guess
                step.args = args
                rebuild()
              }))
          }
          return
        }
        const s = show(v.value)
        span.textContent = s.text
        if (s.cls) span.classList.add(s.cls)
      })
      // the target line: the design-time check of the chain as it is now
      const found = env.check(draft())
      target.className = found.length ? "pipe-check warn-text" : "pipe-check ok-text"
      target.textContent = found.length ? found.map((f) => "! " + f.message).join("  ") : "✓ fits"
      const dirty = JSON.stringify(steps) !== JSON.stringify(orig)
      const incomplete = steps.some((st) => missingOf(st).length)
      applyBtn.disabled = !dirty || incomplete
      cancelBtn.disabled = !dirty
      hint.textContent = incomplete ? "fill in the empty fields first" : dirty ? "changed: Apply to keep it" : ""
    }

    function stepCard(step, i) {
      const card = h("div", "pipe-step")
      const head = h("div", "pipe-step-head")
      head.append(h("span", "pipe-n", String(i + 1)), h("strong", "mono", step.fn))
      const move = (d) => {
        const j = i + d
        if (j < 0 || j >= steps.length) return
        ;[steps[i], steps[j]] = [steps[j], steps[i]]
        rebuild()
      }
      const up = button("↑", "Move up", () => move(-1))
      const down = button("↓", "Move down", () => move(1))
      up.disabled = i === 0
      down.disabled = i === steps.length - 1
      head.append(h("span", "spacer"), up, down, button("✕", "Remove this step", () => (steps.splice(i, 1), rebuild())))
      card.append(head)
      if (!META[step.fn]) {
        card.append(h("div", "error-text", "Unknown function: edit it in JSON."))
        return card
      }
      if (META[step.fn].pipeArg === null) card.append(h("div", "error-text", step.fn + " takes no value: it can't be a step."))
      card.append(h("div", "pipe-desc muted", META[step.fn].desc))
      const defs = fieldsOf(step.fn)
      if (defs.length) {
        const row = h("div", "pipe-fields")
        const vals = fieldValues(step)
        defs.forEach((def, k) => {
          const label = h("label", "")
          label.append(h("span", "muted", def.name))
          const inp = h("input", "mono")
          inp.value = vals[k].text
          inp.placeholder = variadic(def) ? "a, b, …" : def.desc && /optional/.test(def.desc) ? "optional" : def.type
          if (isNum(def) && !variadic(def)) inp.inputMode = "decimal"
          if (vals[k].fixed) {
            inp.disabled = true
            inp.title = "Reads another field: edit it in JSON"
          }
          inp.oninput = () => {
            setField(step, k, def, inp.value)
            refresh()
          }
          label.append(inp)
          row.append(label)
        })
        card.append(row)
      }
      const res = h("span", "pipe-result mono")
      results.push(res)
      card.append(res)
      return card
    }

    function pickerBox() {
      const p = h("div", "pipe-picker")
      const search = h("input", "")
      search.type = "search"
      search.placeholder = "Search the functions"
      const list = h("div", "pipe-picker-list")
      const add = (step) => {
        steps.push(step)
        picker = false
        rebuild()
      }
      const fill = () => {
        list.replaceChildren()
        const q = search.value.trim().toLowerCase()
        // suggested first: the fixes of the chain's findings
        const fixes = env.check(draft()).flatMap((f) => f.fixes.filter((x) => x.step))
        if (fixes.length && !q) {
          const g = h("div", "pipe-group")
          g.append(h("div", "pipe-group-name warn-text", "Suggested"))
          for (const fx of fixes) g.append(button(fx.label, "Adds " + fx.step.fn, () => add({ fn: fx.step.fn, args: fx.step.args.slice() })))
          list.append(g)
        }
        for (const [group, name] of GROUPS) {
          const fns = Object.keys(META).filter((n) => META[n].group === group && META[n].pipeArg !== null && (!q || n.toLowerCase().includes(q) || META[n].desc.toLowerCase().includes(q)))
          if (!fns.length) continue
          const g = h("div", "pipe-group")
          g.append(h("div", "pipe-group-name muted", name))
          for (const n of fns) {
            const item = h("button", "pipe-fn")
            item.type = "button"
            item.append(h("strong", "mono", n), h("span", "muted", " " + META[n].desc))
            const ex = META[n].examples.find((e) => !e.error)
            if (ex) item.append(h("span", "pipe-ex mono", `${ex.args.map((a) => JSON.stringify(a)).join(", ")} → ${JSON.stringify(ex.result)}`))
            item.onclick = (e) => {
              e.stopPropagation()
              add({ fn: n })
            }
            g.append(item)
          }
          list.append(g)
        }
        if (!list.children.length) list.append(h("p", "muted", "No function matches."))
      }
      search.oninput = fill
      const head = h("div", "pipe-picker-head")
      head.append(search, button("Close", "", () => ((picker = false), rebuild())))
      p.append(head, list)
      fill()
      setTimeout(() => search.focus(), 0)
      return p
    }

    const applyBtn = button("Apply", "Keep the steps (Undo still works)", () => env.apply(draft()))
    const cancelBtn = button("Cancel", "Back to the rule as it is", () => {
      steps = JSON.parse(JSON.stringify(orig))
      rebuild()
    })
    const hint = h("span", "muted")

    function rebuild() {
      results.length = 0
      box.replaceChildren()
      // the sample value
      const srow = h("div", "pipe-sample")
      srow.append(h("span", "muted", "Sample value"))
      const s = typed === null ? env.sample() : null
      const first = s ? ConvEngine.preview(base, s.data, s.ctx).value : undefined
      sampleIn.value = typed !== null ? typed : first === undefined || first === null ? "" : Array.isArray(first) ? JSON.stringify(first) : String(first)
      sampleIn.placeholder = "type a value, or load a sample in Simulate"
      sampleIn.oninput = () => {
        typed = sampleIn.value
        refresh()
        from.hidden = false
      }
      const from = button("↺ from the sample", "Use the value from Simulate's input again", () => {
        typed = null
        rebuild()
      })
      from.hidden = typed === null
      srow.append(sampleIn, from, h("span", "muted", typed === null ? (s ? "from Simulate's input" : "") : "typed"))
      box.append(srow)
      // the chain
      const chain = h("div", "pipe-chain")
      const start = h("div", "pipe-start")
      start.append(h("span", "pipe-dot", "●"), h("strong", "mono", baseLabel(base)))
      if (!(typeof base.src === "string" && Object.keys(base).length === 1)) start.append(h("span", "muted", " (edit in JSON)"))
      const r0 = h("span", "pipe-result mono")
      results.push(r0)
      start.append(r0)
      chain.append(start)
      steps.forEach((st, i) => chain.append(stepCard(st, i)))
      chain.append(picker ? pickerBox() : button("+ Add a step", "Pick a function from the catalog", () => ((picker = true), rebuild())))
      const end = h("div", "pipe-end")
      end.append(h("span", "pipe-dot", "▼"), h("strong", "mono", rule.target), h("span", "muted", " " + (env.node && env.node.format ? env.node.format : "")))
      target = h("div", "pipe-check")
      end.append(target)
      chain.append(end)
      box.append(chain)
      const foot = h("div", "pipe-foot")
      foot.append(applyBtn, cancelBtn, hint)
      box.append(foot)
      refresh()
    }
    rebuild()
    return box
  }

  window.PipelineEditor = { editable, render }
})()
//# sourceURL=app/mappings/pipeline.js
