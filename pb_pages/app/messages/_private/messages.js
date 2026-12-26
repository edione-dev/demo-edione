// /app/messages/: the messages list (written into the page by index.ejs). Polls api/messages every 10 s while
// "Live" is on and the tab is visible. The filters and the page are kept in the URL's query (?status=failed&page=2…,
// so a link can open a filtered list); the selected message in its hash (#id), so a reload shows it again. The SAP
// Fiori Pagination under the list (../../_private/pager.js), 10 to 100 messages a page (chosen there).
(() => {
  const $ = (id) => document.getElementById(id)
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]))
  const POLL_MS = 10000
  let pageSize = fdPager.perPage("messages") // 10, 20, 50 or 100: chosen under the list, kept in this browser
  const STATUSES = [
    ["received", "received"],
    ["converted", "converted"],
    ["waiting_pickup", "waiting for pickup"],
    ["picked_up", "picked up"],
    ["delivered", "delivered"],
    ["failed", "failed"],
  ]
  const statusLabel = (s) => (STATUSES.find((x) => x[0] === s) || [s, s])[1]
  const FILTERS = { period: "f-period", direction: "f-direction", partner: "f-partner", type: "f-type", env: "f-env", q: "f-q" }

  // State: the filters (from the URL), the selected message, the ids already shown (to mark new rows)
  const url = new URLSearchParams(location.search)
  const filters = { status: url.get("status") || "" }
  for (const k of Object.keys(FILTERS)) filters[k] = url.get(k) || (k === "period" ? "7d" : "")
  let page = Math.max(1, parseInt(url.get("page"), 10) || 1)
  let selected = location.hash.slice(1) || ""
  let known = null
  let options = null
  let timer = null
  let loading = false
  let qTimer = null

  // PocketBase dates: "2026-11-25 12:11:34.207Z" (UTC). Shown in the browser's time zone.
  const toDate = (s) => new Date(String(s).replace(" ", "T"))
  const pad = (n) => String(n).padStart(2, "0")
  function fmtTime(s, withDate) {
    const d = toDate(s)
    if (isNaN(d)) return esc(s)
    const t = pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds())
    const sameDay = d.toDateString() === new Date().toDateString()
    return (withDate || !sameDay ? d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " : "") + t
  }
  function ago(s) {
    const sec = Math.round((Date.now() - toDate(s).getTime()) / 1000)
    if (isNaN(sec)) return ""
    if (sec < 60) return Math.max(sec, 0) + " s ago"
    if (sec < 3600) return Math.round(sec / 60) + " min ago"
    if (sec < 86400) return Math.round(sec / 3600) + " h ago"
    return ""
  }
  const fmtSize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : n >= 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B")
  const dirCell = (d) => (d === "inbound" ? '<span class="dir in" title="Received: the partner sent it to us">↓ in</span>' : '<span class="dir out" title="Sent: we send it to the partner">↑ out</span>')
  const statusCell = (s) => `<span class="status st-${esc(s)} ${s === "failed" ? "failed" : ""}">${esc(statusLabel(s))}</span>`
  const fileButtons = (m) =>
    `<button type="button" class="fbtn" data-view="input" ${m.hasInput ? 'title="Show the input file"' : 'disabled title="No input file"'}>In</button>` +
    `<button type="button" class="fbtn" data-view="output" ${m.hasOutput ? 'title="Show the converted output"' : 'disabled title="Not converted yet"'}>Out</button>` +
    `<button type="button" class="fbtn both" data-view="both" ${m.hasInput && m.hasOutput ? 'title="Input and output side by side"' : "disabled"} aria-label="Side by side">⇆</button>`
  const testTag = (t) => (t ? '<span class="tag" title="A test message (its flow is a test)">test</span>' : "")

  // Filters → URL and controls
  function writeUrl() {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(filters)) if (v && !(k === "period" && v === "7d")) p.set(k, v)
    if (page > 1) p.set("page", String(page))
    const qs = p.toString()
    history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + (selected ? "#" + selected : ""))
  }
  function syncControls() {
    for (const [k, id] of Object.entries(FILTERS)) {
      const el = $(id)
      if (el.value !== filters[k]) el.value = filters[k]
      el.classList.toggle("set", !!filters[k] && !(k === "period" && filters[k] === "7d"))
    }
  }
  function fillOptions(opt) {
    const keep = (id, html) => { const el = $(id); const first = el.options[0].outerHTML; el.innerHTML = first + html }
    keep("f-partner", opt.partners.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join(""))
    const types = opt.types.slice()
    if (filters.type && !types.includes(filters.type)) types.push(filters.type)
    keep("f-type", types.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join(""))
    syncControls()
  }

  // The status tabs: SAP Icon Tab Bar (filter variant). A tab is an <a role="tab"> (SAP's markup), so it gets
  // tabindex and Enter/Space below; no href, so a click never changes the URL's #id.
  const TAB_STATE = { received: "informative", waiting_pickup: "critical", picked_up: "positive", delivered: "positive", failed: "negative" }
  const TAB_ICON = { received: "inbox", converted: "synchronize", waiting_pickup: "pending", picked_up: "download", delivered: "accept", failed: "error" }
  function renderChips(counts) {
    const current = filters.status || "all"
    const all = `<li role="presentation" class="fd-icon-tab-bar__item">
        <a role="tab" class="fd-icon-tab-bar__tab" tabindex="0" data-status="all" aria-selected="${current === "all"}">
          <div class="fd-icon-tab-bar__container fd-icon-tab-bar__container--filter">
            <span class="fd-icon-tab-bar__filter-counter">${counts.all}</span>
            <span class="fd-icon-tab-bar__filter-label">Messages</span>
          </div>
        </a>
      </li>`
    const tab = ([key, label]) => `<li role="presentation" class="fd-icon-tab-bar__item ${TAB_STATE[key] ? "fd-icon-tab-bar__item--" + TAB_STATE[key] : ""}">
        <a role="tab" class="fd-icon-tab-bar__tab" tabindex="0" data-status="${key}" aria-selected="${current === key}" title="${esc(label)}: ${counts[key] || 0}">
          <div class="fd-icon-tab-bar__container">
            <span class="fd-icon-tab-bar__icon"><i class="sap-icon--${TAB_ICON[key]}" role="presentation"></i></span>
            <span class="fd-icon-tab-bar__counter">${counts[key] || 0}</span>
          </div>
          <div class="fd-icon-tab-bar__label">${esc(label)}</div>
        </a>
      </li>`
    // drawn again after each load (also every 10 s while Live): keep the keyboard focus on the same tab
    const focused = document.activeElement && $("chips").contains(document.activeElement) ? document.activeElement.dataset.status : ""
    $("chips").innerHTML = all + STATUSES.map(tab).join("")
    if (focused) $("chips").querySelector(`[data-status="${focused}"]`)?.focus()
  }

  function renderRows(data) {
    const ids = new Set(data.items.map((m) => m.id))
    if (!data.items.length) {
      const any = Object.entries(filters).some(([k, v]) => v && !(k === "period" && v === "7d"))
      $("rows").innerHTML = `<tr class="empty"><td colspan="10" class="muted">${
        any ? "No messages with these filters. <button type=\"button\" id=\"empty-reset\">Clear filters</button>"
            : "No messages in this period. Messages appear here when a sender posts one, or AS2 receives one."
      }</td></tr>`
      const b = $("empty-reset")
      if (b) b.onclick = resetFilters
    } else {
      $("rows").innerHTML = data.items.map((m) => {
        const isNew = known && !known.has(m.id)
        return `<tr data-id="${esc(m.id)}" tabindex="0" class="${m.id === selected ? "selected" : ""} ${isNew ? "new" : ""}">
          <td class="time" title="${esc(fmtTime(m.created, true))}">${fmtTime(m.created)}<span class="ago">${ago(m.created)}</span></td>
          <td>${dirCell(m.direction)}</td>
          <td>${statusCell(m.status)}${m.tries > 1 ? ` <span class="muted" title="Delivery tries">×${m.tries}</span>` : ""}</td>
          <td class="ell" title="${esc(m.partner)}">${esc(m.partner) || '<span class="muted">–</span>'}</td>
          <td><span class="mtype">${esc(m.type) || "–"}</span>${testTag(m.test)}</td>
          <td class="ell" title="${esc(m.externalId)}"><code>${esc(m.externalId)}</code></td>
          <td class="ell" title="${esc(m.filename)}">${esc(m.filename)}</td>
          <td class="r">${m.size ? fmtSize(m.size) : ""}</td>
          <td class="files">${fileButtons(m)}</td>
          <td class="ell muted" title="${esc(m.via)}">${esc(m.via)}</td>
        </tr>`
      }).join("")
    }
    known = ids
    // the page asked for may be past the end (the list got shorter): the API sends the last one
    if (data.page !== page) { page = data.page; writeUrl() }
    fdPager.render($("pager"), data, { list: "messages", onPage: goPage, perPage: pageSize, onPerPage: (n) => { pageSize = n; goPage(1) } })
  }

  let again = false // a filter or the page changed during a load: load once more at the end
  async function load() {
    if (loading) { again = true; return }
    loading = true
    try {
      const p = new URLSearchParams()
      for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v)
      p.set("page", String(page))
      p.set("limit", String(pageSize))
      const res = await fetch("/app/messages/api/messages?" + p.toString(), { headers: { Accept: "application/json" } })
      if (res.status === 401) { location.href = "/app/login"; return }
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || res.statusText)
      const data = await res.json()
      if (!options) { options = data.options; fillOptions(options) } else options = data.options
      renderChips(data.counts)
      renderRows(data)
      $("updated").textContent = "updated " + fmtTime(data.now)
    } catch (err) {
      $("updated").textContent = "couldn't update: " + err.message
    } finally {
      loading = false
      if (again) { again = false; load() }
    }
  }

  function goPage(n) {
    page = n
    known = null // another page: nothing counts as "new"
    writeUrl()
    $("col-list").scrollTop = 0
    load()
  }
  function changed() {
    known = null // a new filter: nothing counts as "new"
    page = 1
    writeUrl()
    syncControls()
    load()
  }
  function resetFilters() {
    for (const k of Object.keys(filters)) filters[k] = k === "period" ? "7d" : ""
    if (options) fillOptions(options)
    changed()
  }

  // ---- The detail panel ----
  const ediText = (text) => {
    // EDIFACT: one segment per line, the tag in colour. Else the text as it is.
    if (!/^\s*(UNA|UNB|UNH)/.test(text)) return esc(text)
    const una = text.match(/^\s*UNA(.)(.)(.)(.)(.)(.)/)
    const term = una ? una[6] : "'"
    const release = una ? una[4] : "?"
    const segs = []
    let cur = ""
    for (let i = 0; i < text.length; i++) {
      const c = text[i]
      if (c === release && i + 1 < text.length) { cur += c + text[++i]; continue }
      if (c === term) { segs.push(cur + c); cur = ""; continue }
      if ((c === "\n" || c === "\r") && !cur.trim()) continue
      cur += c
    }
    if (cur.trim()) segs.push(cur)
    return segs.map((s) => { s = s.replace(/^\s+/, ""); return `<span class="seg">${esc(s.slice(0, 3))}</span>${esc(s.slice(3))}` }).join("\n")
  }
  function fileBlock(m, part, label) {
    const f = m[part]
    if (!f) return `<h3>${label}</h3><p class="muted">${part === "output" ? "Not converted yet." : "No file."}</p>`
    const dl = `/app/messages/file/${encodeURIComponent(m.id)}/${part}`
    const head = `<div class="file-head"><h3>${label}</h3><span class="muted">${f.bytes != null ? fmtSize(f.bytes) : ""}</span><a class="button" href="${dl}">Download</a></div>`
    if (f.error) return head + `<p class="warn">Couldn't read the file: ${esc(f.error)}</p>`
    if (f.binary) return head + '<p class="muted">A binary file: download it to look at it.</p>'
    return head + `<pre class="payload">${ediText(f.text)}</pre>` + (f.truncated ? '<p class="muted">The first 64 KB. Download the file for all of it.</p>' : "")
  }
  // ---- The message's header: SAP Dynamic Page title area (title, subtitle, layout actions) + facets ----
  const STATUS_STATE = { received: "informative", converted: "informative", waiting_pickup: "critical", picked_up: "positive", delivered: "positive", failed: "negative" }
  const STATUS_ICON = { received: "inbox", converted: "synchronize", waiting_pickup: "pending", picked_up: "accept", delivered: "accept", failed: "error" }
  // fd-object-status: state = positive | negative | critical | informative | neutral
  const objectStatus = (state, text, icon) =>
    `<span class="fd-object-status fd-object-status--${state} fd-object-status--large fd-facet__object-status">` +
    (icon ? `<i class="fd-object-status__icon sap-icon--${icon}" role="presentation"></i>` : "") +
    `<span class="fd-object-status__text fd-facet__object-status-text">${esc(text)}</span></span>`
  const objectHeader = ({ title, subtitle, facets }) => `
      <header class="fd-dynamic-page__header obj-header">
        <div class="fd-dynamic-page__title-area">
          <div class="fd-dynamic-page__main-container">
            <div class="fd-dynamic-page__breadcrumb-title-container">
              <div class="fd-dynamic-page__title-container">
                ${headButtons.back}
                <h2 class="fd-title fd-dynamic-page__title">${title}</h2>
                <div class="fd-dynamic-page__toolbar-container">
                  <div role="toolbar" aria-label="Layout" class="fd-dynamic-page__toolbar fd-dynamic-page__toolbar--actions fd-toolbar fd-toolbar--clear fd-toolbar--transparent">
                    ${headButtons.actions()}
                  </div>
                </div>
              </div>
            </div>
          </div>
          ${subtitle ? `<div class="fd-dynamic-page__subtitle">${subtitle}</div>` : ""}
        </div>
        <div class="fd-dynamic-page__collapsible-header-container">
          <div class="fd-dynamic-page__collapsible-header" role="region" aria-label="Key facts">
            <div class="fd-facet-group">
              ${facets.filter(Boolean).map(([label, value]) => `
                <div class="fd-facet fd-facet--key-value" role="group">
                  <div class="fd-title fd-title--h6 obj-facet-label">${esc(label)}</div>
                  ${value}
                </div>`).join("")}
            </div>
          </div>
        </div>
      </header>`
  // SAP Message Strip, error variant (no close button: the error must stay visible)
  const errorStrip = (text) => `
      <div class="fd-message-strip fd-message-strip--error obj-error" role="note">
        <span class="fd-message-strip__sr-only">Error</span>
        <div class="fd-message-strip__icon-container" aria-hidden="true">
          <span class="sap-icon sap-icon--message-error" role="presentation" aria-hidden="true"></span>
        </div>
        <p class="fd-message-strip__text">${esc(text)}</p>
      </div>`
  function renderDetail(m) {
    const admin = (c, id) => `/_/#/collections?collection=${c}&recordId=${encodeURIComponent(id)}`
    const t = m.company ? esc(m.company.name) : "us"
    const p = m.partner ? esc(m.partner.name) : "–"
    const [from, to] = m.direction === "inbound" ? [p, t] : [t, p]
    const flow = m.flow ? `<a href="/app/flows/?flow=${encodeURIComponent(m.flow)}"><code>${esc(m.flow)}</code></a>` : ""
    const headers = Object.entries(m.headers || {})
    return `
      ${objectHeader({
        title: esc(m.type) || "Message",
        subtitle: [m.externalId ? `Reference ${esc(m.externalId)}` : "", esc(m.filename)].filter(Boolean).join(" · "),
        facets: [
          ["Status", objectStatus(STATUS_STATE[m.status] || "neutral", statusLabel(m.status), STATUS_ICON[m.status])],
          ["Direction", m.direction === "inbound" ? objectStatus("informative", "Received (in)", "arrow-bottom") : objectStatus("neutral", "Sent (out)", "arrow-top")],
          ["From", `<span class="fd-text">${from}</span>`],
          ["To", `<span class="fd-text">${to}</span>`],
          flow ? ["Flow", `<span class="fd-text">${flow}</span>`] : null,
          m.sender ? ["Role", `<span class="fd-text">${esc(m.sender.name)}</span>`] : null,
          ["Environment", m.test ? objectStatus("critical", "Test", "lab") : objectStatus("positive", "Production", "factory")],
        ],
      })}
      ${m.error ? errorStrip(m.error) : ""}
      <dl>
        <dt>Created</dt><dd>${fmtTime(m.created, true)} <span class="muted">${ago(m.created)}</span></dd>
        <dt>Last change</dt><dd>${fmtTime(m.updated, true)}</dd>
        <dt>Reference</dt><dd><code>${esc(m.externalId) || "–"}</code></dd>
        <dt>File</dt><dd>${esc(m.filename) || "–"} ${m.size ? `<span class="muted">${fmtSize(m.size)}</span>` : ""}</dd>
        ${m.contentType ? `<dt>Content type</dt><dd><code>${esc(m.contentType)}</code></dd>` : ""}
        ${m.tries ? `<dt>Tries</dt><dd>${m.tries}${m.nextTry ? ` · next ${fmtTime(m.nextTry, true)}` : ""}</dd>` : ""}
        <dt>ID</dt><dd><code>${esc(m.id)}</code> · <a href="${admin("messages", m.id)}">admin UI</a></dd>
      </dl>
      ${m.input && m.output ? `<p><button type="button" id="d-both">⇆ Input and output side by side</button></p>` : ""}
      ${fileBlock(m, "input", "Input")}
      ${fileBlock(m, "output", "Output")}
      ${headers.length ? `<h3>Headers</h3><table>${headers.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(Array.isArray(v) ? v.join(", ") : v)}</td></tr>`).join("")}</table>` : ""}`
  }
  // ---- The layout (SAP Flexible Column Layout): one | begin (list wide) | mid (message wide) | full ----
  // The two-column choice is remembered in this browser; full screen is not.
  const LAYOUT_KEY = "ams.fcl.messages"
  const twoCols = () => (localStorage.getItem(LAYOUT_KEY) === "mid" ? "mid" : "begin")
  function setLayout(layout) {
    $("fcl").dataset.layout = layout
    const t = $("fcl-toggle")
    const wide = layout === "mid"
    t.querySelector("i").className = wide ? "sap-icon--slim-arrow-right" : "sap-icon--slim-arrow-left"
    t.title = wide ? "Make the list wider" : "Make the message wider"
    t.setAttribute("aria-label", t.title)
    const full = $("d-full")
    if (full) {
      full.querySelector("i").className = layout === "full" ? "sap-icon--exit-full-screen" : "sap-icon--full-screen"
      full.title = layout === "full" ? "Exit full screen" : "Full screen"
      full.setAttribute("aria-label", full.title)
    }
  }
  $("fcl-toggle").addEventListener("click", () => {
    const next = $("fcl").dataset.layout === "mid" ? "begin" : "mid"
    localStorage.setItem(LAYOUT_KEY, next)
    setLayout(next)
  })
  const iconBtn = (id, icon, label, cls = "") =>
    `<button type="button" class="fd-button fd-button--transparent ${cls}" id="${id}" title="${label}" aria-label="${label}"><i class="sap-icon--${icon}" role="presentation"></i></button>`
  const headButtons = {
    back: iconBtn("d-back", "nav-back", "Back to the list", "only-narrow"),
    actions: () => `${iconBtn("d-full", $("fcl").dataset.layout === "full" ? "exit-full-screen" : "full-screen", $("fcl").dataset.layout === "full" ? "Exit full screen" : "Full screen", "only-wide")}${iconBtn("d-close", "decline", "Close")}`,
  }
  function wireHead() {
    $("d-close").onclick = () => openDetail("")
    $("d-back").onclick = () => openDetail("")
    $("d-full").onclick = () => setLayout($("fcl").dataset.layout === "full" ? twoCols() : "full")
  }

  async function openDetail(id) {
    const was = selected
    selected = id
    writeUrl()
    for (const tr of $("rows").querySelectorAll("tr[data-id]")) tr.classList.toggle("selected", tr.dataset.id === id)
    const box = $("detail")
    if (!id) {
      setLayout("one")
      // back to the row that was open (keyboard users keep their place). After a frame: coming from full screen,
      // the list is still hidden (visibility) until SAP's column animation starts.
      const tr = was && $("rows").querySelector(`tr[data-id="${CSS.escape(was)}"]`)
      if (tr) requestAnimationFrame(() => requestAnimationFrame(() => tr.focus()))
      return
    }
    if ($("fcl").dataset.layout === "one") setLayout(twoCols())
    box.innerHTML = '<p class="muted">Loading…</p>'
    $("col-detail").scrollTop = 0
    try {
      const res = await fetch("/app/messages/api/message?id=" + encodeURIComponent(id), { headers: { Accept: "application/json" } })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message || res.statusText)
      if (selected !== id) return
      box.innerHTML = renderDetail(data)
      wireHead()
      if ($("d-both")) $("d-both").onclick = () => openViewer(id, "both")
    } catch (err) {
      box.innerHTML = objectHeader({ title: "Message", subtitle: "", facets: [] }) + errorStrip("Couldn't load the message: " + err.message)
      wireHead()
    }
  }
  // ---- The file viewer (a <dialog>): input, output, or both side by side ----
  let viewing = null // { id, data, view }
  function pane(m, part, label) {
    const f = m[part]
    const dl = `/app/messages/file/${encodeURIComponent(m.id)}/${part}`
    const head = `<div class="v-pane-head"><strong>${label}</strong>
      <span class="muted">${f ? esc(part === "input" ? m.filename || f.file : f.file) + (f.bytes != null ? " · " + fmtSize(f.bytes) : "") : ""}</span>
      ${f ? `<button type="button" class="v-copy" data-part="${part}">Copy</button><a class="button" href="${dl}">Download</a>` : ""}</div>`
    let body
    if (!f) body = `<p class="muted">${part === "output" ? "Not converted yet." : "No file."}</p>`
    else if (f.error) body = `<p class="warn">Couldn't read the file: ${esc(f.error)}</p>`
    else if (f.binary) body = '<p class="muted">A binary file: download it to look at it.</p>'
    else body = `<pre class="payload v-pre">${ediText(f.text)}</pre>` + (f.truncated ? '<p class="muted">The first 64 KB. Download the file for all of it.</p>' : "")
    return `<section class="v-pane">${head}${body}</section>`
  }
  function renderViewer() {
    const { data: m, view } = viewing
    for (const b of document.querySelectorAll("#viewer .seg button")) {
      b.setAttribute("aria-pressed", String(b.dataset.view === view))
      b.disabled = b.dataset.view === "both" ? !(m.input && m.output) : !m[b.dataset.view]
    }
    const body = $("v-body")
    body.classList.toggle("both", view === "both")
    body.innerHTML = view === "both" ? pane(m, "input", "Input") + pane(m, "output", "Output") : pane(m, view, view === "input" ? "Input" : "Output")
  }
  async function openViewer(id, view) {
    const dlg = $("viewer")
    $("v-title").textContent = "Loading…"
    $("v-meta").textContent = ""
    $("v-body").innerHTML = ""
    if (!dlg.open) dlg.showModal()
    try {
      const res = await fetch("/app/messages/api/message?id=" + encodeURIComponent(id), { headers: { Accept: "application/json" } })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message || res.statusText)
      viewing = { id, data, view }
      const from = data.direction === "inbound" ? data.partner : data.company
      const to = data.direction === "inbound" ? data.company : data.partner
      $("v-title").textContent = [data.type, data.externalId].filter(Boolean).join(" · ") || "Message"
      $("v-meta").textContent = [(from ? from.name : "?") + " → " + (to ? to.name : "?"), statusLabel(data.status), fmtTime(data.created, true)].join(" · ")
      renderViewer()
    } catch (err) {
      $("v-title").textContent = "Message"
      $("v-body").innerHTML = `<p class="warn">${esc(err.message)}</p>`
    }
  }
  $("viewer").querySelector(".seg").addEventListener("click", (e) => {
    const b = e.target.closest("button")
    if (!b || b.disabled || !viewing) return
    viewing.view = b.dataset.view
    renderViewer()
  })
  $("v-body").addEventListener("click", async (e) => {
    const b = e.target.closest(".v-copy")
    if (!b || !viewing) return
    const f = viewing.data[b.dataset.part]
    try { await navigator.clipboard.writeText(f.text); b.textContent = "Copied" } catch (_) { b.textContent = "Couldn't copy" }
    setTimeout(() => { b.textContent = "Copy" }, 1500)
  })
  $("v-close").addEventListener("click", () => $("viewer").close())
  $("viewer").addEventListener("click", (e) => { if (e.target === $("viewer")) $("viewer").close() }) // a click on the backdrop

  // ---- Events ----
  const pickTab = (a) => {
    filters.status = a.dataset.status === "all" ? "" : a.dataset.status
    // selected at once; the counts follow when the list has loaded
    for (const t of $("chips").querySelectorAll("[data-status]")) t.setAttribute("aria-selected", String(t === a))
    changed()
  }
  $("chips").addEventListener("click", (e) => {
    const a = e.target.closest("[data-status]")
    if (a) pickTab(a)
  })
  $("chips").addEventListener("keydown", (e) => {
    const a = e.target.closest("[data-status]")
    if (!a) return
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickTab(a) }
    const tabs = [...$("chips").querySelectorAll("[data-status]")]
    const i = tabs.indexOf(a)
    if (e.key === "ArrowRight" && tabs[i + 1]) { e.preventDefault(); tabs[i + 1].focus() }
    if (e.key === "ArrowLeft" && tabs[i - 1]) { e.preventDefault(); tabs[i - 1].focus() }
  })
  for (const [k, id] of Object.entries(FILTERS)) {
    if (k === "q") continue
    $(id).addEventListener("change", (e) => {
      filters[k] = e.target.value
      changed()
    })
  }
  $("f-q").addEventListener("input", (e) => {
    clearTimeout(qTimer)
    qTimer = setTimeout(() => { filters.q = e.target.value.trim(); changed() }, 300)
  })
  $("reset").addEventListener("click", resetFilters)
  $("rows").addEventListener("click", (e) => {
    const fb = e.target.closest(".fbtn")
    if (fb) { e.stopPropagation(); openViewer(fb.closest("tr").dataset.id, fb.dataset.view); return }
    const tr = e.target.closest("tr[data-id]")
    if (tr) openDetail(tr.dataset.id === selected ? "" : tr.dataset.id)
  })
  $("rows").addEventListener("keydown", (e) => {
    if (e.target.closest(".fbtn")) return
    const tr = e.target.closest("tr[data-id]")
    if (!tr) return
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDetail(tr.dataset.id) }
    if (e.key === "ArrowDown" && tr.nextElementSibling) { e.preventDefault(); tr.nextElementSibling.focus() }
    if (e.key === "ArrowUp" && tr.previousElementSibling) { e.preventDefault(); tr.previousElementSibling.focus() }
  })
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && selected && !$("viewer").open && !document.documentElement.classList.contains("nav-open")) openDetail("") })

  function schedule() {
    clearTimeout(timer)
    if ($("live").checked && !document.hidden) timer = setTimeout(async () => { await load(); schedule() }, POLL_MS)
  }
  $("live").addEventListener("change", () => { if ($("live").checked) load(); schedule() })
  document.addEventListener("visibilitychange", () => { if (!document.hidden && $("live").checked) load(); schedule() })

  syncControls()
  load().then(schedule)
  if (selected) openDetail(selected)
})()
//# sourceURL=app/messages/messages.js
