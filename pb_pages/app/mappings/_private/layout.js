// /converter: resizable panes, as in the hooks debugger. Two handles between the trees, one on each side of the link
// column: each one moves only its own tree, the other tree stays where it is, and the link column in the middle takes
// the rest (wider: more room to follow the lines). One handle above the bottom panel (its height, kept apart for Rule
// and Simulate). Drag to resize, double-click to reset. The sizes are kept in localStorage.
;(function () {
  "use strict"

  const panes = document.getElementById("panes")
  // the page can set its own sizes (data-layout-key, its own localStorage key) and data-split="thirds": by default
  // the source, the link column and the destination each take a third of the width (/app/mappings/)
  const KEY = panes.dataset.layoutKey || "conv.layout"
  const THIRDS = panes.dataset.split === "thirds"
  // left/right: the trees' widths in px; null = half of the width each, with a 64px link column (as before)
  const DEFAULT = { left: null, right: null, rule: 220, sim: null } // sim: null = 46% of the window, as before
  const MIN_PANE = 260 // px, each tree
  const MIN_LINKS = 64 // px, the link column
  const MIN_TREES = 160 // px, the trees' height
  const MIN_DETAILS = 90 // px, the bottom panel

  const source = document.getElementById("source")
  const dest = document.getElementById("dest")
  const vsplit = document.getElementById("split-trees") // on the source tree's right edge
  const dsplit = document.getElementById("split-dest") // on the ORDERS tree's left edge
  const hsplit = document.getElementById("split-details")
  const C = window.Converter

  let layout = { ...DEFAULT }
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "null")
    if (saved && typeof saved === "object") layout = { ...DEFAULT, ...saved }
    if (!(layout.left >= 1)) layout.left = null // older format: a share of the width
    if (!(layout.right >= 1)) layout.right = null
  } catch {}

  const simulating = () => document.body.classList.contains("simulating")
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(layout))
    } catch {}
  }

  // the trees' widths as shown: the saved ones, kept inside the window (the source tree gives way first)
  function widths() {
    const inner = panes.clientWidth - 24 // 12px padding on each side
    const half = THIRDS ? inner / 3 : (inner - MIN_LINKS) / 2
    let right = Math.max(MIN_PANE, Math.min(layout.right ?? half, inner - MIN_LINKS - MIN_PANE))
    let left = Math.max(MIN_PANE, Math.min(layout.left ?? half, inner - MIN_LINKS - right))
    return { left: Math.round(left), right: Math.round(right) }
  }

  function apply() {
    const { left, right } = widths()
    panes.style.gridTemplateColumns = `${left}px minmax(${MIN_LINKS}px, 1fr) ${right}px`
    vsplit.style.left = source.offsetLeft + source.offsetWidth + "px"
    dsplit.style.left = dest.offsetLeft - 9 + "px"

    // the bottom panel's height, for the tab that is open
    const max = Math.max(MIN_DETAILS, window.innerHeight - panes.getBoundingClientRect().top - MIN_TREES)
    for (const k of ["rule", "sim"]) if (layout[k] != null) layout[k] = Math.max(MIN_DETAILS, Math.min(max, layout[k]))
    document.body.style.setProperty("--details-h", layout.rule + "px")
    if (layout.sim != null) document.body.style.setProperty("--sim-h", layout.sim + "px")
    else document.body.style.removeProperty("--sim-h")
    C.redraw() // the lines follow the rows
  }

  function drag(el, onMove) {
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      el.setPointerCapture(e.pointerId)
      Object.assign(layout, widths()) // the tree you don't drag keeps the width it has now
      el.classList.add("dragging")
      document.body.classList.add("resizing", el === hsplit ? "resizing-y" : "resizing-x")
      const move = (ev) => {
        onMove(ev)
        apply()
      }
      const up = () => {
        el.removeEventListener("pointermove", move)
        el.classList.remove("dragging")
        document.body.classList.remove("resizing", "resizing-x", "resizing-y")
        save()
      }
      el.addEventListener("pointermove", move)
      el.addEventListener("pointerup", up, { once: true })
      el.addEventListener("pointercancel", up, { once: true })
    })
  }

  // the source tree's right edge follows the pointer, and so does the ORDERS tree's left edge (the handle is 9px wide,
  // just left of the tree); a tree can only grow into the link column, it never pushes the other one
  const room = (other) => panes.clientWidth - 24 - MIN_LINKS - other
  const clamp = (w, other) => Math.max(MIN_PANE, Math.min(room(other), w))
  drag(vsplit, (ev) => (layout.left = clamp(ev.clientX - panes.getBoundingClientRect().left - 12, layout.right)))
  drag(dsplit, (ev) => (layout.right = clamp(panes.getBoundingClientRect().right - 12 - ev.clientX - 4, layout.left)))
  drag(hsplit, (ev) => {
    const details = document.getElementById("details")
    const h = details.getBoundingClientRect().bottom - ev.clientY
    layout[simulating() ? "sim" : "rule"] = h
  })
  // double-click: back to the default widths (half each, or a third each)
  for (const el of [vsplit, dsplit])
    el.addEventListener("dblclick", () => {
      layout.left = layout.right = null
      apply()
      save()
    })
  hsplit.addEventListener("dblclick", () => {
    const k = simulating() ? "sim" : "rule"
    layout[k] = DEFAULT[k]
    apply()
    save()
  })

  window.addEventListener("resize", apply)
  // Rule / Simulate change the bottom panel's height
  new MutationObserver(apply).observe(document.body, { attributes: true, attributeFilter: ["class"] })
  apply()
})()
//# sourceURL=app/mappings/layout.js
