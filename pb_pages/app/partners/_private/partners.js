// /app (the Partners page): the small things that need the browser. The page itself comes from the server
// (index.ejs + index.ts); this adds the search, the FCL layout buttons, the partner form (save through ./api/partner),
// the Deactivate message box. The partner's flows are code (FLOWS.md): a row of the Flows tab opens one in column 3.
;(() => {
  const $ = (id) => document.getElementById(id)
  const fcl = $("fcl")

  // ---- The layout (SAP Flexible Column Layout): begin (list wide) | mid (partner wide) | full ----
  // The two-column choice is remembered in this browser (localStorage, fcl.dataset.key); full screen is not.
  const twoCols = () => (localStorage.getItem(fcl.dataset.key) === "mid" ? "mid" : "begin")
  function setLayout(layout) {
    fcl.dataset.layout = layout
    const t = $("fcl-toggle")
    const wide = layout === "mid"
    t.querySelector("i").className = wide ? "sap-icon--slim-arrow-right" : "sap-icon--slim-arrow-left"
    t.title = wide ? "Make the list wider" : "Make the partner wider"
    t.setAttribute("aria-label", t.title)
    const full = $("d-full")
    if (full) {
      full.querySelector("i").className = layout === "full" ? "sap-icon--exit-full-screen" : "sap-icon--full-screen"
      full.title = layout === "full" ? "Exit full screen" : "Full screen"
      full.setAttribute("aria-label", full.title)
    }
  }
  // With a flow open (column 3): end (flow wide) | mid3 (partner wide) | end-full; the first separator has no
  // button then (as in SAP), the second one switches end and mid3 (remembered: key + ".3").
  const three = !!$("col-flow")
  const threeCols = () => (localStorage.getItem(fcl.dataset.key + ".3") === "mid3" ? "mid3" : "end")
  function setLayout3(layout) {
    fcl.dataset.layout = layout
    const t = $("fcl-toggle3")
    const wide = layout === "mid3"
    t.querySelector("i").className = wide ? "sap-icon--slim-arrow-right" : "sap-icon--slim-arrow-left"
    t.title = wide ? "Make the flow wider" : "Make the partner wider"
    t.setAttribute("aria-label", t.title)
    const full = $("f-full")
    full.querySelector("i").className = layout === "end-full" ? "sap-icon--exit-full-screen" : "sap-icon--full-screen"
    full.title = layout === "end-full" ? "Exit full screen" : "Full screen"
    full.setAttribute("aria-label", full.title)
  }
  if (three) {
    $("fcl-toggle").style.display = "none"
    setLayout3(fcl.dataset.layout)
    $("fcl-toggle3").addEventListener("click", () => {
      const next = fcl.dataset.layout === "mid3" ? "end" : "mid3"
      localStorage.setItem(fcl.dataset.key + ".3", next)
      setLayout3(next)
    })
    $("f-full").addEventListener("click", () => setLayout3(fcl.dataset.layout === "end-full" ? threeCols() : "end-full"))
  } else if (fcl.dataset.layout !== "one") setLayout(fcl.dataset.layout)
  $("fcl-toggle").addEventListener("click", () => {
    const next = fcl.dataset.layout === "mid" ? "begin" : "mid"
    localStorage.setItem(fcl.dataset.key, next)
    setLayout(next)
  })
  if ($("d-full") && !three) $("d-full").addEventListener("click", () => setLayout(fcl.dataset.layout === "full" ? twoCols() : "full"))

  // ---- Search: filters the list in the browser ----
  const list = $("p-list")
  function filter() {
    if (!list) return
    const q = $("p-search").value.trim().toLowerCase()
    let shown = 0
    for (const li of list.children) {
      const ok = !q || li.dataset.search.includes(q)
      li.hidden = !ok
      if (ok) shown++
    }
    $("p-nomatch").hidden = shown > 0
  }
  // the search survives the page loads (clicking a partner loads the page): kept for this tab only
  const KEEP = "ams.partners.filter"
  const save = () => sessionStorage.setItem(KEEP, JSON.stringify({ q: $("p-search").value }))
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEEP) || "{}")
    if (kept.q) $("p-search").value = kept.q
  } catch (_) {}
  filter()
  $("p-search").addEventListener("input", () => { filter(); save() })
  // the open partner in view (a long list)
  const sel = list && list.querySelector(".is-selected")
  if (sel) sel.scrollIntoView({ block: "nearest" })

  // ---- The form: create or edit ----
  const form = $("p-form")
  if (form) {
    const codeInput = form.elements.code
    // a new partner: the code follows the name until it is typed by hand ("AZA Group" → "aza-group")
    let codeTouched = form.dataset.action === "update"
    codeInput.addEventListener("input", () => (codeTouched = true))
    form.elements.name.addEventListener("input", () => {
      if (codeTouched) return
      codeInput.value = form.elements.name.value
        .normalize("NFD").replace(/[̀-ͯ]/g, "")
        .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50)
    })
    form.elements.name.focus()

    // the picture: a preview, and the same checks as the server (type, 5 MB) before anything is sent
    const pick = $("f-picture")
    pick.addEventListener("change", () => {
      const f = pick.files[0]
      const err = $("e-picture")
      err.hidden = true
      if (!f) return
      const bad = !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(f.type) ? "Use a PNG, JPEG, WebP or GIF picture."
        : f.size > 5 * 1024 * 1024 ? "The picture is larger than 5 MB." : ""
      if (bad) { err.textContent = bad; err.hidden = false; pick.value = ""; return }
      const img = $("p-preview")
      img.src = URL.createObjectURL(f)
      img.hidden = false
      if ($("f-picture-remove")) $("f-picture-remove").checked = false
    })
    if ($("f-picture-remove")) $("f-picture-remove").addEventListener("change", (e) => { $("p-preview").style.opacity = e.target.checked ? ".3" : "" })

    const showErrors = (message, fields) => {
      for (const el of form.querySelectorAll(".fd-input")) {
        const text = (fields || {})[el.name] || ""
        el.classList.toggle("is-error", !!text)
        el.setAttribute("aria-invalid", String(!!text))
        const box = $("e-" + el.name)
        if (box) { box.textContent = text; box.hidden = !text }
      }
      const pe = $("e-picture")
      if (pe) { pe.textContent = (fields || {}).picture || ""; pe.hidden = !pe.textContent }
      $("p-error-text").textContent = message || ""
      $("p-error").hidden = !message
      const first = form.querySelector(".fd-input.is-error")
      if (first) first.focus()
      else if (message) $("p-error").scrollIntoView({ block: "nearest" })
    }

    form.addEventListener("submit", async (e) => {
      e.preventDefault()
      const fields = {}
      for (const el of form.querySelectorAll(".fd-input")) fields[el.name] = el.value
      const save = $("p-save")
      save.disabled = true
      try {
        const res = await fetch("/app/partners/api/partner", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ action: form.dataset.action, id: form.dataset.id, fields }),
        })
        const data = await res.json().catch(() => ({}))
        if (res.status === 401) { location.href = "/app/login"; return }
        if (!res.ok) { showErrors(data.message || res.statusText, data.fields); return }
        // the picture goes on its own (a file): a new one, or remove the old one
        const file = $("f-picture").files[0]
        const remove = $("f-picture-remove") && $("f-picture-remove").checked
        if (file || remove) {
          const body = new FormData()
          if (file) body.append("picture", file)
          const pr = await fetch("/app/partners/picture/" + encodeURIComponent(data.id), { method: file ? "POST" : "DELETE", body: file ? body : undefined })
          const pd = await pr.json().catch(() => ({}))
          if (!pr.ok) {
            // the fields are saved: from now on it's an edit of that partner
            form.dataset.action = "update"
            form.dataset.id = data.id
            showErrors("Saved, but not the picture: " + (pd.message || pr.statusText), { picture: pd.message || "" })
            return
          }
        }
        location.href = "/app/partners/?partner=" + encodeURIComponent(data.id)
      } catch (err) {
        showErrors("Couldn't save: " + err.message)
      } finally {
        save.disabled = false
      }
    })
    // Esc = Cancel, but not inside a field (it would throw away what is being typed)
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !e.target.closest("input, select, textarea") && !box.classList.contains("fd-message-box--active")) $("p-cancel").click()
    })
  }

  // ---- The partner's tabs (Overview | Flows): switch here, keep the choice in the URL (&tab=flows) ----
  const tabs = [...document.querySelectorAll(".p-tabs [data-tab]")]
  const showTab = (name) => {
    for (const t of tabs) {
      const on = t.dataset.tab === name
      t.setAttribute("aria-selected", String(on))
      $("panel-" + t.dataset.tab).hidden = !on
    }
    const url = new URL(location.href)
    if (name === "flows") url.searchParams.set("tab", "flows")
    else url.searchParams.delete("tab")
    history.replaceState(null, "", url)
  }
  for (const t of tabs) {
    t.addEventListener("click", (e) => { e.preventDefault(); showTab(t.dataset.tab) })
    t.addEventListener("keydown", (e) => {
      const i = tabs.indexOf(t)
      const next = e.key === "ArrowRight" ? tabs[i + 1] : e.key === "ArrowLeft" ? tabs[i - 1] : null
      if (next) { e.preventDefault(); next.focus(); showTab(next.dataset.tab) }
    })
  }

  // ---- Created by / Last modified by: the email shows only after "Show" (screen sharing), hidden again on reload ----
  for (const b of document.querySelectorAll(".p-who-show")) {
    b.addEventListener("click", () => {
      const email = $(b.getAttribute("aria-controls"))
      email.hidden = !email.hidden
      b.setAttribute("aria-expanded", String(!email.hidden))
      b.querySelector("i").className = email.hidden ? "sap-icon--show" : "sap-icon--hide"
      b.querySelector(".fd-button__text").textContent = email.hidden ? "Show" : "Hide"
    })
  }

  // ---- The picture, large (a <dialog>: Esc closes it; so does a click on the dark background) ----
  const lightbox = $("p-lightbox")
  if (lightbox) {
    $("p-zoom").addEventListener("click", () => lightbox.showModal())
    $("p-lightbox-close").addEventListener("click", () => lightbox.close())
    lightbox.addEventListener("click", (e) => { if (e.target === lightbox) lightbox.close() })
  }

  // ---- Deactivate / Activate: deactivating asks first (SAP message box); activating doesn't ----
  const box = $("p-box")
  const act = $("p-activate")
  async function setActive(value) {
    act.disabled = true
    try {
      const res = await fetch("/app/partners/api/partner", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ action: "active", id: act.dataset.id, value }),
      })
      if (res.status === 401) { location.href = "/app/login"; return }
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || res.statusText)
      location.reload()
    } catch (err) {
      act.disabled = false
      alertText("Couldn't change the partner: " + err.message)
    }
  }
  // a short note in the header instead of a browser alert
  function alertText(text) {
    let note = $("p-note")
    if (!note) {
      note = document.createElement("p")
      note.id = "p-note"
      note.className = "p-note"
      note.setAttribute("role", "alert")
      act.closest(".obj-header").after(note)
    }
    note.textContent = text
  }
  let lastFocus = null
  const openBox = (yes) => {
    box.classList.toggle("fd-message-box--active", yes)
    if (yes) { lastFocus = document.activeElement; $("p-box-cancel").focus() }
    else if (lastFocus) lastFocus.focus()
  }
  if (act) {
    act.addEventListener("click", () => {
      if (act.dataset.active !== "true") return setActive(true)
      $("p-box-text").textContent =
        `${act.dataset.name} won't send or get messages any more: its flows stop until you activate it again. ` +
        "Nothing is deleted, and its old messages stay."
      openBox(true)
    })
    $("p-box-ok").addEventListener("click", () => { openBox(false); setActive(false) })
    $("p-box-cancel").addEventListener("click", () => openBox(false))
    box.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.stopPropagation(); openBox(false) }
      // keep the focus inside the box (it is modal)
      if (e.key === "Tab") {
        const b = [$("p-box-ok"), $("p-box-cancel")]
        const i = b.indexOf(document.activeElement)
        e.preventDefault()
        b[(i + (e.shiftKey ? b.length - 1 : 1)) % b.length].focus()
      }
    })
  }

  // Esc closes the open partner (back to the list); not while the box is open, and not in the partner form (that
  // one has its own Esc = Cancel)
  if (act) {
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || e.target.closest("input, select, textarea, dialog")) return
      if (box.classList.contains("fd-message-box--active") || document.documentElement.classList.contains("nav-open")) return
      // Esc closes the rightmost column: the flow (back to the partner's Flows tab), else the partner
      const closeFlow = three && $("col-flow").querySelector('a[aria-label="Close"]')
      location.href = closeFlow ? closeFlow.href : "/app/partners/"
    })
  }

  // ---- Flows tab: a click anywhere on a row opens that flow in column 3 ----
  for (const row of document.querySelectorAll(".p-flow-row[data-href]")) {
    row.addEventListener("click", (e) => { if (!e.target.closest("a, button")) location.href = row.dataset.href })
  }

  // ---- Column 3, for guests of the public demo: the command that sends a test ----
  const trial = $("fw-try")
  if (trial) {
    trial.textContent = trial.textContent.replace("ORIGIN", location.origin)
    $("fw-try-copy").addEventListener("click", async (e) => {
      const b = e.currentTarget
      try { await navigator.clipboard.writeText(trial.textContent); b.textContent = "Copied" } catch (_) { b.textContent = "Couldn't copy" }
      setTimeout(() => { b.textContent = "Copy" }, 1500)
    })
  }

  // ---- Column 3: the flow's tests, run after the column is shown (a mapping or validate() test takes seconds) ----
  const testsBox = $("fw-tests")
  if (testsBox) {
    const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]))
    const status = (state, text, icon) =>
      `<span class="fd-object-status fd-object-status--${state}"><i class="fd-object-status__icon sap-icon--${icon}" role="presentation"></i>` +
      `<span class="fd-object-status__text">${text}</span></span>`
    const started = Date.now()
    fetch("/app/partners/api/tests?flow=" + encodeURIComponent(testsBox.dataset.flow), { headers: { Accept: "application/json" } })
      .then((r) => r.json().then((b) => (r.ok ? b : Promise.reject(new Error(b.message || "HTTP " + r.status)))))
      .then((b) => {
        const s = ((Date.now() - started) / 1000).toFixed(1)
        testsBox.innerHTML = b.tests.map((t) =>
          `<div class="fw-test">${t.ok ? status("positive", esc(t.name), "sys-enter-2") : status("negative", esc(t.name), "error")}` +
          (t.ok ? "" : `<div class="fw-small">expected <code>${esc(t.want)}</code><br>got <code>${esc(t.got)}</code></div>`) + "</div>",
        ).join("") + `<p class="muted fw-small">${b.tests.filter((t) => t.ok).length} of ${b.tests.length} passed, ${s} s</p>`
      })
      .catch((err) => { testsBox.innerHTML = status("negative", esc("The tests didn't run: " + err.message), "error") })
  }
})()
//# sourceURL=app/partners/partners.js
