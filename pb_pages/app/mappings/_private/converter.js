// /converter: the source schema (an uploaded XSD, or one from the structures catalog) on the left, an EDIFACT message
// of the catalog on the right (any message, any directory: "Catalog…"), and the
// mapping between them (step 2): drag a source field onto a target node to make a rule (mapping.js), see the links
// as lines, edit a rule as JSON, save the mapping as a new version (api/mappings), open older versions, undo.
// The XSD is read in the browser (xsd.js; a JSON Schema: jsonschema.js, same tree); Save stores it with the mapping.
;(function () {
  "use strict"

  const $ = (sel, el = document) => el.querySelector(sel)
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
  const MAX_XSD_BYTES = 5 * 1024 * 1024
  const SVG = "http://www.w3.org/2000/svg"

  /* the state */

  const state = {
    id: "", // the open mapping, "" for a new one
    version: 0, // the version it was opened at (baseVersion for Save)
    name: "",
    sourceName: "",
    sourceXsd: "",
    sourceRoot: "",
    sourceMessage: "", // an EDIFACT source (ORDRSP_D96A), read by edifact-read.js; then sourceXsd is ""
    target: "ORDERS_D96A", // an EDIFACT destination; "" when the destination is a schema (destXsd)
    destName: "", // a schema destination (step 4 of the catalog plan: the engine writes XML or JSON)
    destXsd: "",
    destRoot: "",
    rules: [],
    saved: "", // the snapshot at the last open/save, to know if there are changes
    undo: [], // earlier rules, as JSON
    // versions and the edit lock (decided with the user: one active version, every version kept, one editor at a time)
    latest: 0, // the newest version
    activeVersion: 0, // the version in use
    mode: "edit", // "edit" (this tab holds the lock, or the mapping is new) or "view" (read-only)
    lock: null, // { by, until }: who is editing (null: nobody)
    token: crypto.randomUUID(), // this tab, for the lock
    selected: { side: "", key: "", rule: "" }, // the selected row (source/dest) and rule id
    discard: false, // the next open/new may drop unsaved changes
  }
  let schema = null // the parsed XSD
  let structure = null // the target structure: EDIFACT (api/structure) or a schema's (DestTree.fromSchema)
  let destSchema = null // the parsed destination schema (Xsd.parse), when the destination is a schema

  const snapshot = () =>
    JSON.stringify({ n: $("#map-name").value.trim(), x: state.sourceXsd, r: state.sourceRoot, sm: state.sourceMessage, t: state.target, dx: state.destXsd, dr: state.destRoot, rules: state.rules })
  const dirty = () => snapshot() !== state.saved

  let statusTimer
  function status(text, cls = "") {
    const s = $("#map-status")
    s.textContent = text
    s.className = cls || "muted"
    // a message about one action (an error, a refused drop) gives way to the mapping's state after a while
    clearTimeout(statusTimer)
    if (cls === "error-text") statusTimer = setTimeout(showDirty, 6000)
  }
  function showDirty() {
    applyMode()
    $("#map-undo").disabled = !state.undo.length
    if (dirty()) status(state.id ? `v${state.version} · unsaved changes` : "new mapping · not saved yet", "warn-text")
    else status(state.id ? `v${state.version} · saved` : "")
  }

  /* versions and the edit lock */

  const editing = () => !state.id || state.mode === "edit"
  const readOnlyMessage = () =>
    state.lock && state.mode !== "edit" ? `Read-only: ${state.lock.by} is editing this mapping.` : "Read-only: click Edit to change it."

  // the bar: which version, active or not, who edits; read-only everywhere else
  function applyMode() {
    const ed = editing()
    document.body.classList.toggle("readonly", !ed)
    for (const id of ["#map-name", "#dest-version", "#xsd-root", "#xsd-catalog", "#dest-catalog", "#dest-upload", "#dest-root"]) $(id).disabled = !ed
    const m = $("#map-mode")
    let text = "new · not saved yet"
    let cls = "editing"
    if (state.id) {
      const act = state.version === state.activeVersion ? "active" : `inactive (active: v${state.activeVersion})`
      const newer = state.latest > state.version ? ` · newest: v${state.latest}` : ""
      text = `v${state.version} · ${act}${newer}`
      if (ed) text += " · editing"
      else if (state.lock) (text += ` · 🔒 ${state.lock.by} is editing`), (cls = "locked")
      else (text += " · read-only"), (cls = "")
    }
    m.textContent = text
    m.className = "map-mode " + cls
    $("#map-versions").disabled = !state.id
    $("#map-edit").hidden = !state.id || ed
    $("#map-edit").disabled = !!state.lock
    $("#map-edit").title = state.lock ? `${state.lock.by} is editing it` : "Lock the mapping for you and edit it (others see it read-only)"
    $("#map-stop").hidden = !state.id || !ed
    const act = $("#map-activate")
    act.hidden = !state.id || !ed || state.version === state.activeVersion
    act.textContent = `Activate v${state.version}`
  }

  const lockCall = (action, extra) =>
    api("/app/mappings/api/mappings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.assign({ action, id: state.id, token: state.token }, extra || {})),
    })

  // while editing: renew the lock every 30 s (it's free 2 minutes after the last renewal)
  let heartbeat = null
  function startHeartbeat() {
    clearInterval(heartbeat)
    heartbeat = setInterval(async () => {
      try {
        state.lock = (await lockCall("lock")).lock
      } catch (err) {
        if (err.status === 423 || err.status === 404) {
          clearInterval(heartbeat)
          state.mode = "view"
          state.lock = err.body && err.body.lock
          applyMode()
          status("You lost the edit lock: " + err.message + " Your changes are still here; click Edit to save them.", "error-text")
        }
      }
    }, 30000)
  }
  // gives the lock back (switching mapping, Stop editing)
  async function release() {
    clearInterval(heartbeat)
    if (state.id && state.mode === "edit") {
      state.mode = "view"
      try {
        await lockCall("unlock")
      } catch (_) {}
      state.lock = null
    }
  }
  // closing the page gives it back too
  window.addEventListener("pagehide", () => {
    if (state.id && state.mode === "edit")
      navigator.sendBeacon("/app/mappings/api/mappings", new Blob([JSON.stringify({ action: "unlock", id: state.id, token: state.token })], { type: "application/json" }))
  })
  // while viewing: who is editing, and new versions, every 20 s
  setInterval(async () => {
    if (!state.id || state.mode === "edit" || document.hidden || document.documentElement.hasAttribute("data-guest")) return
    try {
      const r = await api("/app/mappings/api/mappings?id=" + encodeURIComponent(state.id) + "&lock=1")
      const newer = r.version > state.latest
      Object.assign(state, { lock: r.lock, latest: r.version, activeVersion: r.activeVersion })
      applyMode()
      if (newer) status(`v${r.version} was saved meanwhile: open it from Versions.`, "warn-text")
    } catch (_) {}
  }, 20000)

  $("#map-edit").onclick = async () => {
    try {
      const r = await lockCall("lock")
      Object.assign(state, { mode: "edit", lock: r.lock, latest: r.version, activeVersion: r.activeVersion })
      startHeartbeat()
      applyMode()
      renderDetails()
      status("You're editing it: others see it read-only.", "ok-text")
    } catch (err) {
      state.lock = err.body && err.body.lock
      applyMode()
      status(err.message, "error-text")
    }
  }
  $("#map-stop").onclick = async () => {
    if (!mayDiscard()) return
    state.discard = false
    await release()
    await open(state.id, state.version) // back to the saved version, read-only
    status("Stopped editing: the lock is free.", "")
  }

  // a question in the bar instead of a browser dialog
  function confirmInBar(text, label, onYes) {
    const box = $("#map-confirm")
    const yes = h("button", "danger", label)
    yes.type = "button"
    const no = h("button", "", "Cancel")
    no.type = "button"
    const close = () => ((box.hidden = true), box.replaceChildren())
    yes.onclick = () => (close(), onYes())
    no.onclick = close
    box.replaceChildren(h("span", "warn-text", text), yes, no)
    box.hidden = false
  }

  async function activate(force) {
    if (dirty()) return status("Save first: Activate works on a saved version.", "error-text")
    const problems = []
    if (used.missing.size) problems.push(`${used.missing.size} mandatory not mapped`)
    if (used.findings.size) problems.push(`${used.findings.size} arc${used.findings.size === 1 ? "" : "s"} needing logic`)
    if (problems.length && !force) return confirmInBar(`v${state.version} has ${problems.join(" and ")}.`, "Activate anyway", () => activate(true))
    try {
      const r = await lockCall("activate", { version: state.version })
      state.activeVersion = r.activeVersion
      state.lock = r.lock
      applyMode()
      await refreshList()
      await refreshVersions()
      status(`v${state.version} is now the active version.`, "ok-text")
    } catch (err) {
      status(err.message, "error-text")
    }
  }
  $("#map-activate").onclick = () => activate(false)

  // the versions list
  $("#map-versions").onclick = async (e) => {
    e.stopPropagation()
    const p = $("#versions-panel")
    p.hidden = !p.hidden
    if (!p.hidden) await refreshVersions()
  }
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".versions-wrap")) $("#versions-panel").hidden = true
  })
  async function refreshVersions() {
    applyMode()
    const p = $("#versions-panel")
    if (p.hidden || !state.id) return
    const list = await api("/app/mappings/api/mappings?id=" + encodeURIComponent(state.id) + "&versions=1")
    p.replaceChildren(
      ...list.map((v) => {
        const row = h("div", "version-row" + (v.version === state.version ? " current" : ""))
        row.append(h("strong", "mono", "v" + v.version), h("span", "badge-active", v.active ? "✓ active" : ""))
        const info = h("div", "")
        info.append(h("div", "comment", v.note || "(no comment)"), h("div", "meta", `${(v.created || "").slice(0, 16).replace("T", " ")} · ${v.author || "?"}`))
        row.append(info)
        const openBtn = h("button", "", v.version === state.version ? "Open now" : "Open")
        openBtn.type = "button"
        openBtn.disabled = v.version === state.version
        openBtn.onclick = async () => {
          p.hidden = true
          if (!mayDiscard()) return
          state.discard = false
          try {
            await open(state.id, v.version)
          } catch (err) {
            status("Can't open that version: " + err.message, "error-text")
          }
        }
        row.append(openBtn)
        return row
      }),
    )
  }

  // every change to the rules goes through here: undo, lines, rows, details
  function setRules(rules, { keepUndo = false } = {}) {
    if (!editing()) return status(readOnlyMessage(), "error-text")
    if (!keepUndo) {
      state.undo.push(JSON.stringify(state.rules))
      if (state.undo.length > 100) state.undo.shift()
    }
    state.rules = rules
    used = usedKeys()
    if (destTable.filter) destTable.setFilter(destFilter())
    destTable.render()
    sourceTable.render()
    renderDetails()
    showDirty()
  }

  /* the two trees */

  function wire(toolsEl, table) {
    const count = $("[data-count]", toolsEl)
    const total = () => (count.textContent = table.count() + " nodes")
    $("[data-expand]", toolsEl).onclick = () => table.expandAll()
    $("[data-collapse]", toolsEl).onclick = () => table.collapseAll()
    let timer
    $("[data-search]", toolsEl).oninput = (e) => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const hits = table.search(e.target.value)
        if (hits == null) total()
        else count.textContent = hits + (hits === 1 ? " match" : " matches")
      }, 150)
    }
    return { total, reset: () => ($("[data-search]", toolsEl).value = "") }
  }

  // which source and target keys the rules use (for the row marks), and which mandatory targets have no rule yet;
  // recomputed on each change
  function usedKeys() {
    const src = new Set()
    const dst = new Set()
    for (const r of state.rules) {
      dst.add(Mapping.nodeKeyOf(r.target))
      for (const s of Mapping.linksOf(state.rules, r).sources) src.add(s)
    }
    const missing = missingKeys(dst)
    const box = $("#dest-missing")
    box.textContent = missing.size ? `${missing.size} mandatory not mapped` : structure ? "all mandatory mapped" : ""
    box.className = missing.size ? "error-text" : "ok-text"
    const findings = findingsOf()
    const fb = $("#dest-findings")
    fb.hidden = !findings.size
    fb.textContent = `${findings.size} arc${findings.size === 1 ? "" : "s"} need${findings.size === 1 ? "s" : ""} logic`
    // the targets with findings, for the row marks
    const findingKeys = new Set([...findings.keys()].map((id) => state.rules.find((r) => r.id === id)).filter(Boolean).map((r) => Mapping.nodeKeyOf(r.target)))
    return { src, dst, missing, findings, findingKeys }
  }

  // A3: the design-time checks (checks.js) for every rule: Map(rule id -> findings)
  function findingsOf(rules = state.rules) {
    if (!structure) return new Map()
    return ConvChecks.checkRules(rules, {
      dest: (k) => destTable.node(k) && destTable.node(k).node,
      sourceShape: (p) => {
        const n = schema && sourceTable.node(p)
        return n && n.xsd ? ConvChecks.shapeOfSource(n.xsd.facets, n.xsd.min === 0) : null
      },
      contextOf: (t) => Mapping.contextOf(rules, t, false),
      resolve: Mapping.resolve,
      valueMaps: {},
    })
  }

  // A2: the source data in Simulate's input, read once per text (for the pipeline editor's sample values)
  let sampleCache = { text: null, data: null }
  function sampleData() {
    const text = ($("#sim-input") ? $("#sim-input").value : "").trim()
    if (!text) return null
    if (sampleCache.text !== text) {
      let data = null
      try {
        if (schema && schema.edifact) data = SourceData.fromEdifact(text, schema.edifact).data
        else if (text.startsWith("<")) data = schema ? SourceData.fromXml(text, schema.tree(state.sourceRoot), state.sourceRoot).data : null
        else data = SourceData.fromJson(text).data
      } catch {
        data = null
      }
      sampleCache = { text, data }
    }
    return sampleCache.data
  }

  // the pipeline editor for one rule (A2)
  function pipelineFor(rule) {
    const n = destTable.node(Mapping.nodeKeyOf(rule.target))
    return PipelineEditor.render(rule, {
      node: n && n.node,
      sample: () => {
        const data = sampleData()
        return data ? { data, ctx: Mapping.contextOf(state.rules, rule.target, false) } : null
      },
      check: (draft) => findingsOf(state.rules.map((x) => (x.id === draft.id ? draft : x))).get(draft.id) || [],
      apply: (r) => {
        state.selected.rule = r.id
        setRules(state.rules.map((x) => (x.id === rule.id ? r : x)))
        status(`${rule.id}: the steps are applied.`, "")
      },
      status,
    })
  }
  let jsonOpen = false // the JSON under a pipeline editor: closed unless opened

  // A mandatory node (status M) is "not mapped" when its parent will be written (the message itself, or a group,
  // segment or composite that has a rule somewhere inside) but no rule targets the node or anything inside it: the
  // same check Simulate makes, before running it. UNH and UNT are written by the engine.
  function missingKeys(dst) {
    const missing = new Set()
    if (!structure) return missing
    const live = new Set() // every node with a rule on it or below it
    for (const k of dst) for (let i = k.length; i > 0; i = k.lastIndexOf("/", i - 1)) live.add(k.slice(0, i))
    const walk = (list) => {
      for (const n of list) {
        if (n.type === "segment" && AUTO_SEGMENTS.has(n.tag)) continue
        if (!live.has(n.key)) {
          if (n.min > 0) missing.add(n.key)
          continue // nothing is written inside it, so nothing inside can be missing
        }
        walk(n.children || [])
      }
    }
    walk(structure.tree)
    return missing
  }
  const AUTO_SEGMENTS = new Set(["UNH", "UNT"])
  const AUTO_WHY = {
    UNH: "Written automatically: message reference (from the envelope, or 1), type ORDERS and the directory version.",
    UNT: "Written automatically: the number of segments (UNH to UNT) and the same message reference as UNH.",
  }
  // the tag of the UNH or UNT segment this node is (or is inside), or ""
  const autoSegment = (n) => {
    for (let p = n; p; p = p.parent) if (p.node.type === "segment") return AUTO_SEGMENTS.has(p.node.tag) ? p.node.tag : ""
    return ""
  }
  let used = { src: new Set(), dst: new Set(), missing: new Set(), findings: new Map(), findingKeys: new Set() }
  // the destination's filters (the checkboxes "mapped" and "mandatory"): a node shows when it fits one that is on
  const destFilter = () => {
    const mapped = $("#dest-mapped").checked
    const mandatory = $("#dest-mandatory").checked
    if (!mapped && !mandatory) return null
    const dst = used.dst
    // "mandatory": the nodes the message must have: M, inside a parent that must be there too (M all the way up), or
    // inside a part you map (a node with a rule on it or below). An M node inside an optional, unmapped group isn't.
    const live = new Set()
    for (const k of dst) for (let i = k.length; i > 0; i = k.lastIndexOf("/", i - 1)) live.add(k.slice(0, i))
    const memo = new Map()
    const required = (n) => {
      if (!n) return true
      if (!memo.has(n)) memo.set(n, !!(n.cols && n.cols.status === "M") && (!n.parent || live.has(n.parent.key) || required(n.parent)))
      return memo.get(n)
    }
    return (n) => (mapped && dst.has(n.key)) || (mandatory && required(n))
  }
  const clearDestFilters = () => ($("#dest-mapped").checked = $("#dest-mandatory").checked = false)

  const sourceTable = new TreeTable($("#source-tree"), [
    { key: "name", label: "Name" },
    { key: "occ", label: "Occ." },
    { key: "type", label: "Type" },
    { key: "details", label: "Rules" },
    { key: "doc", label: "Description" },
  ], {
    decorate(tr, n) {
      if (used.src.has(n.key)) tr.classList.add("used")
      if (state.selected.side === "source" && state.selected.key === n.key) tr.classList.add("selected")
      if (n.drag) {
        tr.draggable = true
        tr.classList.add("draggable")
        tr.ondragstart = (e) => {
          if (!editing()) {
            e.preventDefault()
            return status(readOnlyMessage(), "error-text")
          }
          dragging = n.drag
          e.dataTransfer.setData("text/plain", n.key)
          e.dataTransfer.effectAllowed = "link"
        }
        tr.ondragend = () => {
          dragging = null
          clearDropMarks()
        }
      }
      tr.onclick = () => select("source", n.key, "")
    },
    onRender: () => scheduleLines(),
  })

  const destTable = new TreeTable($("#dest-tree"), [
    { key: "name", label: "Name" },
    { key: "status", label: "St." },
    { key: "max", label: "Max" },
    { key: "format", label: "Format" },
    { key: "desc", label: "Description" },
    { key: "pos", label: "Pos." },
  ], {
    decorate(tr, n) {
      if (used.dst.has(n.key)) tr.classList.add("mapped")
      if (n.node.min > 0) tr.classList.add("mandatory")
      // UNH and UNT (and what is inside them): written by the engine, never mapped
      const auto = autoSegment(n)
      if (auto) {
        tr.classList.add("auto")
        const cell = tr.querySelector(".col-name")
        if (n.node.type === "segment") cell.append(h("span", "auto-tag", "auto"))
        cell.title = (cell.title ? cell.title + "\n" : "") + AUTO_WHY[auto]
      }
      if (used.findingKeys.has(n.key)) {
        const mark = h("span", "finding-mark", "!")
        mark.title = "A rule here needs logic: click to see why"
        tr.querySelector(".col-name").append(mark)
      }
      if (used.missing.has(n.key)) {
        tr.classList.add("missing")
        tr.querySelector(".col-name").title += "\nmandatory, not mapped yet"
      }
      if (state.selected.side === "dest" && state.selected.key === n.key) tr.classList.add("selected")
      tr.ondragover = (e) => {
        if (!dragging) return
        const r = Mapping.drop(state.rules, dragging, n.node)
        clearDropMarks()
        tr.classList.add(r.ok ? "drop-ok" : "drop-no")
        tr.title = r.ok ? "" : r.why
        if (r.ok) {
          e.preventDefault()
          e.dataTransfer.dropEffect = "link"
        }
      }
      tr.ondragleave = () => tr.classList.remove("drop-ok", "drop-no")
      tr.ondrop = (e) => {
        e.preventDefault()
        const src = dragging
        dragging = null
        clearDropMarks()
        if (!src) return
        const r = Mapping.drop(state.rules, src, n.node)
        if (!r.ok) return status(r.why, "error-text")
        const res = Mapping.apply(state.rules, r.change)
        state.selected = { side: "dest", key: n.key, rule: res.rule.id }
        setRules(res.rules)
      }
      tr.onclick = () => select("dest", n.key, "")
    },
    onRender: () => scheduleLines(),
    onReset: () => {
      destTools.reset()
      clearDestFilters()
    },
  })
  const sourceTools = wire($("#source-tools"), sourceTable)
  const destTools = wire($("#dest-tools"), destTable)
  $("#dest-mapped").onchange = $("#dest-mandatory").onchange = () => {
    destTable.setFilter(destFilter())
    destTools.total()
  }

  let dragging = null
  function clearDropMarks() {
    for (const tr of document.querySelectorAll(".drop-ok, .drop-no")) tr.classList.remove("drop-ok", "drop-no")
  }

  /* left: the XSD */

  const XSD_BADGE = {
    element: ["E", "b-element"],
    attribute: ["A", "b-attribute"],
    text: ["T", "b-text"],
    sequence: ["seq", "b-compositor"],
    choice: ["choice", "b-choice"],
    all: ["all", "b-compositor"],
    any: ["any", "b-compositor"],
    anyAttribute: ["A*", "b-attribute"],
  }

  // the view node of an XSD node; segs: the path from the root object (see mapping.js)
  // an EDIFACT source (edifact-read.js schemaTree) shows the EDIFACT badges: SG, SEG, C, D
  const EDI_SOURCE_BADGE = { group: ["SG", "b-group"], segment: ["SEG", "b-segment"], composite: ["C", "b-composite"] }
  // a view node whose children are made on first read (a lazy schema node: xsd.js, desttree.js; tree.js reads them
  // when the row is opened)
  function lazyView(view, build) {
    let kids = null
    view.lazy = true
    Object.defineProperty(view, "children", {
      configurable: true,
      enumerable: false,
      get() {
        if (!kids) {
          view.lazy = false
          kids = build()
        }
        return kids
      },
      set(v) {
        kids = v
        view.lazy = false
      },
    })
    return view
  }

  function fromXsd(n, segs, isRoot, parentKey, i) {
    const wasLazy = !!n.lazy // read before n.children (reading builds it)
    const [badge, badgeClass] = schema && schema.edifact && !isRoot
      ? EDI_SOURCE_BADGE[n.type] || ["D", "b-data"]
      : XSD_BADGE[n.kind] || ["?", ""]
    let mySegs = segs
    let key
    let drag = null
    if (n.kind === "element") {
      mySegs = isRoot ? [] : segs.concat({ name: n.name, rep: n.max > 1 })
      key = isRoot ? "/" : mySegs.map((s) => s.name).join(".")
    } else if (n.kind === "attribute" || n.kind === "text") {
      mySegs = segs.concat({ name: n.kind === "text" ? "#text" : "@" + n.name, rep: false })
      key = mySegs.map((s) => s.name).join(".")
    } else {
      key = parentKey + "|" + n.kind + i // a compositor: not part of the path, not draggable
    }
    const children = wasLazy ? null : n.children.map((c, j) => fromXsd(c, mySegs, false, key, j))
    if (n.kind === "element" || n.kind === "attribute" || n.kind === "text") {
      const complex = n.kind === "element" && n.children.some((c) => c.kind !== "text")
      drag = {
        kind: n.kind,
        segs: mySegs,
        isRoot,
        repeat: n.kind === "element" && n.max > 1,
        complex,
        hasText: n.children.some((c) => c.kind === "text"),
      }
    }
    const view = {
      key,
      drag: n.recursive ? null : drag,
      name: n.kind === "attribute" ? "@" + n.name : n.name,
      badge,
      badgeClass,
      xsd: n, // the XSD reader's node (facets, min) for the design-time checks
      title: n.kind + (n.recursive ? " (recursive: its content is shown above)" : "") + (key && !key.includes("|") ? "\npath: " + key : ""),
      cols: {
        occ: Xsd.occText(n),
        type: n.type,
        details: [n.details, n.recursive ? "↻ recursive" : ""].filter(Boolean).join(", "),
        doc: n.doc,
      },
    }
    if (wasLazy) return lazyView(view, () => n.children.map((c, j) => fromXsd(c, mySegs, false, key, j)))
    view.children = children
    return view
  }

  function messages(list, cls) {
    const box = $("#xsd-messages")
    box.replaceChildren(...list.map((m) => h("p", "msg " + cls, m)))
  }

  function showRoot(name) {
    state.sourceRoot = name
    const tree = schema.tree(name)
    sourceTools.reset()
    sourceTable.set(tree ? [fromXsd(tree, [], true, "", 0)] : [], 2)
    sourceTools.total()
    $("#source-tools").hidden = false
    messages(schema.warnings, "warn")
  }

  function clearSource(text) {
    schema = null
    $("#source-tools").hidden = true
    $("#xsd-root").hidden = true
    sourceTable.set([])
    if (text) $("#source-tree").replaceChildren(h("div", "empty muted", text))
  }

  // reads an XSD (from a file or a saved mapping) and shows its tree; false if it can't be read
  function loadXsd(text, fileName, rootName) {
    $("#xsd-name").textContent = fileName || "schema.xsd"
    try {
      schema = Xsd.parse(text)
    } catch (err) {
      clearSource()
      messages([err.message], "error")
      return false
    }
    messages([], "")
    if (!schema.roots.length) {
      clearSource()
      messages(["The schema has no global element (xs:element directly under xs:schema), so there is no document to show."], "error")
      return false
    }
    state.sourceXsd = text
    state.sourceName = fileName || ""
    state.sourceMessage = ""
    const sel = $("#xsd-root")
    sel.replaceChildren(...schema.roots.map((r) => new Option(r, r)))
    sel.hidden = schema.roots.length < 2
    const root = rootName && schema.roots.includes(rootName) ? rootName : schema.roots[0]
    sel.value = root
    sel.onchange = () => {
      showRoot(sel.value)
      showDirty()
    }
    showRoot(root)
    return true
  }

  $("#xsd-upload").onclick = () => (editing() ? $("#xsd-file").click() : status(readOnlyMessage(), "error-text"))
  $("#xsd-file").onchange = async (e) => {
    const file = e.target.files[0]
    e.target.value = "" // the same file can be chosen again
    if (!file) return
    if (file.size > MAX_XSD_BYTES) {
      $("#xsd-name").textContent = file.name
      messages([`${file.name} is ${(file.size / 1048576).toFixed(1)} MB; the limit is 5 MB.`], "error")
      return
    }
    if (loadXsd(await file.text(), file.name)) {
      catalog = null // Save adds the schema to the catalog
      afterLoad()
      showDirty()
    }
  }

  // an EDIFACT message as the source (step 4 part 2): its structure from the catalog, shown as a schema tree
  // (edifact-read.js schemaTree); Simulate reads EDIFACT text into the object the rules read. false if it fails.
  async function loadSourceEdifact(name) {
    let s
    try {
      const res = await fetch("/app/mappings/api/structure?name=" + encodeURIComponent(name))
      if (!res.ok) throw new Error(res.status + " " + res.statusText)
      s = await res.json()
    } catch (err) {
      messages(["Can't load " + name + ": " + err.message], "error")
      return false
    }
    const tree = EdifactRead.schemaTree(s)
    schema = { roots: [s.message], warnings: [], targetNamespace: "", tree: () => tree, edifact: s }
    state.sourceMessage = name
    state.sourceXsd = ""
    state.sourceName = ""
    $("#xsd-name").textContent = `${s.message} ${s.version.replace("D:", "D.")} · reads EDIFACT`
    $("#xsd-root").hidden = true
    messages([], "")
    showRoot(s.message)
    return true
  }

  /* right: an EDIFACT message of the catalog, or a schema (XSD → XML, JSON Schema → JSON) */

  const EDI_BADGE = { group: ["SG", "b-group"], segment: ["SEG", "b-segment"], composite: ["C", "b-composite"], element: ["D", "b-data"] }

  // as the UN directory prints it: M(andatory) / C(onditional), and the maximum number of occurrences
  const statusOf = (n) => (n.min > 0 ? "M" : "C")
  const maxOf = (n) => (n.max === Infinity || n.max == null ? "∞" : String(n.max))

  function fromEdi(n) {
    const [badge, badgeClass] = EDI_BADGE[n.type] || ["?", ""]
    return {
      key: n.key,
      node: n,
      name: n.type === "segment" ? n.tag : n.key.slice(n.key.lastIndexOf("/") + 1),
      badge,
      badgeClass,
      title: n.type + "\npath: " + n.key,
      cols: { status: statusOf(n), max: maxOf(n), format: n.format || "", desc: n.name || "", pos: n.pos || "" },
      children: (n.children || []).map(fromEdi),
    }
  }

  // every destination load gets a number: an answer that comes after a newer load (the page's default ORDERS
  // while a mapping with a schema destination opens) is dropped
  let destLoads = 0
  async function loadDest(file) {
    const mine = ++destLoads
    $("#dest-tree").replaceChildren(h("div", "empty muted", "Loading…"))
    try {
      const res = await fetch("/app/mappings/api/structure?name=" + encodeURIComponent(file))
      if (!res.ok) throw new Error(res.status + " " + res.statusText)
      const s = await res.json()
      if (mine !== destLoads) return
      Mapping.targetKeys(s.tree)
      structure = s
      state.target = file
      state.destName = state.destXsd = state.destRoot = ""
      destSchema = null
      $("#dest-root").hidden = true
      const pick = $("#dest-version")
      pick.hidden = false
      // a message from the catalog that the dropdown doesn't list yet (it starts with ORDERS D.96A and D.01B)
      if (![...pick.options].some((o) => o.value === file)) pick.add(new Option(file.replace("_", " ").replace(/ D(\d\d)/, " D.$1"), file))
      pick.value = file
      $("#dest-name").textContent = `${s.message} ${s.version} (${s.agency})`
      destTools.reset()
      clearDestFilters()
      destTable.filter = null
      destTable.set(s.tree.map(fromEdi), 0)
      destTools.total()
      afterLoad()
    } catch (err) {
      if (mine !== destLoads) return
      $("#dest-tree").replaceChildren(h("div", "empty msg error", "Can't load " + file + ": " + err.message))
    }
  }
  $("#dest-version").onchange = async (e) => {
    await loadDest(e.target.value)
    showDirty()
  }

  // a schema destination's view node: records (an element with children, a JSON object) and fields
  const SCHEMA_BADGE = { record: ["R", "b-group"], element: ["E", "b-element"], attribute: ["A", "b-attribute"], text: ["T", "b-text"] }
  function fromDestSchema(n) {
    const [badge, badgeClass] = SCHEMA_BADGE[n.type === "record" ? "record" : n.as] || ["?", ""]
    const view = {
      key: n.key,
      node: n,
      name: n.id,
      badge,
      badgeClass,
      title: (n.type === "record" ? "record" : n.as) + "\npath: " + n.key,
      cols: { status: statusOf(n), max: maxOf(n), format: n.details || n.schemaType || "", desc: n.name || "", pos: "" },
      ...(n.lazy ? {} : { children: (n.children || []).map(fromDestSchema) }),
    }
    return n.lazy ? lazyView(view, () => (n.children || []).map(fromDestSchema)) : view
  }
  function showDestRoot(name) {
    structure = DestTree.fromSchema(destSchema, name, Xsd.kindOf(state.destXsd))
    Mapping.targetKeys(structure.tree)
    state.destRoot = name
    destTools.reset()
    clearDestFilters()
    destTable.filter = null
    destTable.set(structure.tree.map(fromDestSchema), 1)
    destTools.total()
    afterLoad()
  }
  // reads a destination schema (from a file, the catalog or a saved mapping); false if it can't be read
  function loadDestSchema(text, fileName, rootName) {
    let parsed
    try {
      parsed = Xsd.parse(text)
    } catch (err) {
      status("Destination schema: " + err.message, "error-text")
      return false
    }
    if (!parsed.roots.length) {
      status("The destination schema has no global element, so there is no document to write.", "error-text")
      return false
    }
    destLoads++ // a slower EDIFACT load still on its way must not replace this
    destSchema = parsed
    state.destXsd = text
    state.destName = fileName || ""
    state.target = ""
    const json = Xsd.kindOf(text) === "json-schema"
    $("#dest-version").hidden = true
    $("#dest-name").textContent = (fileName || "schema") + (json ? " · writes JSON" : " · writes XML")
    const sel = $("#dest-root")
    sel.replaceChildren(...parsed.roots.map((r) => new Option(r, r)))
    sel.hidden = parsed.roots.length < 2
    const root = rootName && parsed.roots.includes(rootName) ? rootName : parsed.roots[0]
    sel.value = root
    sel.onchange = () => {
      showDestRoot(sel.value)
      showDirty()
    }
    showDestRoot(root)
    return true
  }
  $("#dest-upload").onclick = () => (editing() ? $("#dest-file").click() : status(readOnlyMessage(), "error-text"))
  $("#dest-file").onchange = async (e) => {
    const file = e.target.files[0]
    e.target.value = ""
    if (!file) return
    if (file.size > MAX_XSD_BYTES) return status(`${file.name} is ${(file.size / 1048576).toFixed(1)} MB; the limit is 5 MB.`, "error-text")
    if (loadDestSchema(await file.text(), file.name)) {
      catalog = null // Save adds the schema to the catalog
      showDirty()
      document.dispatchEvent(new CustomEvent("catalog:chosen", { detail: { side: "dest", ref: "" } }))
    }
  }

  /* the structures catalog (api/structures): choose a side's structure in an SAP Select Dialog */

  let catalog = null // { schemas, edifact }, fetched once per page
  // side: "source" (the uploaded schemas) | "dest" (the schemas, or the EDIFACT messages of one directory: the
  // dropdown chooses)
  async function pickFromCatalog(side) {
    if (!editing()) return status(readOnlyMessage(), "error-text")
    const dlg = $("#cat-dialog")
    const list = $("#cat-list")
    const search = $("#cat-search")
    const dirSel = $("#cat-dir")
    if (!catalog) {
      try {
        catalog = await api("/app/mappings/api/structures")
      } catch (err) {
        return status("Can't read the catalog: " + err.message, "error-text")
      }
    }
    const dest = side === "dest"
    $("#cat-title").textContent = dest ? "Destination: a schema or an EDIFACT message" : "Source: a schema or an EDIFACT message"
    // what is in use on this side: an EDIFACT message (its name), or a schema
    const current = dest ? state.target || "" : state.sourceMessage
    const dirs = [...new Set(catalog.edifact.map((e) => e.directory))]
    dirSel.hidden = false
    dirSel.replaceChildren(new Option("Schemas (XML, JSON)", "schemas"), ...dirs.map((d) => new Option("EDIFACT " + catalog.edifact.find((e) => e.directory === d).version, d)))
    const m = /_(D\d\d[A-Z])$/.exec(current)
    dirSel.value = m && dirs.includes(m[1]) ? m[1] : "schemas"
    search.value = ""
    let chosen = null

    // one list item per entry: single choice (is-selected), as the Select Dialog shows it
    const items = () => {
      if (dirSel.value === "schemas") return catalog.schemas.map((s) => ({ key: s.id, title: s.name, sub: (s.kind === "xsd" ? "XSD" : "JSON Schema") + (s.root ? " · root " + s.root : "") + (s.fileName && s.fileName !== s.name ? " · " + s.fileName : ""), entry: s }))
      return catalog.edifact.filter((e) => e.directory === dirSel.value).map((e) => ({ key: e.target, title: e.message, sub: e.version, entry: e }))
    }
    function render() {
      const q = search.value.trim().toLowerCase()
      const shown = items().filter((i) => !q || (i.title + " " + i.sub).toLowerCase().includes(q))
      list.replaceChildren(...shown.map((i) => {
        const li = document.createElement("li")
        li.className = "fd-list__item" + (i.key === current ? " cat-current" : "")
        li.setAttribute("role", "option")
        li.tabIndex = 0
        li.dataset.key = i.key
        const t = document.createElement("span")
        t.className = "fd-list__title"
        t.textContent = i.title
        const sub = document.createElement("span")
        sub.className = "fd-list__secondary"
        sub.textContent = i.sub + (i.key === current ? " · in use" : "")
        li.append(t, sub)
        li.onclick = () => choose(i, li)
        li.ondblclick = () => (choose(i, li), finish())
        return li
      }))
      $("#cat-empty").hidden = shown.length > 0
      $("#cat-empty").textContent = !dest && !catalog.schemas.length ? "No schemas in the catalog yet: upload one (here, or on the Structures page)." : "Nothing matches."
      $("#cat-count").textContent = shown.length + (dirSel.value !== "schemas" ? " messages" : " schemas")
      if (chosen && !shown.some((i) => i.key === chosen.key)) choose(null)
      else if (chosen) choose(chosen, list.querySelector(`[data-key="${CSS.escape(chosen.key)}"]`))
    }
    function choose(i, li) {
      chosen = i
      for (const x of list.children) {
        x.classList.toggle("is-selected", x === li)
        x.setAttribute("aria-selected", String(x === li))
      }
      $("#cat-ok").disabled = !i
    }
    const close = () => {
      dlg.classList.remove("fd-dialog--active")
      dlg.onkeydown = null
    }
    async function finish() {
      if (!chosen) return
      const pick = chosen.entry
      close()
      if (dest && pick.target) {
        if (pick.target === state.target) return
        await loadDest(pick.target)
        showDirty()
      } else if (pick.target) {
        if (pick.target === state.sourceMessage) return
        if (await loadSourceEdifact(pick.target)) {
          afterLoad()
          showDirty()
        }
      } else {
        try {
          const s = await api("/app/mappings/api/structures?id=" + encodeURIComponent(pick.id))
          const ok = dest ? loadDestSchema(s.content, s.fileName || s.name, s.root) : loadXsd(s.content, s.fileName || s.name, s.root)
          if (ok) {
            if (!dest) afterLoad()
            showDirty()
          }
        } catch (err) {
          return status("Can't read that schema: " + err.message, "error-text")
        }
      }
      document.dispatchEvent(new CustomEvent("catalog:chosen", { detail: { side, ref: pick.ref } }))
    }
    search.oninput = render
    dirSel.onchange = render
    $("#cat-ok").onclick = finish
    $("#cat-cancel").onclick = close
    dlg.onclick = (e) => { if (e.target === dlg) close() }
    dlg.onkeydown = (e) => {
      e.stopPropagation()
      if (e.key === "Escape") return close()
      const li = e.target.closest && e.target.closest("#cat-list > li")
      if (e.key === "Enter" && li) return li.click(), finish()
      if (e.key === "Enter" && e.target === search && list.children.length === 1) return list.children[0].click(), finish()
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault()
        const all = [...list.children]
        const at = all.indexOf(li)
        const next = e.key === "ArrowDown" ? all[at + 1] || all[0] : all[at - 1]
        if (next) next.focus()
      }
    }
    render()
    $("#cat-ok").disabled = true
    dlg.classList.add("fd-dialog--active")
    search.focus()
    const cur = list.querySelector(".cat-current")
    if (cur) cur.scrollIntoView({ block: "center" })
  }
  $("#xsd-catalog").onclick = () => pickFromCatalog("source")
  $("#dest-catalog").onclick = () => pickFromCatalog("dest")

  // after a tree changes: rules whose ends aren't in the trees any more are counted
  function afterLoad() {
    used = usedKeys()
    destTable.render() // the marks (mapped, mandatory not mapped) depend on both the rules and the tree
    renderDetails()
    const missing = state.rules.filter((r) => {
      if (structure && !destTable.node(Mapping.nodeKeyOf(r.target))) return true
      return schema && Mapping.linksOf(state.rules, r).sources.some((s) => !sourceTable.node(s))
    })
    if (missing.length) {
      messages((schema ? schema.warnings : []).concat(
        `${missing.length} rule${missing.length > 1 ? "s point" : " points"} to fields that aren't in these trees: ` +
          missing.slice(0, 5).map((r) => r.id).join(", ") + (missing.length > 5 ? ", …" : "") + ". Their lines aren't drawn.",
      ), "warn")
    }
    scheduleLines()
  }

  /* selecting a row or a line, and the details panel */

  function select(side, key, ruleId) {
    state.selected = { side, key, rule: ruleId || "" }
    sourceTable.render()
    destTable.render()
    renderDetails()
  }

  function renderDetails() {
    const sel = state.selected
    const body = $("#details-body")
    const n = sel.side === "dest" ? destTable.node(sel.key) : sel.side === "source" ? sourceTable.node(sel.key) : null
    if (!n) {
      body.hidden = true
      $("#details-empty").hidden = false
      return
    }
    body.hidden = false
    $("#details-empty").hidden = true
    $("#d-path").textContent = sel.side === "dest" ? n.key : n.key === "/" ? "(the document root)" : n.key
    const rulesBox = $("#d-rules")
    rulesBox.replaceChildren()

    if (sel.side === "source") {
      $("#d-info").textContent = "source · " + (n.title || "").split("\n")[0] + " · " + n.cols.occ + (n.cols.type ? " · " + n.cols.type : "")
      $("#d-const-box").hidden = true
      $("#d-add").hidden = true
      const list = state.rules.filter((r) => Mapping.linksOf(state.rules, r).sources.includes(n.key))
      if (!list.length) rulesBox.append(h("p", "muted", "No rule reads this field yet. Drag it onto a destination node."))
      for (const r of list) rulesBox.append(ruleEditor(r))
      return
    }

    const t = n.node
    $("#d-info").textContent = `${t.type} · ${t.name || ""} · ${t.min > 0 ? "mandatory" : "conditional"}, max ${maxOf(t)}${used.missing.has(n.key) ? " · not mapped yet" : ""}${t.format ? " · " + t.format : ""}`
    $("#d-const-box").hidden = t.type !== "element"
    $("#d-add").hidden = false
    const list = state.rules.filter((r) => Mapping.nodeKeyOf(r.target) === n.key)
    if (!list.length) {
      rulesBox.append(h("p", "muted",
        t.type === "element" ? "No rule yet. Drag a source field here, or set a constant (e.g. a qualifier)."
          : t.type === "composite" ? "A composite: its data elements get the rules."
            : "No rule yet. Drop a repeating source element here for forEach, or an element with children for context."))
    }
    for (const r of list) rulesBox.append(ruleEditor(r))
  }

  // one rule as editable JSON: Apply, Delete, and a link to the node
  function ruleEditor(rule) {
    const box = h("div", "rule" + (state.selected.rule === rule.id ? " selected" : ""))
    const head = h("div", "rule-head")
    head.append(h("strong", "mono", rule.id))
    const links = Mapping.linksOf(state.rules, rule)
    head.append(h("span", "muted", links.sources.length ? "reads " + links.sources.join(", ") : "constant"))
    const go = h("button", "", "Show")
    go.type = "button"
    go.onclick = () => {
      destTable.reveal(Mapping.nodeKeyOf(rule.target))
      for (const s of links.sources) sourceTable.reveal(s)
      select("dest", Mapping.nodeKeyOf(rule.target), rule.id)
    }
    head.append(h("span", "spacer"), go)
    const del = h("button", "danger", "Delete")
    del.type = "button"
    del.onclick = () => deleteRule(rule.id)
    head.append(del)
    const found = used.findings.get(rule.id)
    if (found) box.append(findingsBox(rule, found))
    if (rule.accept && rule.accept.length) box.append(acceptedBox(rule))
    const target = destTable.node(Mapping.nodeKeyOf(rule.target))
    const piped = PipelineEditor.editable(rule) && target && target.node.type === "element" && state.rules.includes(rule)
    if (piped) box.append(pipelineFor(rule))
    const ta = h("textarea", "mono")
    ta.spellcheck = false
    ta.value = JSON.stringify(rule, null, 2)
    ta.rows = Math.min(10, ta.value.split("\n").length)
    const apply = h("button", "", "Apply")
    apply.type = "button"
    const err = h("span", "error-text")
    apply.onclick = () => {
      let r
      try {
        r = JSON.parse(ta.value)
      } catch (e) {
        err.textContent = "Not valid JSON: " + e.message
        return
      }
      const why = checkRule(r, rule.id)
      if (why) {
        err.textContent = why
        return
      }
      state.selected.rule = r.id
      if (state.selected.side === "dest") state.selected.key = Mapping.nodeKeyOf(r.target)
      setRules(state.rules.map((x) => (x.id === rule.id ? r : x)))
    }
    const foot = h("div", "rule-foot")
    foot.append(apply, err)
    box.prepend(head)
    if (piped) {
      // the JSON stays, behind a toggle
      const json = h("div", "rule-json")
      json.hidden = !jsonOpen
      json.append(ta, foot)
      const toggle = h("button", "linkish", jsonOpen ? "JSON ▾" : "JSON ▸")
      toggle.type = "button"
      toggle.onclick = (e) => {
        e.stopPropagation()
        jsonOpen = !jsonOpen
        json.hidden = !jsonOpen
        toggle.textContent = jsonOpen ? "JSON ▾" : "JSON ▸"
      }
      box.append(toggle, json)
    } else box.append(ta, foot)
    box.onclick = () => {
      if (state.selected.rule !== rule.id) {
        state.selected.rule = rule.id
        for (const b of document.querySelectorAll(".rule.selected")) b.classList.remove("selected")
        box.classList.add("selected")
        scheduleLines()
      }
    }
    return box
  }

  // A4: the findings of a rule, each with its fixes and "It's fine"
  function findingsBox(rule, found) {
    const box = h("div", "findings")
    for (const f of found) {
      const item = h("div", "finding")
      item.append(h("span", "finding-mark", "!"), h("span", "", f.message))
      const acts = h("div", "finding-acts")
      for (const fix of f.fixes) {
        const b = h("button", "", fix.label)
        b.type = "button"
        let input = null
        if (fix.ask) {
          input = h("input")
          input.placeholder = fix.ask
          input.maxLength = 350
          acts.append(input)
        }
        b.onclick = (e) => {
          e.stopPropagation()
          if (input && !input.value.trim()) {
            input.focus()
            return status(`${fix.ask}: please fill it in first.`, "error-text")
          }
          const r = ConvChecks.applyFix(rule, fix, input ? input.value : undefined)
          if (JSON.stringify(r) === JSON.stringify(rule)) return status("This fix can't be applied to a constant: edit the value instead.", "error-text")
          state.selected.rule = rule.id
          setRules(state.rules.map((x) => (x.id === rule.id ? r : x)))
          status(`${rule.id}: "${fix.label}" added.`, "")
        }
        acts.append(b)
      }
      const ok = h("button", "", "It's fine")
      ok.type = "button"
      ok.title = "Keep the rule as it is; the finding is saved as accepted with the mapping"
      ok.onclick = (e) => {
        e.stopPropagation()
        state.selected.rule = rule.id
        setRules(state.rules.map((x) => (x.id === rule.id ? ConvChecks.accept(rule, f.code) : x)))
      }
      acts.append(ok)
      item.append(acts)
      box.append(item)
    }
    return box
  }

  // the findings accepted with "It's fine", with a way back
  function acceptedBox(rule) {
    const box = h("div", "accepted muted")
    box.append("Accepted as fine: ")
    for (const code of rule.accept) {
      const b = h("button", "linkish", code + " ✕")
      b.type = "button"
      b.title = "Check this again"
      b.onclick = (e) => {
        e.stopPropagation()
        const r = Object.assign({}, rule, { accept: rule.accept.filter((c) => c !== code) })
        if (!r.accept.length) delete r.accept
        setRules(state.rules.map((x) => (x.id === rule.id ? r : x)))
      }
      box.append(b, " ")
    }
    return box
  }

  // the toolbar's "N arcs need logic": each click shows the next one
  let nextFinding = 0
  $("#dest-findings").onclick = () => {
    const ids = [...used.findings.keys()]
    if (!ids.length) return
    const rule = state.rules.find((r) => r.id === ids[nextFinding++ % ids.length])
    if (!rule) return
    const key = Mapping.nodeKeyOf(rule.target)
    destTable.reveal(key)
    for (const s of Mapping.linksOf(state.rules, rule).sources) sourceTable.reveal(s)
    select("dest", key, rule.id)
  }

  // the same checks as the server (api/mappings), so Save doesn't fail on a rule edited here
  function checkRule(r, oldId) {
    if (r === null || typeof r !== "object" || Array.isArray(r)) return "A rule is an object."
    for (const k of Object.keys(r)) if (!["id", "target", "expr", "forEach", "context", "when", "accept"].includes(k)) return `Unknown key "${k}".`
    if (r.accept !== undefined && !(Array.isArray(r.accept) && r.accept.every((c) => typeof c === "string" && c.length <= 20))) return 'accept must be a list of finding codes ("It\'s fine").'
    if (typeof r.id !== "string" || !r.id || r.id.length > 100) return "id is required (at most 100 characters)."
    if (r.id !== oldId && state.rules.some((x) => x.id === r.id)) return `The id "${r.id}" is already used.`
    if (typeof r.target !== "string" || !/^[A-Za-z0-9#\[\]\/_.-]+$/.test(r.target)) return "target must be a path like SG25/LIN/C212/7140."
    if (structure && !destTable.node(Mapping.nodeKeyOf(r.target))) return `${r.target} isn't in ${state.target || structure.name}.`
    for (const k of ["forEach", "context"]) if (r[k] !== undefined && typeof r[k] !== "string") return `${k} must be a path.`
    if (r.expr === undefined && r.forEach === undefined && r.context === undefined && r.when === undefined) return "The rule does nothing: give it expr, forEach, context or when."
    return ""
  }

  function deleteRule(id) {
    if (state.selected.rule === id) state.selected.rule = ""
    setRules(state.rules.filter((r) => r.id !== id))
  }

  $("#d-const-set").onclick = () => {
    const key = state.selected.key
    const v = $("#d-const").value
    if (!v.trim()) return
    const n = destTable.node(key)
    if (!n || n.node.type !== "element") return
    const value = /^-?\d+(\.\d+)?$/.test(v.trim()) && !/^0\d/.test(v.trim()) ? Number(v.trim()) : v
    const res = Mapping.apply(state.rules, { target: key, set: { expr: value } })
    state.selected.rule = res.rule.id
    $("#d-const").value = ""
    setRules(res.rules)
  }

  $("#d-add").onclick = () => {
    const key = state.selected.key
    const n = destTable.node(key)
    if (!n) return
    const rule = { id: Mapping.newId(state.rules, key), target: key }
    if (n.node.type === "element") rule.expr = ""
    else rule.context = ""
    // a draft: shown as an editor, added when it's applied
    const box = ruleEditor(rule)
    const apply = box.querySelector(".rule-foot button")
    const err = box.querySelector(".error-text")
    const ta = box.querySelector("textarea")
    box.querySelector(".rule-head .danger").onclick = () => box.remove()
    apply.textContent = "Add"
    apply.onclick = () => {
      let r
      try {
        r = JSON.parse(ta.value)
      } catch (e) {
        err.textContent = "Not valid JSON: " + e.message
        return
      }
      const why = checkRule(r, null)
      if (why) {
        err.textContent = why
        return
      }
      state.selected.rule = r.id
      setRules(state.rules.concat(r))
    }
    $("#d-rules").prepend(box)
    ta.focus()
  }

  /* the lines between the trees */

  let linesQueued = false
  function scheduleLines() {
    if (linesQueued) return
    linesQueued = true
    requestAnimationFrame(() => {
      linesQueued = false
      drawLines()
    })
  }

  function drawLines() {
    const svg = $("#links")
    const panes = $("#panes")
    const pr = panes.getBoundingClientRect()
    svg.setAttribute("width", pr.width)
    svg.setAttribute("height", pr.height)
    svg.replaceChildren()
    if (!schema || !structure) return
    const srcPane = $("#source").getBoundingClientRect()
    const dstPane = $("#dest").getBoundingClientRect()
    const x1 = srcPane.right - pr.left
    const x2 = dstPane.left - pr.left
    // a row's middle, kept inside the visible part of its tree (dashed when it isn't the row itself, or is clamped)
    const point = (table, wrap, key) => {
      const hit = table.rowOf(key)
      if (!hit) return null
      const w = wrap.getBoundingClientRect()
      const head = wrap.querySelector("thead")
      const top = w.top + (head ? head.getBoundingClientRect().height : 0)
      const r = hit.tr.getBoundingClientRect()
      let y = r.top + r.height / 2
      let exact = hit.exact
      if (y < top) (y = top + 2), (exact = false)
      if (y > w.bottom) (y = w.bottom - 2), (exact = false)
      return { y: y - pr.top, exact }
    }
    const sw = $("#source-tree")
    const dw = $("#dest-tree")
    const path = (d, cls) => {
      const p = document.createElementNS(SVG, "path")
      p.setAttribute("d", d)
      p.setAttribute("class", cls)
      return p
    }
    const curve = (xa, ya, xb, yb) => {
      const dx = Math.max(16, (xb - xa) / 2)
      return `M${xa} ${ya} C${xa + dx} ${ya}, ${xb - dx} ${yb}, ${xb} ${yb}`
    }
    for (const rule of state.rules) {
      const t = point(destTable, dw, Mapping.nodeKeyOf(rule.target))
      if (!t) continue
      const links = Mapping.linksOf(state.rules, rule)
      const ends = links.sources.map((s) => point(sourceTable, sw, s)).filter(Boolean)
      // a constant (no source): only the circle "C" and its line to the target, nothing on the left
      const constant = !links.sources.length
      if (!ends.length && !constant) continue
      const g = document.createElementNS(SVG, "g")
      const sel = state.selected.rule === rule.id
      const cls = "link " + links.kind + (sel ? " sel" : "")
      const found = used.findings.get(rule.id)
      // the circle: "!" when the checks found something (wins), "C" for a constant, "f" when the rule has logic
      const merge = constant || ends.length > 1 || links.fx || !!found
      const mx = (x1 + x2) / 2
      for (const s of ends) {
        const d = merge ? curve(x1, s.y, mx - 7, t.y) : curve(x1, s.y, x2, t.y)
        g.append(path(d, cls + (s.exact && t.exact ? "" : " dashed")))
        g.append(path(d, "hit"))
      }
      if (merge) {
        const d = `M${mx + 7} ${t.y} L${x2} ${t.y}`
        g.append(path(d, cls + (t.exact ? "" : " dashed")), path(d, "hit"))
        const c = document.createElementNS(SVG, "circle")
        c.setAttribute("cx", mx)
        c.setAttribute("cy", t.y)
        c.setAttribute("r", 7)
        c.setAttribute("class", "fx" + (found ? " warn" : "") + (sel ? " sel" : ""))
        const tx = document.createElementNS(SVG, "text")
        tx.setAttribute("x", mx)
        tx.setAttribute("y", t.y + 3)
        tx.setAttribute("class", "fx-text" + (found ? " warn" : ""))
        tx.textContent = found ? "!" : constant ? "C" : links.fx ? "f" : "+"
        g.append(c, tx)
      }
      const title = document.createElementNS(SVG, "title")
      title.textContent = rule.id + ": " + (constant ? "constant" : links.sources.join(", ")) + " → " + rule.target +
        (found ? "\n\n" + found.map((f) => "! " + f.message).join("\n") + "\n\nClick to see the fixes." : "")
      g.append(title)
      g.onclick = () => select("dest", Mapping.nodeKeyOf(rule.target), rule.id)
      svg.append(g)
    }
  }

  $("#source-tree").addEventListener("scroll", scheduleLines, { passive: true })
  $("#dest-tree").addEventListener("scroll", scheduleLines, { passive: true })
  window.addEventListener("resize", scheduleLines)

  /* keys: Delete removes the selected rule, Cmd/Ctrl+Z undoes */

  const typing = (el) => el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)
  // a click on a part of the page that isn't a row, a line or a control: nothing is selected any more, and the
  // bottom panel shows the help again (as when the page opens). Escape does the same.
  const KEEPS_SELECTION = "table.tree tbody tr, #links, .details, button, input, select, textarea, label, a, .splitter, .hsplitter"
  const deselect = () => {
    if (state.selected.side || state.selected.rule) select("", "", "")
  }
  document.addEventListener("click", (e) => {
    if (!e.target.closest(KEEPS_SELECTION)) deselect()
  })

  document.addEventListener("keydown", (e) => {
    if ($("#cat-dialog").classList.contains("fd-dialog--active")) return // the catalog dialog has its own keys
    if (e.key === "Escape" && !typing(document.activeElement)) return deselect()
    if (typing(document.activeElement)) return
    if ((e.key === "Delete" || e.key === "Backspace") && state.selected.rule) {
      e.preventDefault()
      deleteRule(state.selected.rule)
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
      e.preventDefault()
      undo()
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault()
      save()
    }
  })
  function undo() {
    if (!state.undo.length) return
    setRules(JSON.parse(state.undo.pop()), { keepUndo: true })
  }
  $("#map-undo").onclick = undo
  $("#map-name").oninput = () => showDirty()

  /* the mapping: list, open, new, save, history */

  async function api(url, opts) {
    const res = await fetch(url, opts)
    let body = null
    try {
      body = await res.json()
    } catch (_) {}
    if (!res.ok) {
      const err = new Error((body && body.message) || res.status + " " + res.statusText)
      err.status = res.status
      err.body = body
      throw err
    }
    return body
  }

  async function refreshList() {
    const list = await api("/app/mappings/api/mappings")
    const sel = $("#map-list")
    sel.replaceChildren(
      new Option("— new mapping —", ""),
      new Option("— load the sample (order.xml → ORDERS) —", "__sample"),
      ...list.map((m) => new Option(`${m.name} (v${m.version}${m.activeVersion && m.activeVersion !== m.version ? ", active v" + m.activeVersion : ""}, ${m.target ? m.target.replace("_", " ") : m.destName || m.destRoot}${m.lock ? " · 🔒 " + m.lock.by : ""})`, m.id)),
    )
    sel.value = state.id
  }

  // asks once: the first try with unsaved changes only warns, the second goes on
  function mayDiscard() {
    if (!dirty() || state.discard) return true
    state.discard = true
    status("Unsaved changes. Save first, or choose again to drop them.", "error-text")
    setTimeout(() => (state.discard = false), 8000)
    return false
  }

  // opens a mapping (its newest version, or `version`): read-only, unless this tab is already editing this mapping
  async function open(id, version) {
    if (state.id && state.id !== id) await release()
    const data = await api("/app/mappings/api/mappings?id=" + encodeURIComponent(id) + (version ? "&version=" + version : ""))
    if (state.id !== data.id) state.mode = "view"
    state.id = data.id
    state.version = data.version
    state.latest = data.latest
    state.activeVersion = data.activeVersion
    if (state.mode !== "edit") state.lock = data.lock
    $("#map-note").value = ""
    $("#map-confirm").hidden = true
    $("#map-name").value = data.name
    state.name = data.name
    state.rules = data.rules || []
    state.undo = []
    state.selected = { side: "", key: "", rule: "" }
    if (data.destXsd) {
      if (data.destXsd !== state.destXsd || data.destRoot !== state.destRoot || !structure) loadDestSchema(data.destXsd, data.destName, data.destRoot)
    } else if (data.target !== state.target || !structure) await loadDest(data.target)
    if (data.sourceMessage) {
      if (!(await loadSourceEdifact(data.sourceMessage))) status("The source message " + data.sourceMessage + " can't be loaded.", "error-text")
    } else if (!loadXsd(data.sourceXsd, data.sourceName, data.sourceRoot)) status("The saved schema can't be read.", "error-text")
    afterLoad()
    destTable.render()
    sourceTable.render()
    // what was opened is the saved state: switching versions is never "unsaved changes"
    state.saved = snapshot()
    await refreshVersions()
    $("#map-list").value = state.id
    showDirty()
    if (version && version !== state.latest) status(`v${version} opened${editing() ? `: Save makes it v${state.latest + 1}` : ""}.`, "")
  }

  function newMapping() {
    release()
    state.id = ""
    state.version = 0
    state.latest = 0
    state.activeVersion = 0
    state.lock = null
    state.mode = "edit"
    state.rules = []
    state.undo = []
    state.selected = { side: "", key: "", rule: "" }
    state.sourceXsd = ""
    state.sourceName = ""
    state.sourceRoot = ""
    state.sourceMessage = ""
    $("#map-name").value = ""
    $("#map-note").value = ""
    $("#xsd-name").textContent = "No schema yet"
    messages([], "")
    clearSource("Upload the XSD of your XML order, or the JSON Schema of your JSON order.")
    used = usedKeys()
    destTable.render()
    renderDetails()
    state.saved = snapshot()
    refreshVersions()
    showDirty()
  }

  // a new mapping from the sample files (order.xsd + order-mapping.json): not saved until Save
  async function loadSample() {
    const [xsd, m] = await Promise.all([
      fetch("/app/mappings/api/sample?name=order.xsd").then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status)))),
      api("/app/mappings/api/sample?name=order-mapping.json"),
    ])
    newMapping()
    if (m.target !== state.target || state.destXsd) await loadDest(m.target)
    loadXsd(xsd, m.sourceName, m.sourceRoot)
    $("#map-name").value = m.name
    state.rules = m.rules
    afterLoad()
    destTable.render()
    sourceTable.render()
    $("#map-list").value = ""
    showDirty()
    status("The sample is loaded: Simulate it with order.xml, or Save it to keep it.", "warn-text")
  }

  $("#map-list").onchange = async (e) => {
    const id = e.target.value
    if (!mayDiscard()) {
      e.target.value = state.id
      return
    }
    state.discard = false
    try {
      if (id === "__sample") await loadSample()
      else if (id) await open(id)
      else newMapping()
    } catch (err) {
      status("Can't open it: " + err.message, "error-text")
      e.target.value = state.id
    }
  }

  async function save() {
    if (!editing()) return status(readOnlyMessage(), "error-text")
    const name = $("#map-name").value.trim()
    if (!name) return status("Give the mapping a name first.", "error-text"), $("#map-name").focus()
    const note = $("#map-note").value.trim()
    if (!note) return status("Write a comment for this version first: what changed, and why.", "error-text"), $("#map-note").focus()
    if ((!state.sourceXsd && !state.sourceMessage) || !schema) return status("Choose the source first: upload a schema, or take one (or an EDIFACT message) from the catalog.", "error-text")
    $("#map-save").disabled = true
    try {
      const res = await api("/app/mappings/api/mappings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: state.id || undefined,
          token: state.token,
          name,
          sourceName: state.sourceMessage ? undefined : state.sourceName,
          sourceXsd: state.sourceMessage ? undefined : state.sourceXsd,
          sourceRoot: state.sourceMessage ? undefined : state.sourceRoot,
          sourceMessage: state.sourceMessage || undefined,
          target: state.destXsd ? "" : state.target,
          destName: state.destXsd ? state.destName : undefined,
          destXsd: state.destXsd || undefined,
          destRoot: state.destXsd ? state.destRoot : undefined,
          rules: state.rules,
          note,
        }),
      })
      Object.assign(state, { id: res.id, version: res.version, latest: res.version, activeVersion: res.activeVersion, lock: res.lock, mode: "edit" })
      // for a page around the editor (/app/mappings/): a mapping was saved (a new one has its id now)
      document.dispatchEvent(new CustomEvent("mapping:saved", { detail: { id: res.id, version: res.version, name } }))
      startHeartbeat() // the save took (or renewed) the lock
      state.saved = snapshot()
      $("#map-note").value = ""
      await refreshList()
      await refreshVersions()
      showDirty()
      status(`v${res.version} saved` + (res.version === res.activeVersion ? " · active" : ` · inactive: "Activate v${res.version}" makes it the one in use`), "ok-text")
    } catch (err) {
      if (err.status === 423) {
        clearInterval(heartbeat)
        state.mode = "view"
        state.lock = err.body && err.body.lock
        applyMode()
      }
      const extra = err.body && err.body.errors ? " " + err.body.errors.join(" ") : ""
      status(err.message + extra, "error-text")
    } finally {
      $("#map-save").disabled = false
    }
  }
  $("#map-save").onclick = save

  // for simulate.js: read the mapping, show a node
  window.Converter = {
    get rules() {
      return state.rules
    },
    get target() {
      return state.target
    },
    // what the destination is written as: "edifact" (edifact-write.js), "xml" or "json" (desttree.js)
    get destFormat() {
      return !state.destXsd ? "edifact" : structure && structure.kind === "json-schema" ? "json" : "xml"
    },
    get sourceRoot() {
      return state.sourceRoot
    },
    get schema() {
      return schema
    },
    get structure() {
      return structure
    },
    // the design-time findings: Map(rule id -> [{ code, message, fixes }])
    get findings() {
      return used.findings
    },
    showTarget(key) {
      if (!destTable.node(key)) return false
      destTable.reveal(key)
      select("dest", key, "")
      return true
    },
    showSource(key) {
      if (!sourceTable.node(key)) return false
      sourceTable.reveal(key)
      select("source", key, "")
      return true
    },
    redraw: () => scheduleLines(),
  }

  /* start */

  // a guest of the public demo gets no EDIFACT structure (pb_hooks/lib/guest.js): a mapping loads its own destination
  const guest = document.documentElement.hasAttribute("data-guest")
  if (!guest) loadDest($("#dest-version").value)
  state.saved = snapshot()
  // /app/mappings/?id=<mapping> (the links on /app) opens that mapping
  const startId = new URLSearchParams(location.search).get("id")
  Promise.resolve()
    .then(async () => {
      if (startId) {
        try {
          await open(startId)
        } catch (err) {
          status("Can't open that mapping: " + err.message, "error-text")
        }
      }
      await refreshList()
    })
    .catch((err) => status("Can't list the mappings: " + err.message, "error-text"))
})()
//# sourceURL=app/mappings/converter.js
