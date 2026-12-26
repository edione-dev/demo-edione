// /app/mappings/structures/ (the structures catalog): the things that need the browser. The page comes from the
// server (index.ejs + index.ts); this adds the FCL layout buttons, the search, the tabs, the trees (../../_private/
// tree.js, the Mappings editor's tree table), the code lists (loaded when opened), a schema's source and
// description, and the upload (read here with xsd.js / jsonschema.js, then saved through ../api/structures).
;(() => {
  const $ = (id) => document.getElementById(id)
  const fcl = $("fcl")
  const h = (tag, cls, text) => {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    if (text != null) e.textContent = text
    return e
  }
  async function api(url, opts) {
    const res = await fetch(url, opts)
    const body = await res.json().catch(() => null)
    if (!res.ok) {
      const err = new Error((body && body.message) || res.status + " " + res.statusText)
      err.body = body
      throw err
    }
    return body
  }

  // ---- The layout: begin (list wide) | mid (structure wide, the default) | full ----
  const twoCols = () => (localStorage.getItem(fcl.dataset.key) === "begin" ? "begin" : "mid")
  function setLayout(layout) {
    fcl.dataset.layout = layout
    const t = $("fcl-toggle")
    const wide = layout === "mid"
    t.querySelector("i").className = wide ? "sap-icon--slim-arrow-right" : "sap-icon--slim-arrow-left"
    t.title = wide ? "Make the list wider" : "Make the structure wider"
    t.setAttribute("aria-label", t.title)
    const full = $("st-full")
    if (full) {
      full.querySelector("i").className = layout === "full" ? "sap-icon--exit-full-screen" : "sap-icon--full-screen"
      full.title = layout === "full" ? "Exit full screen" : "Full screen"
      full.setAttribute("aria-label", full.title)
    }
  }
  if (fcl.dataset.layout !== "one") setLayout(fcl.dataset.layout)
  $("fcl-toggle").addEventListener("click", () => {
    const next = fcl.dataset.layout === "mid" ? "begin" : "mid"
    localStorage.setItem(fcl.dataset.key, next)
    setLayout(next)
  })
  if ($("st-full")) $("st-full").addEventListener("click", () => setLayout(fcl.dataset.layout === "full" ? twoCols() : "full"))

  // ---- Search in the catalog (kept for this tab) ----
  const KEEP = "ams.structures.filter"
  const items = [...document.querySelectorAll("#col-list li[data-search]")]
  function filter() {
    const q = $("st-search").value.trim().toLowerCase()
    let shown = 0
    for (const li of items) {
      const ok = !q || li.dataset.search.includes(q)
      li.hidden = !ok
      if (ok) shown++
    }
    for (const g of document.querySelectorAll(".st-group")) {
      const list = g.querySelector(".st-list")
      if (list) g.hidden = ![...list.children].some((li) => !li.hidden)
    }
    $("st-nomatch").hidden = shown > 0
  }
  $("st-search").value = sessionStorage.getItem(KEEP) || ""
  filter()
  $("st-search").addEventListener("input", () => { filter(); sessionStorage.setItem(KEEP, $("st-search").value) })
  const sel = document.querySelector("#col-list .is-selected")
  if (sel) sel.scrollIntoView({ block: "nearest" })

  // ---- The tree: the Mappings editor's tree table, with its own search, expand and collapse ----
  let table = null
  function treeTable(columns) {
    table = new TreeTable($("st-tree"), columns, {})
    const tools = $("st-tools")
    const count = tools.querySelector("[data-count]")
    const total = () => (count.textContent = table.count() + " nodes")
    tools.querySelector("[data-expand]").onclick = () => table.expandAll()
    tools.querySelector("[data-collapse]").onclick = () => table.collapseAll()
    let timer
    tools.querySelector("[data-search]").oninput = (e) => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const hits = table.search(e.target.value)
        if (hits == null) total()
        else count.textContent = hits + (hits === 1 ? " match" : " matches")
      }, 150)
    }
    return { table, total }
  }

  // EDIFACT: the same columns and badges as the editor's destination
  const EDI_BADGE = { group: ["SG", "b-group"], segment: ["SEG", "b-segment"], composite: ["C", "b-composite"], element: ["D", "b-data"] }
  const fromEdi = (n) => {
    const [badge, badgeClass] = EDI_BADGE[n.type] || ["?", ""]
    return {
      key: n.key, name: n.type === "segment" ? n.tag : n.key.slice(n.key.lastIndexOf("/") + 1), badge, badgeClass,
      title: n.type + "\npath: " + n.key,
      cols: { status: n.min > 0 ? "M" : "C", max: n.max === Infinity || n.max == null ? "∞" : String(n.max), format: n.format || "", desc: n.name || "", pos: n.pos || "" },
      children: (n.children || []).map(fromEdi),
    }
  }
  // XSD / JSON Schema: the same columns and badges as the editor's source
  const XSD_BADGE = { element: ["E", "b-element"], attribute: ["A", "b-attribute"], text: ["T", "b-text"], sequence: ["seq", "b-compositor"], choice: ["choice", "b-choice"], all: ["all", "b-compositor"], any: ["any", "b-compositor"], anyAttribute: ["A*", "b-attribute"] }
  let serial = 0
  // a lazy schema node (a big schema like UBL, xsd.js) gives a lazy row: its children are made when it is opened
  const fromXsd = (n, path) => {
    const [badge, badgeClass] = XSD_BADGE[n.kind] || ["?", ""]
    const name = n.kind === "attribute" ? "@" + n.name : n.name || n.kind
    const key = path + "/" + name + "#" + serial++
    const view = {
      key, name, badge, badgeClass, title: n.kind,
      cols: { occ: Xsd.occText(n), type: n.type || "", details: [n.details, n.recursive ? "↻ recursive" : ""].filter(Boolean).join(", "), doc: n.doc || "" },
    }
    if (!n.lazy) return (view.children = (n.children || []).map((c) => fromXsd(c, key))), view
    let kids = null
    view.lazy = true
    Object.defineProperty(view, "children", {
      configurable: true, enumerable: false,
      get() {
        if (!kids) (view.lazy = false), (kids = (n.children || []).map((c) => fromXsd(c, key)))
        return kids
      },
      set(v) { kids = v },
    })
    return view
  }
  const SCHEMA_COLUMNS = [{ key: "name", label: "Name" }, { key: "occ", label: "Occ." }, { key: "type", label: "Type" }, { key: "details", label: "Rules" }, { key: "doc", label: "Description" }]
  function showSchema(schema, root) {
    const { table: t, total } = treeTable(SCHEMA_COLUMNS)
    const tree = schema.tree(root)
    t.set(tree ? [fromXsd(tree, "")] : [], 2)
    total()
    $("st-tools").querySelector("[data-count]").title = schema.lazy ? "A big schema: its branches are built when opened; search and Expand all see the open ones." : ""
  }

  // a schema's source as text: a bundle (several files) shows each file under its path
  function sourceText(content) {
    if (!Xsd.isBundle(content)) return content
    const b = Xsd.unbundle(content)
    const prof = b.profile ? `<!-- ===== profile: ${b.profile.name} (${b.profile.keep.length} paths under ${b.profile.root}) =====\n${[...(b.profile.required || []).map((r) => r + "   (required)"), ...b.profile.keep.filter((k) => !(b.profile.required || []).includes(k))].join("\n")}\n-->\n\n` : ""
    return prof + Object.keys(b.files).map((f) => `<!-- ===== ${f}${f === b.main ? " (main)" : ""} ===== -->\n${b.files[f]}`).join("\n\n")
  }

  const item = $("st-item")
  if (item) {
    if (item.dataset.kind === "edifact") {
      api(`/app/mappings/api/structure?dir=${encodeURIComponent(item.dataset.dir)}&message=${encodeURIComponent(item.dataset.message)}`)
        .then((s) => {
          Mapping.targetKeys(s.tree)
          const { table: t, total } = treeTable([{ key: "name", label: "Name" }, { key: "status", label: "St." }, { key: "max", label: "Max" }, { key: "format", label: "Format" }, { key: "desc", label: "Description" }, { key: "pos", label: "Pos." }])
          t.set(s.tree.map(fromEdi), 0)
          total()
        })
        .catch((err) => $("st-tree").replaceChildren(h("div", "empty msg error", "Can't load it: " + err.message)))
      // a code list's codes, when it is opened
      for (const d of document.querySelectorAll(".st-codelist")) {
        d.addEventListener("toggle", async () => {
          if (!d.open || d.dataset.loaded) return
          d.dataset.loaded = "1"
          const body = d.querySelector(".st-codes-body")
          try {
            const r = await api(`/app/mappings/api/structure?dir=${encodeURIComponent(item.dataset.dir)}&codes=${encodeURIComponent(d.dataset.codes)}`)
            const dl = h("dl", "st-code-table")
            for (const [code, desc] of Object.entries(r.codes)) dl.append(h("dt", "mono", code), h("dd", "", desc))
            body.className = "st-codes-body"
            body.replaceChildren(dl)
          } catch (err) {
            body.textContent = "Can't load it: " + err.message
          }
        })
      }
    } else {
      api("/app/mappings/api/structures?id=" + encodeURIComponent(item.dataset.id))
        .then((s) => {
          $("st-source").textContent = sourceText(s.content)
          try {
            showSchema(Xsd.parse(s.content), s.root || item.dataset.root)
          } catch (err) {
            $("st-tree").replaceChildren(h("div", "empty msg error", "The schema can't be read: " + err.message))
          }
        })
        .catch((err) => $("st-tree").replaceChildren(h("div", "empty msg error", "Can't load it: " + err.message)))
    }
  }

  // ---- The tabs: switch here, keep the choice in the URL (&tab=…) ----
  const tabs = [...document.querySelectorAll("[data-sttab]")]
  const showTab = (name) => {
    for (const t of tabs) {
      const on = t.dataset.sttab === name
      t.setAttribute("aria-selected", String(on))
      $("st-panel-" + t.dataset.sttab).hidden = !on
    }
    const url = new URL(location.href)
    if (name === "structure") url.searchParams.delete("tab")
    else url.searchParams.set("tab", name)
    history.replaceState(null, "", url)
  }
  for (const t of tabs) {
    t.addEventListener("click", (e) => { e.preventDefault(); showTab(t.dataset.sttab) })
    t.addEventListener("keydown", (e) => {
      const i = tabs.indexOf(t)
      const next = e.key === "ArrowRight" ? tabs[i + 1] : e.key === "ArrowLeft" ? tabs[i - 1] : null
      if (next) { e.preventDefault(); next.focus(); showTab(next.dataset.sttab) }
    })
  }

  // ---- A schema's description (the content never changes: upload a new schema instead) ----
  if ($("st-desc-form")) {
    const form = $("st-desc-form")
    const input = $("st-desc-input")
    const original = input.value
    const editing = (yes) => { $("st-desc-view").hidden = yes; form.hidden = !yes; if (yes) input.focus() }
    $("st-desc-edit").addEventListener("click", () => editing(true))
    $("st-desc-cancel").addEventListener("click", () => { input.value = original; editing(false) })
    form.addEventListener("submit", async (e) => {
      e.preventDefault()
      $("st-desc-status").textContent = "Saving…"
      try {
        await api("/app/mappings/api/structures", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: item.dataset.id, description: input.value }) })
        location.reload()
      } catch (err) {
        $("st-desc-status").textContent = "Couldn't save: " + err.message
      }
    })
  }
  const whoBtn = $("st-who-show")
  if (whoBtn) whoBtn.addEventListener("click", () => {
    const show = whoBtn.getAttribute("aria-expanded") !== "true"
    for (const e of document.querySelectorAll(".st-who")) e.hidden = !show
    for (const e of document.querySelectorAll(".st-who-mask")) e.hidden = show
    whoBtn.setAttribute("aria-expanded", String(show))
    whoBtn.querySelector("i").className = show ? "sap-icon--hide" : "sap-icon--show"
    whoBtn.querySelector(".fd-button__text").textContent = show ? "Hide names" : "Show names"
  })

  // ---- Upload: read the files here (nothing is sent until Save), show the tree, then save it to the catalog ----
  // One file: an XSD or a JSON Schema, kept as it is. Several XSD files, or a .zip (UBL: the OASIS zip as it comes):
  // choose the main file; it and the files it imports or includes are kept as one bundle (xsd.js), unchanged.
  const form = $("st-form")
  if (form) {
    const MAX = 5 * 1024 * 1024
    let upload = null // { text, fileName, kind, schema, files?, main? }
    $("st-pick").addEventListener("click", () => $("st-file").click())
    $("st-other").addEventListener("click", () => $("st-file").click())

    // a .zip, read with the browser's own inflate: { path: text } of its .xsd files
    async function unzip(file) {
      const buf = new Uint8Array(await file.arrayBuffer())
      const dv = new DataView(buf.buffer)
      let end = -1
      for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { end = i; break }
      if (end < 0) throw new Error("not a zip file")
      const count = dv.getUint16(end + 10, true)
      let p = dv.getUint32(end + 16, true)
      const dec = new TextDecoder()
      const out = {}
      for (let k = 0; k < count; k++) {
        if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("a damaged zip file")
        const method = dv.getUint16(p + 10, true)
        const size = dv.getUint32(p + 20, true)
        const nLen = dv.getUint16(p + 28, true), xLen = dv.getUint16(p + 30, true), cLen = dv.getUint16(p + 32, true)
        const local = dv.getUint32(p + 42, true)
        const name = dec.decode(buf.subarray(p + 46, p + 46 + nLen))
        p += 46 + nLen + xLen + cLen
        if (!/\.xsd$/i.test(name) || /(^|\/)__MACOSX\//.test(name)) continue
        const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true)
        const data = buf.subarray(start, start + size)
        if (method === 0) out[name] = dec.decode(data)
        else if (method === 8) out[name] = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text()
        else throw new Error(`${name}: a compression this page can't read`)
      }
      return out
    }
    // the main-file candidates: the .xsd files no other file imports or includes (UBL: the maindoc files)
    function mainFiles(files) {
      const used = new Set()
      for (const text of Object.values(files))
        for (const m of text.matchAll(/schemaLocation\s*=\s*["']([^"']+)["']/g)) used.add(m[1].split("/").pop())
      // UBL's xsdrt (the same files without the documentation, 4 times smaller) first
      const rt = (f) => (/(^|\/)xsdrt\//.test(f) ? 0 : 1)
      const all = Object.keys(files).sort((a, b) => rt(a) - rt(b) || a.localeCompare(b))
      const free = all.filter((f) => !used.has(f.split("/").pop()))
      return free.length ? free : all
    }

    $("st-file").addEventListener("change", async (e) => {
      const list = [...e.target.files]
      e.target.value = ""
      if (!list.length) return
      $("st-status").textContent = ""
      let files = null
      try {
        if (list.length === 1 && !/\.zip$/i.test(list[0].name)) {
          if (list[0].size > MAX) return ($("st-status").textContent = "The file is larger than 5 MB.")
          return show({ text: await list[0].text(), fileName: list[0].name })
        }
        files = {}
        for (const f of list) {
          if (/\.zip$/i.test(f.name)) Object.assign(files, await unzip(f))
          else if (/\.xsd$/i.test(f.name)) files[f.webkitRelativePath || f.name] = await f.text()
        }
      } catch (err) {
        return failed("These files can't be read: " + err.message)
      }
      if (!Object.keys(files).length) return failed("There is no .xsd file in what you chose.")
      const mains = mainFiles(files)
      const pick = $("st-main")
      pick.replaceChildren(...mains.map((f) => new Option(f, f)))
      $("st-main-field").hidden = false
      await loadProfiles()
      pickMain(files, mains[0])
      pick.onchange = () => pickMain(files, pick.value)
      $("st-profile").onchange = () => pickMain(files, pick.value, $("st-profile").value)
    })
    // the profiles (our own subsets of big schemas, like UBL Order): offered when the main file matches one
    let profiles = null
    async function loadProfiles() {
      if (profiles) return
      try {
        profiles = (await api("/app/mappings/api/structures?profiles=1")).profiles
      } catch (_) {
        profiles = []
      }
    }
    function pickMain(files, main, profileId) {
      const base = main.split("/").pop()
      const fits = profiles.filter((p) => new RegExp(p.for).test(base))
      const sel = $("st-profile")
      if (profileId === undefined) {
        sel.replaceChildren(new Option("None: the whole schema", ""), ...fits.map((p) => new Option(`${p.name} (${p.keep.length} paths)`, p.id)))
        profileId = fits.length ? fits[0].id : ""
        sel.value = profileId
      }
      $("st-profile-field").hidden = !fits.length
      const profile = fits.find((p) => p.id === profileId) || null
      $("st-profile-info").textContent = profile ? profile.description : ""
      let text
      try {
        text = Xsd.bundle(files, main, profile ? { id: profile.id, name: profile.name, description: profile.description, root: profile.root, keep: profile.keep, required: profile.required || [] } : null)
      } catch (err) {
        return failed(main + " isn't a schema the app can read: " + err.message)
      }
      show({ text, fileName: main, files, main, profile })
    }
    function show(o) {
      let schema
      try {
        schema = Xsd.parse(o.text)
      } catch (err) {
        return failed("This file isn't a schema the app can read: " + err.message)
      }
      if (!schema.roots.length) return failed("The schema has no root element to start from.")
      const kind = Xsd.kindOf(o.text)
      upload = { ...o, kind, schema }
      if (!o.files) $("st-main-field").hidden = $("st-profile-field").hidden = true
      $("st-illus").hidden = true
      form.hidden = false
      const base = o.fileName.split("/").pop()
      $("st-name").value = base.replace(/\.(xsd|xml|json)$/i, "").replace(/\.schema$/i, "") + (o.profile ? " (" + o.profile.id + ")" : "")
      $("st-root").replaceChildren(...schema.roots.map((r) => new Option(r, r)))
      const kb = Math.round(new Blob([o.text]).size / 1024)
      $("st-file-info").textContent = `${base} · ${kind === "xsd" ? "XSD" : "JSON Schema"}` +
        (o.files ? ` · ${schema.files.length} of ${Object.keys(o.files).length} files used` : "") + (o.profile ? ` · profile ${o.profile.name}` : "") + ` · ${kb} KB`
      showSchema(schema, schema.roots[0]) // first: building the tree can add warnings (a profile's unknown paths)
      const warn = (schema.warnings || []).slice()
      if (kb * 1024 > MAX) warn.unshift(`It is ${kb} KB: the catalog takes at most 5 MB. (UBL: use the xsdrt files, without the documentation.)`)
      $("st-warnings").replaceChildren(...warn.map((w) => h("p", "msg warn", w)))
      $("st-save").disabled = kb * 1024 > MAX
      $("st-name").focus()
    }
    function failed(text) {
      $("st-illus").hidden = false
      form.hidden = true
      $("st-illus").querySelector(".fd-illustrated-message__text").textContent = text
    }
    $("st-root").addEventListener("change", () => upload && showSchema(upload.schema, $("st-root").value))
    form.addEventListener("submit", async (e) => {
      e.preventDefault()
      if (!upload) return
      const name = $("st-name").value.trim()
      if (!name) return ($("st-status").textContent = "Give it a name first."), $("st-name").focus()
      $("st-save").disabled = true
      $("st-status").textContent = "Saving…"
      try {
        const res = await api("/app/mappings/api/structures", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, kind: upload.kind, description: $("st-description").value, fileName: upload.fileName, content: upload.text, root: $("st-root").value }),
        })
        location.href = "/app/mappings/structures/?id=" + encodeURIComponent(res.id)
      } catch (err) {
        $("st-status").textContent = err.message + (err.body && err.body.errors ? " " + err.body.errors.join(" ") : "")
        $("st-save").disabled = false
      }
    })
  }

  // ---- Esc closes the structure (not while typing) ----
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !$("st-close")) return
    if (e.target.closest("input, select, textarea, dialog, summary") || document.documentElement.classList.contains("nav-open")) return
    location.href = $("st-close").href
  })
})()
//# sourceURL=app/mappings/structures/structures.js
