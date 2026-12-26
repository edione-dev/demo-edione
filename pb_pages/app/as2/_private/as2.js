// /app/as2/: the AS2 monitor (written into the page by index.ejs). Polls api/messages every 5 s while "Live" is
// on and the tab is visible. Laid out like the Messages page (SAP Fiori, fundamental-styles): the status tabs (Icon
// Tab Bar) over the list, and a click on a row opens the message in a second column (Flexible Column Layout) with
// an object header (Dynamic Page); the payload as text (EDIFACT: one segment per line). The selected message is
// kept in the URL (#id), so a reload shows it again. The SAP Fiori Pagination under the list
// (../../_private/pager.js), 10 to 100 messages a page (chosen there).
(() => {
  const $ = (id) => document.getElementById(id)
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]))
  const POLL_MS = 5000
  let pageSize = fdPager.perPage("as2") // 10, 20, 50 or 100: chosen under the list, kept in this browser

  let selected = location.hash.slice(1) || ""
  let known = null // ids seen in the last list, to mark new rows
  let timer = null
  let loading = false
  let status = "" // the status tab: "" (all), received, rejected
  let page = 1
  let again = false // a filter or the page changed during a load: load once more at the end

  $("as2-url").textContent = location.origin + "/api/as2"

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
    return Math.round(sec / 86400) + " d ago"
  }
  const fmtSize = (n) => (n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(2) + " MB")
  // "automatic-action/MDN-sent-automatically; processed/error: x" → "processed/error: x"
  const shortMdn = (m) => (m || "").replace(/^automatic-action\/MDN-sent-automatically;\s*/, "")

  function query() {
    const p = new URLSearchParams()
    if (status) p.set("status", status)
    if ($("f-direction").value) p.set("direction", $("f-direction").value)
    if ($("f-q").value.trim()) p.set("q", $("f-q").value.trim())
    p.set("limit", String(pageSize))
    p.set("page", String(page))
    return p.toString()
  }

  async function load() {
    if (loading) { again = true; return }
    loading = true
    try {
      const res = await fetch("/app/as2/api/messages?" + query(), { cache: "no-store" })
      if (res.status === 401) { location.href = "/app/login"; return }
      if (!res.ok) throw new Error("HTTP " + res.status)
      const data = await res.json()
      render(data)
      $("updated").textContent = "updated " + fmtTime(data.now)
    } catch (err) {
      $("updated").textContent = "update failed: " + err.message
    } finally {
      loading = false
      if (again) { again = false; load() }
    }
  }

  // fd-object-status: state = positive | negative | critical | informative | neutral
  const STATUS_STATE = { received: "positive", rejected: "negative" }
  const STATUS_ICON = { received: "accept", rejected: "error" }
  const objectStatus = (state, text, icon, large) =>
    `<span class="fd-object-status fd-object-status--${state}${large ? " fd-object-status--large fd-facet__object-status" : ""}">` +
    (icon ? `<i class="fd-object-status__icon sap-icon--${icon}" role="presentation"></i>` : "") +
    `<span class="fd-object-status__text${large ? " fd-facet__object-status-text" : ""}">${esc(text)}</span></span>`
  const statusCell = (s, large) => objectStatus(STATUS_STATE[s] || "neutral", s, STATUS_ICON[s], large)
  const dirCell = (d) => (d === "in" ? '<span class="dir in" title="Received: the partner sent it to us">← in</span>' : '<span class="dir out" title="Sent: we sent it to the partner">→ out</span>')

  // The status tabs: SAP Icon Tab Bar (filter variant), as on the Messages page. A tab is an <a role="tab">
  // (SAP's markup), with tabindex and Enter/Space below; no href, so a click never changes the URL's #id.
  const TABS = [["received", "received", "positive", "accept"], ["rejected", "rejected", "negative", "error"]]
  function renderTabs(c) {
    const current = status || "all"
    const all = `<li role="presentation" class="fd-icon-tab-bar__item">
        <a role="tab" class="fd-icon-tab-bar__tab" tabindex="0" data-status="all" aria-selected="${current === "all"}">
          <div class="fd-icon-tab-bar__container fd-icon-tab-bar__container--filter">
            <span class="fd-icon-tab-bar__filter-counter">${c.received + c.rejected}</span>
            <span class="fd-icon-tab-bar__filter-label">AS2 messages</span>
          </div>
        </a>
      </li>`
    const tab = ([key, label, state, icon]) => `<li role="presentation" class="fd-icon-tab-bar__item fd-icon-tab-bar__item--${state}">
        <a role="tab" class="fd-icon-tab-bar__tab" tabindex="0" data-status="${key}" aria-selected="${current === key}" title="${label}: ${c[key]}">
          <div class="fd-icon-tab-bar__container">
            <span class="fd-icon-tab-bar__icon"><i class="sap-icon--${icon}" role="presentation"></i></span>
            <span class="fd-icon-tab-bar__counter">${c[key]}</span>
          </div>
          <div class="fd-icon-tab-bar__label">${label}</div>
        </a>
      </li>`
    // drawn again after each load (every 5 s while Live): keep the keyboard focus on the same tab
    const focused = document.activeElement && $("chips").contains(document.activeElement) ? document.activeElement.dataset.status : ""
    $("chips").innerHTML = all + TABS.map(tab).join("")
    if (focused) $("chips").querySelector(`[data-status="${focused}"]`)?.focus()
  }

  function render(data) {
    const c = data.counts
    renderTabs(c)
    $("today").textContent = `Today: ${c.today.received} received · ${c.today.rejected} rejected` +
      (data.page === 1 && data.items.length ? ` · last message ${ago(data.items[0].created)}` : "") + ` · ${c.total} in all`

    const ids = new Set(data.items.map((m) => m.id))
    const rows = data.items.map((m) => {
      const isNew = known && !known.has(m.id)
      const cls = [m.id === selected ? "selected" : "", isNew ? "new" : ""].join(" ").trim()
      return `<tr data-id="${esc(m.id)}" tabindex="0" class="${cls}">
        <td class="time" title="${esc(m.created)} UTC">${fmtTime(m.created)}<span class="ago">${ago(m.created)}</span></td>
        <td>${dirCell(m.direction)}</td>
        <td>${statusCell(m.status)}</td>
        <td><code>${esc(m.as2From)}</code> → <code>${esc(m.as2To)}</code></td>
        <td>${m.partner ? esc(m.partner) : '<span class="muted">—</span>'}</td>
        <td class="file" title="${esc(m.filename || m.messageId)}">${m.hasPayload ? `<button type="button" class="src-btn" data-src="${esc(m.id)}" title="View source" aria-label="View source">⧉</button>${esc(m.filename)}` : '<span class="muted">no file</span>'}</td>
        <td class="r">${fmtSize(m.size)}</td>
        <td class="mdn" title="${esc(m.error || m.mdn)}">${m.mdnSigned ? '<span class="signed" title="signed MDN (S/MIME)">signed</span> ' : ""}${esc(shortMdn(m.mdn)) || '<span class="muted">none asked</span>'}</td>
      </tr>`
    })
    $("rows").innerHTML = rows.length ? rows.join("") : '<tr><td colspan="8" class="muted">No messages (with these filters).</td></tr>'
    known = ids
    page = data.page // the API sends the last page when the one asked for is past the end
    const goPage = (n) => {
      page = n
      known = null // another page: nothing counts as "new"
      $("col-list").scrollTop = 0
      load()
    }
    fdPager.render($("pager"), data, { list: "as2", onPage: goPage, perPage: pageSize, onPerPage: (n) => { pageSize = n; goPage(1) } })
  }

  // EDIFACT split into segments → { segs: ["UNA:+.? '", "UNB+…'", …], elem }, or null when the text isn't
  // EDIFACT. Respects UNA (its own separators) and the release character (?' is not the end of a segment).
  function edifactSegments(text) {
    let s = text.replace(/^﻿/, "")
    let term = "'", release = "?", elem = "+"
    if (s.startsWith("UNA") && s.length >= 9) { elem = s[4]; release = s[6]; term = s[8] }
    const start = s.indexOf("UN")
    if (start < 0 || !/^UN[ABH]/.test(s.slice(start, start + 3))) return null
    const segs = []
    let cur = ""
    for (let i = 0; i < s.length; i++) {
      const ch = s[i]
      if (ch === release && release !== " " && i + 1 < s.length) { cur += ch + s[++i]; continue }
      if (ch === term) { segs.push(cur + ch); cur = ""; continue }
      if ((ch === "\r" || ch === "\n") && !cur) continue
      cur += ch
    }
    if (cur.trim()) segs.push(cur)
    return { segs: segs.map((seg) => seg.replace(/^[\r\n]+/, "")), elem }
  }

  // EDIFACT as HTML: one segment per line, the tag in colour
  function edifactHtml(text) {
    const r = edifactSegments(text)
    if (!r) return null
    return r.segs.map((seg) => segHtml(seg, r.elem)).join("\n")
  }
  function segHtml(seg, elem) {
    if (seg.startsWith("UNA")) return '<span class="tag">UNA</span>' + esc(seg.slice(3))
    const cut = seg.indexOf(elem)
    return cut > 0 ? '<span class="tag">' + esc(seg.slice(0, cut)) + "</span>" + esc(seg.slice(cut)) : esc(seg)
  }

  // ---- The source popup: the whole file, fetched as bytes from /app/as2/payload/{id} ----
  const src = { id: "", bytes: null, text: "", charset: "", edi: null, mode: "segments" }

  // UTF-8 when the bytes are valid UTF-8, else Latin-1 (windows-1252 in browsers, the same for EDIFACT's UNOC)
  function decode(bytes) {
    try { return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), charset: "UTF-8" } } catch (_) {}
    return { text: new TextDecoder("windows-1252").decode(bytes), charset: "Latin-1" }
  }
  function isBinary(bytes) {
    const n = Math.min(bytes.length, 8192)
    for (let i = 0; i < n; i++) { const b = bytes[i]; if (b === 0 || (b < 32 && b !== 9 && b !== 10 && b !== 13)) return true }
    return false
  }
  function hexDump(bytes, max) {
    const out = []
    const n = Math.min(bytes.length, max)
    for (let off = 0; off < n; off += 16) {
      const row = bytes.subarray(off, Math.min(off + 16, n))
      const hex = Array.from(row, (b) => b.toString(16).padStart(2, "0")).join(" ").padEnd(47)
      const asc = Array.from(row, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("")
      out.push(off.toString(16).padStart(8, "0") + "  " + esc(hex) + "  " + esc(asc))
    }
    return out
  }
  const lines = (htmlLines) => htmlLines.map((l) => '<span class="ln">' + (l || " ") + "</span>").join("")

  function renderSource() {
    for (const b of document.querySelectorAll("#source .seg button")) b.setAttribute("aria-pressed", String(b.dataset.mode === src.mode))
    const body = $("src-body")
    body.className = "src-body " + src.mode
    if (src.mode === "hex") {
      const max = 256 * 1024
      body.innerHTML = '<pre class="code">' + lines(hexDump(src.bytes, max)) + "</pre>" +
        (src.bytes.length > max ? '<p class="muted">The first 256 KB shown.</p>' : "")
    } else if (src.mode === "segments" && src.edi) {
      body.innerHTML = '<pre class="code">' + lines(src.edi.segs.map((seg) => segHtml(seg, src.edi.elem))) + "</pre>"
    } else {
      body.innerHTML = '<pre class="code wrap">' + lines(src.text.split(/\r\n|\n|\r/).map(esc)) + "</pre>"
    }
  }

  async function openSource(id) {
    const dlg = $("source")
    Object.assign(src, { id, bytes: null, text: "", edi: null })
    $("src-title").textContent = "Source"
    $("src-meta").textContent = "loading…"
    $("src-body").innerHTML = ""
    $("src-download").href = "/app/as2/payload/" + encodeURIComponent(id)
    if (!dlg.open) dlg.showModal()
    try {
      const [res, info] = await Promise.all([
        fetch("/app/as2/payload/" + encodeURIComponent(id), { cache: "no-store" }),
        fetch("/app/as2/api/message?id=" + encodeURIComponent(id), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      ])
      if (!res.ok) throw new Error((await res.text()).trim() || "HTTP " + res.status)
      if (src.id !== id) return
      src.bytes = new Uint8Array(await res.arrayBuffer())
      const binary = isBinary(src.bytes)
      const d = binary ? { text: "", charset: "binary" } : decode(src.bytes)
      src.text = d.text
      src.charset = d.charset
      src.edi = binary ? null : edifactSegments(src.text)
      const syntax = src.edi && /UNB\+(UNO[A-Z])/.exec(src.text)
      $("src-title").textContent = (info && info.filename) || "Source"
      $("src-meta").textContent = [
        fmtSize(src.bytes.length), d.charset, syntax ? "syntax " + syntax[1] : "",
        src.edi ? src.edi.segs.length + " segments" : "", info ? info.contentType : "",
      ].filter(Boolean).join(" · ")
      document.querySelector('#source .seg [data-mode="segments"]').disabled = !src.edi
      document.querySelector('#source .seg [data-mode="raw"]').disabled = binary
      if (binary) src.mode = "hex"
      else if (!src.edi && src.mode === "segments") src.mode = "raw"
      renderSource()
    } catch (err) {
      $("src-meta").textContent = ""
      $("src-body").innerHTML = '<p class="warn">Could not load the file: ' + esc(err.message) + "</p>"
    }
  }

  for (const b of document.querySelectorAll("#source .seg button")) {
    b.onclick = () => { if (src.bytes) { src.mode = b.dataset.mode; renderSource() } }
  }
  $("src-close").onclick = () => $("source").close()
  // a click on the dark backdrop (outside the box) closes it too
  $("source").addEventListener("click", (ev) => { if (ev.target === $("source")) $("source").close() })
  $("src-copy").onclick = async () => {
    if (!src.bytes) return
    const text = src.mode === "segments" && src.edi ? src.edi.segs.join("\n") : src.mode === "hex" ? $("src-body").innerText : src.text
    try {
      await navigator.clipboard.writeText(text)
      $("src-copy").textContent = "Copied ✓"
    } catch (_) {
      $("src-copy").textContent = "Copy failed"
    }
    setTimeout(() => { $("src-copy").textContent = "Copy" }, 1500)
  }

  // ---- The message's header: SAP Dynamic Page title area (title, subtitle, layout actions) + facets ----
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
    const admin = (collection, rid) => `/_/#/collections?collection=${collection}&recordId=${encodeURIComponent(rid)}`
    const row = (k, v) => `<dt>${k}</dt><dd>${v}</dd>`
    let payload = '<p class="muted">No file saved (refused messages keep only the headers).</p>'
    const p = m.preview
    if (p && p.error) payload = '<p class="warn">Could not read the file: ' + esc(p.error) + "</p>"
    else if (p) {
      const nice = p.binary ? null : edifactHtml(p.text)
      const actions = `<div class="actions">
          <button type="button" id="view-source">View source</button>
          <a class="button" href="/app/as2/payload/${encodeURIComponent(m.id)}">Download</a>
          ${p.binary ? "" : `<label class="muted"><input type="checkbox" id="raw"${nice ? "" : " disabled"}> as it came</label>`}
          <span class="muted">${fmtSize(p.bytes)}${p.truncated ? ", the first 64 KB shown" : ""}</span>
        </div>`
      payload = p.binary ? actions + '<p class="muted">Binary content: no preview.</p>'
        : actions + `<pre class="payload" id="payload">${nice || esc(p.text)}</pre>`
    }
    const headers = Object.keys(m.headers || {}).sort().map((k) => `<tr><td>${esc(k)}</td><td>${esc(m.headers[k])}</td></tr>`).join("")
    const mdnFacet = !m.mdn ? objectStatus("neutral", "none asked", "", true)
      : m.mdnSigned ? objectStatus("positive", "signed", "locked", true) : objectStatus("critical", "unsigned", "unlocked", true)
    const html = `
      ${objectHeader({
        title: `${m.direction === "in" ? "Received" : "Sent"} ${esc(fmtTime(m.created, true))}`,
        subtitle: [esc(m.filename), `<code>${esc(m.as2From)}</code> → <code>${esc(m.as2To)}</code>`].filter(Boolean).join(" · "),
        facets: [
          ["Status", statusCell(m.status, true)],
          ["Direction", m.direction === "in" ? objectStatus("informative", "Received (in)", "arrow-left", true) : objectStatus("neutral", "Sent (out)", "arrow-right", true)],
          ["Partner", `<span class="fd-text">${m.partner.id ? esc(m.partner.name) : "not known"}</span>`],
          ["MDN", mdnFacet],
          ["Signature", m.signed ? objectStatus("positive", "verified", "validate", true) : objectStatus("neutral", "not signed", "", true)],
          ["Encryption", m.encrypted ? objectStatus("positive", "decrypted", "locked", true) : objectStatus("neutral", "not encrypted", "", true)],
        ],
      })}
      ${m.error ? errorStrip(m.error) : ""}
      <dl>
        ${row("MDN", m.mdn ? esc(m.mdn) : '<span class="muted">none asked</span>')}
        ${m.mic ? row("MIC", `<code>${esc(m.mic)}</code>`) : ""}
        ${row("From → To", `<code>${esc(m.as2From)}</code> → <code>${esc(m.as2To)}</code>`)}
        ${row("Partner", m.partner.id ? `${esc(m.partner.name)} <a class="edit" href="${admin("partners", m.partner.id)}">edit</a>` : '<span class="muted">not known</span>')}
        ${row("Identity", m.identity.id ? `<code>${esc(m.identity.name)}</code>` : "—")}
        ${row("Message-ID", `<code>${esc(m.messageId)}</code>`)}
        ${row("Subject", esc(m.subject) || "—")}
        ${row("Content-Type", `<code>${esc(m.contentType) || "—"}</code>`)}
        ${row("File", esc(m.filename) || "—")}
        ${row("Record", `<a href="${admin("as2_messages", m.id)}">${esc(m.id)}</a> <span class="muted">(admin UI)</span>`.replace(/^.*$/s, (s) => (document.documentElement.hasAttribute("data-guest") ? esc(m.id) : s)))}
      </dl>
      <h3>Content</h3>
      ${payload}
      <h3>Headers</h3>
      ${headers ? `<table>${headers}</table>` : '<p class="muted">none</p>'}`
    return { html, wire: () => {
      if ($("view-source")) $("view-source").onclick = () => openSource(m.id)
      const raw = $("raw")
      if (raw && p && !p.binary) {
        const nice = edifactHtml(p.text)
        raw.onchange = () => { $("payload").innerHTML = raw.checked || !nice ? esc(p.text) : nice }
      }
    } }
  }

  // ---- The layout (SAP Flexible Column Layout): one | begin (list wide) | mid (message wide) | full ----
  // The two-column choice is remembered in this browser; full screen is not.
  const LAYOUT_KEY = "ams.fcl.as2"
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

  // Opens one message in the second column; openDetail("") closes it.
  async function openDetail(id) {
    const was = selected
    selected = id
    history.replaceState(null, "", location.pathname + location.search + (id ? "#" + id : ""))
    for (const tr of document.querySelectorAll("#rows tr[data-id]")) tr.classList.toggle("selected", tr.dataset.id === id)
    const box = $("detail")
    if (!id) {
      setLayout("one")
      // back to the row that was open (keyboard users keep their place), after SAP's column animation starts
      const tr = was && $("rows").querySelector(`tr[data-id="${CSS.escape(was)}"]`)
      if (tr) requestAnimationFrame(() => requestAnimationFrame(() => tr.focus()))
      return
    }
    if ($("fcl").dataset.layout === "one") setLayout(twoCols())
    box.innerHTML = '<p class="muted">Loading…</p>'
    $("col-detail").scrollTop = 0
    try {
      const res = await fetch("/app/as2/api/message?id=" + encodeURIComponent(id), { cache: "no-store" })
      if (res.status === 404) throw new Error("this message is gone")
      if (!res.ok) throw new Error("HTTP " + res.status)
      const m = await res.json()
      if (selected !== id) return
      const d = renderDetail(m)
      box.innerHTML = d.html
      wireHead()
      d.wire()
    } catch (err) {
      if (selected !== id) return
      box.innerHTML = objectHeader({ title: "AS2 message", subtitle: "", facets: [] }) + errorStrip("Could not load the message: " + err.message)
      wireHead()
    }
  }

  $("rows").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-src]")
    if (btn) { openSource(btn.dataset.src); return }
    const tr = ev.target.closest("tr[data-id]")
    if (tr) openDetail(tr.dataset.id === selected ? "" : tr.dataset.id)
  })
  $("rows").addEventListener("keydown", (ev) => {
    if (ev.target.closest("[data-src]")) return
    const tr = ev.target.closest("tr[data-id]")
    if (!tr) return
    if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); openDetail(tr.dataset.id) }
    if (ev.key === "ArrowDown" && tr.nextElementSibling) { ev.preventDefault(); tr.nextElementSibling.focus() }
    if (ev.key === "ArrowUp" && tr.previousElementSibling) { ev.preventDefault(); tr.previousElementSibling.focus() }
  })
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && selected && !$("source").open && !document.documentElement.classList.contains("nav-open")) openDetail("")
  })

  // the status tabs
  const pickTab = (a) => {
    status = a.dataset.status === "all" ? "" : a.dataset.status
    // selected at once; the counts follow when the list has loaded
    for (const t of $("chips").querySelectorAll("[data-status]")) t.setAttribute("aria-selected", String(t === a))
    refilter()
  }
  $("chips").addEventListener("click", (ev) => { const a = ev.target.closest("[data-status]"); if (a) pickTab(a) })
  $("chips").addEventListener("keydown", (ev) => {
    const a = ev.target.closest("[data-status]")
    if (!a) return
    if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); pickTab(a) }
    const tabs = [...$("chips").querySelectorAll("[data-status]")]
    const i = tabs.indexOf(a)
    if (ev.key === "ArrowRight" && tabs[i + 1]) { ev.preventDefault(); tabs[i + 1].focus() }
    if (ev.key === "ArrowLeft" && tabs[i - 1]) { ev.preventDefault(); tabs[i - 1].focus() }
  })

  function schedule() {
    clearInterval(timer)
    timer = null
    if ($("live").checked && !document.hidden) timer = setInterval(load, POLL_MS)
  }
  $("live").onchange = () => { schedule(); if ($("live").checked) load() }
  document.addEventListener("visibilitychange", () => { schedule(); if (!document.hidden && $("live").checked) load() })
  $("refresh").onclick = load
  let typing = null
  function refilter() { known = null; page = 1; load() }
  $("f-direction").onchange = refilter
  $("f-q").oninput = () => { clearTimeout(typing); typing = setTimeout(refilter, 300) }

  load()
  schedule()
  if (selected) openDetail(selected)
})()
//# sourceURL=app/as2/as2.js
