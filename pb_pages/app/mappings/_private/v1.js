// /app/mappings/ (the Mappings page, once "v1"): the small things that need the browser. The page comes from
// the server (index.ejs + index.ts) and the editor from its own scripts (../_private/converter.js and others); this
// adds the FCL layout buttons, the search, the tabs, the description form, "Show names", and the illustrated
// messages on the editor's empty trees.
;(() => {
  const $ = (id) => document.getElementById(id)
  const fcl = $("fcl")
  const C = () => window.Converter

  // ---- The layout (SAP Flexible Column Layout): begin (list wide) | mid (mapping wide, the default) | full ----
  const twoCols = () => (localStorage.getItem(fcl.dataset.key) === "begin" ? "begin" : "mid")
  const redraw = () => { window.dispatchEvent(new Event("resize")); if (C()) C().redraw() }
  function setLayout(layout) {
    fcl.dataset.layout = layout
    const t = $("fcl-toggle")
    const wide = layout === "mid"
    t.querySelector("i").className = wide ? "sap-icon--slim-arrow-right" : "sap-icon--slim-arrow-left"
    t.title = wide ? "Make the list wider" : "Make the mapping wider"
    t.setAttribute("aria-label", t.title)
    const full = $("v1-full")
    if (full) {
      full.querySelector("i").className = layout === "full" ? "sap-icon--exit-full-screen" : "sap-icon--full-screen"
      full.title = layout === "full" ? "Exit full screen" : "Full screen"
      full.setAttribute("aria-label", full.title)
    }
    // the editor's lines follow the trees' new places (after SAP's width animation)
    setTimeout(redraw, 50)
    setTimeout(redraw, 350)
  }
  if (fcl.dataset.layout !== "one") setLayout(fcl.dataset.layout)
  $("fcl-toggle").addEventListener("click", () => {
    const next = fcl.dataset.layout === "mid" ? "begin" : "mid"
    localStorage.setItem(fcl.dataset.key, next)
    setLayout(next)
  })
  if ($("v1-full")) $("v1-full").addEventListener("click", () => setLayout(fcl.dataset.layout === "full" ? twoCols() : "full"))

  // ---- Search: filters the list in the browser (kept for this tab: clicking a mapping loads the page) ----
  const list = $("v1-list")
  const KEEP = "ams.mappings.v1.filter"
  function filter() {
    if (!list) return
    const q = $("v1-search").value.trim().toLowerCase()
    let shown = 0
    for (const li of list.children) {
      const ok = !q || li.dataset.search.includes(q)
      li.hidden = !ok
      if (ok) shown++
    }
    $("v1-nomatch").hidden = shown > 0
  }
  $("v1-search").value = sessionStorage.getItem(KEEP) || ""
  filter()
  $("v1-search").addEventListener("input", () => { filter(); sessionStorage.setItem(KEEP, $("v1-search").value) })
  const sel = list && list.querySelector(".is-selected")
  if (sel) sel.scrollIntoView({ block: "nearest" })

  // ---- The tabs (Description | Where used | Mapping): switch here, keep the choice in the URL (&tab=…) ----
  const tabs = [...document.querySelectorAll("[data-v1tab]")]
  const showTab = (name) => {
    for (const t of tabs) {
      const on = t.dataset.v1tab === name
      t.setAttribute("aria-selected", String(on))
      $("v1-panel-" + t.dataset.v1tab).hidden = !on
    }
    $("col-mapping").classList.toggle("v1-editing", name === "mapping")
    const url = new URL(location.href)
    if (name === "description") url.searchParams.delete("tab")
    else url.searchParams.set("tab", name)
    history.replaceState(null, "", url)
    if (name === "mapping") { redraw(); illustrate() }
  }
  for (const t of tabs) {
    t.addEventListener("click", (e) => { e.preventDefault(); showTab(t.dataset.v1tab) })
    t.addEventListener("keydown", (e) => {
      const i = tabs.indexOf(t)
      const next = e.key === "ArrowRight" ? tabs[i + 1] : e.key === "ArrowLeft" ? tabs[i - 1] : null
      if (next) { e.preventDefault(); next.focus(); showTab(next.dataset.v1tab) }
    })
  }

  // ---- The description: Edit → a text area, Save (../api/mappings, action "describe"), then the page loads again ----
  const form = $("v1-desc-form")
  if (form) {
    const view = $("v1-desc-view")
    const input = $("v1-desc-input")
    const original = input.value
    const editing = (yes) => { view.hidden = yes; form.hidden = !yes; if (yes) input.focus() }
    $("v1-desc-edit").addEventListener("click", () => editing(true))
    $("v1-desc-cancel").addEventListener("click", () => { input.value = original; $("v1-desc-status").textContent = ""; editing(false) })
    input.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); $("v1-desc-cancel").click() } })
    form.addEventListener("submit", async (e) => {
      e.preventDefault()
      $("v1-desc-status").textContent = "Saving…"
      try {
        const res = await fetch("/app/mappings/api/mappings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "describe", id: $("v1-desc").dataset.id, description: input.value }),
        })
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body.message || res.status + " " + res.statusText)
        location.reload()
      } catch (err) {
        $("v1-desc-status").textContent = "Couldn't save: " + err.message
      }
    })
  }

  // ---- Who made it: the emails show only after "Show names" (screen sharing), hidden again on reload ----
  const whoBtn = $("v1-who-show")
  if (whoBtn) whoBtn.addEventListener("click", () => {
    const show = whoBtn.getAttribute("aria-expanded") !== "true"
    for (const e of document.querySelectorAll(".v1-who")) e.hidden = !show
    for (const e of document.querySelectorAll(".v1-who-mask")) e.hidden = show
    whoBtn.setAttribute("aria-expanded", String(show))
    whoBtn.querySelector("i").className = show ? "sap-icon--hide" : "sap-icon--show"
    whoBtn.querySelector(".fd-button__text").textContent = show ? "Hide names" : "Show names"
  })

  // ---- The editor's empty trees: SAP Illustrated Messages ----
  // Source: while there is no schema (a new mapping), "Upload schema…" (the editor's own button: it checks the edit mode).
  // Destination: a new mapping first chooses its message from the catalog (the editor's "Catalog…" dialog).
  const editor = $("v1-panel-mapping")
  const isNew = editor && editor.dataset.new === "true"
  let targetChosen = !isNew
  function illustrate() {
    if (!editor || !C()) return
    const src = $("v1-illus-source")
    const dst = $("v1-illus-dest")
    if (src) src.hidden = !!C().schema
    if (dst) dst.hidden = targetChosen
  }
  if (editor) {
    if ($("v1-upload")) $("v1-upload").addEventListener("click", () => $("xsd-upload").click())
    if ($("v1-catalog")) $("v1-catalog").addEventListener("click", () => $("xsd-catalog").click())
    if ($("v1-dest-catalog")) $("v1-dest-catalog").addEventListener("click", () => $("dest-catalog").click())
    if ($("v1-dest-upload")) $("v1-dest-upload").addEventListener("click", () => $("dest-upload").click())
    document.addEventListener("catalog:chosen", (e) => {
      if (e.detail.side === "dest") targetChosen = true
      illustrate()
    })
    // the source tree changes when a schema is read (or cleared): check again
    new MutationObserver(illustrate).observe($("source-tree"), { childList: true })
    illustrate()
    // a new mapping got its id with its first Save: the URL opens it from now on (column 1 shows it after a reload)
    document.addEventListener("mapping:saved", (e) => {
      if (!isNew) return
      history.replaceState(null, "", "/app/mappings/?id=" + encodeURIComponent(e.detail.id) + "&tab=mapping")
    })
  }

  // ---- Esc closes the mapping (not while typing, not in the editor: there Esc and Delete belong to it) ----
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !$("v1-close")) return
    if (e.target.closest("input, select, textarea, dialog") || document.documentElement.classList.contains("nav-open")) return
    if (editor && !editor.hidden) return
    location.href = $("v1-close").href
  })
})()
//# sourceURL=app/mappings/v1.js
