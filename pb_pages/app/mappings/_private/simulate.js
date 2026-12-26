// /converter, step 3: Simulate. The source data (XML shaped by the source XSD, or JSON) -> the object the rules
// read (source.js) -> the rules, run here with edi_converter's engine (engine.js): EDIFACT-XML, problems, trace ->
// EDIFACT text, written on the server by the wasm module (POST /app/mappings/api/edifact); or, for a schema
// destination, the XML or JSON document (engine.js runTree + desttree.js, here in the browser). Nothing is saved; the rules
// are the ones in the editor, saved or not.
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
  const C = window.Converter

  /* the tabs: Rule / Simulate, and the outputs */

  function tab(name) {
    for (const b of document.querySelectorAll(".dtabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === name))
    $("#tab-sim").hidden = name !== "sim"
    $("#tab-rule").hidden = name !== "rule"
    document.body.classList.toggle("simulating", name === "sim")
    C.redraw() // the trees' height changed
  }
  // the tabs are links (Fiori Icon Tab Bar): a click, Enter or Space selects one
  const onPick = (el, fn) => {
    el.onclick = fn
    el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn() } }
  }
  for (const b of document.querySelectorAll(".dtabs [data-tab]")) onPick(b, () => tab(b.dataset.tab))

  function out(name) {
    for (const b of document.querySelectorAll(".otabs [data-out]")) b.setAttribute("aria-selected", String(b.dataset.out === name))
    for (const o of document.querySelectorAll(".sim-out .out")) o.hidden = o.id !== "out-" + name
  }
  for (const b of document.querySelectorAll(".otabs [data-out]")) onPick(b, () => out(b.dataset.out))

  function status(text, cls = "muted") {
    const s = $("#sim-status")
    s.textContent = text
    s.className = cls
  }

  /* input */

  $("#sim-sample").onclick = async () => {
    // the sample that fits the source: EDIFACT ORDERS, the JSON order, or the XML order
    const name = C.schema && C.schema.edifact ? "order.edi" : C.schema && C.schema.json ? "order.json" : "order.xml"
    const res = await fetch("/app/mappings/api/sample?name=" + name)
    $("#sim-input").value = res.ok ? await res.text() : ""
    status(res.ok ? name + " loaded: Run" : "Can't load the sample: " + res.status, res.ok ? "muted" : "error-text")
  }
  $("#sim-open").onclick = () => $("#sim-file").click()
  $("#sim-file").onchange = async (e) => {
    const f = e.target.files[0]
    e.target.value = ""
    if (!f) return
    if (f.size > 2 * 1024 * 1024) return status(`${f.name} is larger than 2 MB.`, "error-text")
    $("#sim-input").value = await f.text()
    status(f.name + " loaded: Run")
  }

  /* transliteration, as edi_converter's lib/edifact.js does it (there on the segments, here on the values) */

  const EXTRA = { ß: "ss", ẞ: "SS", æ: "ae", Æ: "AE", ø: "o", Ø: "O", ł: "l", Ł: "L", đ: "d", Đ: "D", œ: "oe", Œ: "OE" }
  function transliterate(text, syntax) {
    let s = text.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[ßẞæÆøØłŁđĐœŒ]/g, (c) => EXTRA[c])
    return syntax === "UNOA" ? s.toUpperCase() : s
  }
  const unxml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
  const toxml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

  /* outputs */

  // the node of an engine target: "SG25(2)/LIN/C212/7140" or "SG2[BY]/NAD" -> "SG25/LIN/C212/7140", "SG2/NAD"
  const nodeOf = (target) => String(target || "").replace(/\(\d+\)/g, "").replace(/\[[^\]]*\]/g, "")

  function link(target) {
    const a = h("button", "linkish mono", target)
    a.type = "button"
    a.title = "Show it in the destination tree"
    a.onclick = () => C.showTarget(nodeOf(target)) || C.showTarget(nodeOf(target).replace(/\/[^/]*$/, ""))
    return a
  }

  function showEdifact(text) {
    const box = $("#out-edi")
    box.replaceChildren()
    const pre = h("pre", "mono edi")
    for (const seg of text.split(/(?<=')\n?/).filter(Boolean)) {
      const line = h("div")
      const m = /^([A-Z0-9]{3})(.*)$/s.exec(seg)
      if (m) line.append(h("span", "seg-tag", m[1]), m[2].replace(/\n$/, ""))
      else line.textContent = seg
      pre.append(line)
    }
    const copy = h("button", "", "Copy")
    copy.type = "button"
    copy.onclick = () => navigator.clipboard.writeText(text).then(() => (copy.textContent = "Copied"))
    const dl = h("button", "", "Download .edi")
    dl.type = "button"
    dl.onclick = () => {
      // ISO 8859-1, as edi_converter writes it (UNOA/UNOB/UNOC are all inside Latin-1)
      const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff)
      const a = document.createElement("a")
      a.href = URL.createObjectURL(new Blob([bytes], { type: "application/edifact" }))
      a.download = "ORDERS.edi"
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    }
    const bar = h("div", "out-bar")
    bar.append(copy, dl)
    box.append(bar, pre)
  }

  // our own XML (no attributes): indented for reading
  function pretty(xml) {
    const doc = new DOMParser().parseFromString(xml, "application/xml")
    const lines = []
    const walk = (el, ind) => {
      const kids = [...el.children]
      if (!kids.length) return lines.push(`${ind}<${el.tagName}>${toxml(el.textContent)}</${el.tagName}>`)
      lines.push(`${ind}<${el.tagName}>`)
      kids.forEach((k) => walk(k, ind + "  "))
      lines.push(`${ind}</${el.tagName}>`)
    }
    walk(doc.documentElement, "")
    return lines.join("\n")
  }

  function showProblems(list) {
    const box = $("#out-problems")
    box.replaceChildren()
    $('.otabs [data-out="problems"] .fd-icon-tab-bar__tag').textContent = list.length ? `Problems (${list.length})` : "Problems"
    if (!list.length) return box.append(h("p", "ok-text", "No problems: the mapping wrote a valid message for this input."))
    const ul = h("ul", "problems")
    for (const p of list) {
      const li = h("li", p.level === "warn" ? "warn-text" : "error-text")
      if (p.rule) li.append(h("strong", "mono", p.rule), " ")
      if (p.target) li.append(link(p.target), " ")
      li.append(p.message)
      ul.append(li)
    }
    box.append(ul)
  }

  function showTrace(trace) {
    const box = $("#out-trace")
    box.replaceChildren()
    if (!trace || !trace.length) return box.append(h("p", "muted", "No trace."))
    const table = h("table", "trace")
    const head = h("tr")
    for (const t of ["Rule", "Target", "Read", "Result"]) head.append(h("th", "", t))
    table.append(head)
    for (const t of trace) {
      const tr = h("tr")
      tr.append(h("td", "mono", t.rule || ""))
      const td = h("td")
      if (t.target) td.append(link(t.target))
      tr.append(td)
      const read = t.forEach != null ? `forEach ${t.forEach}` : t.context != null ? `context ${t.context}` : (t.inputs || []).map((i) => `${i.src} = ${JSON.stringify(i.value)}`).join(", ")
      tr.append(h("td", "mono", read))
      const result = t.forEach != null ? `${t.count} instance${t.count === 1 ? "" : "s"}` : t.context != null ? t.value : t.when !== undefined ? "when: " + t.when : JSON.stringify(t.value)
      tr.append(h("td", "mono", result))
      table.append(tr)
    }
    box.append(table)
  }

  /* Run */

  async function run() {
    const text = $("#sim-input").value.trim()
    if (!text) return status("Paste or load the source data first.", "error-text")
    if (!C.structure) return status("The destination structure isn't loaded yet.", "error-text")
    const problems = []
    let src
    try {
      if (C.schema && C.schema.edifact) {
        src = SourceData.fromEdifact(text, C.schema.edifact)
      } else if (text.startsWith("<")) {
        if (!C.schema) return status("Upload the source XSD (or open a mapping) first: it says how to read the XML.", "error-text")
        src = SourceData.fromXml(text, C.schema.tree(C.sourceRoot), C.sourceRoot)
      } else src = SourceData.fromJson(text)
    } catch (err) {
      return status(err.message, "error-text")
    }
    for (const w of src.warnings) problems.push({ level: "warn", message: "Source: " + w })
    $("#out-data").textContent = JSON.stringify(src.data, null, 2)

    // the output tabs follow the destination: EDIFACT (+ its XML), or the XML / JSON document
    const format = C.destFormat
    $('[data-out="edi"] .fd-icon-tab-bar__tag').textContent = format === "edifact" ? "EDIFACT" : format.toUpperCase()
    $('[data-out="xml"]').closest("li").hidden = format !== "edifact"
    if (format !== "edifact") return runDocument(src, problems, format)

    const compiled = ConvEngine.compile(C.structure, { rules: C.rules })
    const result = ConvEngine.run(compiled, src.data, { trace: true })
    for (const e of result.errors) problems.push(e)
    // the design-time findings (checks.js) too: warnings, marked as such
    for (const [id, list] of C.findings) {
      const rule = C.rules.find((r) => r.id === id)
      for (const f of list) problems.push({ level: "warn", rule: id, target: rule && rule.target, message: "Design time: " + f.message })
    }
    showTrace(result.trace)

    const syntax = $("#sim-syntax").value
    let xml = result.xml
    if ($("#sim-translit").checked) xml = xml.replace(/>([^<]+)</g, (m, t) => ">" + toxml(transliterate(unxml(t), syntax)) + "<")
    $("#out-xml").textContent = pretty(xml)

    const pad = (n) => String(n).padStart(2, "0")
    const now = new Date()
    const body = { xml, target: C.target, syntax }
    if ($("#sim-env").checked) body.envelope = {
      syntax,
      syntaxVersion: "3",
      sender: { id: "TEST", qualifier: "ZZ" },
      recipient: { id: "TEST", qualifier: "ZZ" },
      date: String(now.getUTCFullYear()).slice(2) + pad(now.getUTCMonth() + 1) + pad(now.getUTCDate()),
      time: pad(now.getUTCHours()) + pad(now.getUTCMinutes()),
      reference: "1",
      test: true,
    }
    status("Writing EDIFACT…")
    $("#sim-run").disabled = true
    try {
      const res = await fetch("/app/mappings/api/edifact", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const j = await res.json()
      if (!res.ok) {
        problems.push({ message: `EDIFACT (${j.code || res.status}): ${j.message}` })
        showEdifact("")
        $("#out-edi").prepend(h("p", "error-text", "No EDIFACT: " + j.message))
      } else {
        showEdifact(j.edifact)
      }
      const errors = problems.filter((p) => p.level !== "warn").length
      status(`${result.segments} segments from the rules${j.ms != null ? `, EDIFACT in ${j.ms} ms` : ""} · ${errors ? errors + " problem" + (errors > 1 ? "s" : "") : "no problems"}${problems.length - errors ? `, ${problems.length - errors} warning${problems.length - errors > 1 ? "s" : ""}` : ""}`, errors ? "warn-text" : "ok-text")
    } catch (err) {
      problems.push({ message: "EDIFACT: " + err.message })
      status("The server didn't answer: " + err.message, "error-text")
    } finally {
      $("#sim-run").disabled = false
    }
    showProblems(problems)
    out(problems.some((p) => p.level !== "warn") ? "problems" : "edi")
  }
  // a schema destination (step 4 of the catalog plan): the engine's tree path and desttree.js, all in the browser
  function runDocument(src, problems, format) {
    const result = ConvEngine.runTree(ConvEngine.compileTree(C.structure, { rules: C.rules }), src.data, { trace: true })
    for (const e of result.errors) problems.push(e)
    for (const [id, list] of C.findings) {
      const rule = C.rules.find((r) => r.id === id)
      for (const f of list) problems.push({ level: "warn", rule: id, target: rule && rule.target, message: "Design time: " + f.message })
    }
    showTrace(result.trace)
    const text = DestTree.write(C.structure, result.tree)
    showDocument(text, format)
    const errors = problems.filter((p) => p.level !== "warn").length
    status(`${result.records} records from the rules, ${format.toUpperCase()} written here · ${errors ? errors + " problem" + (errors > 1 ? "s" : "") : "no problems"}${problems.length - errors ? `, ${problems.length - errors} warning${problems.length - errors > 1 ? "s" : ""}` : ""}`, errors ? "warn-text" : "ok-text")
    showProblems(problems)
    out(errors ? "problems" : "edi")
  }

  // the XML or JSON document, with Copy and Download
  function showDocument(text, format) {
    const box = $("#out-edi")
    const copy = h("button", "", "Copy")
    copy.type = "button"
    copy.onclick = () => navigator.clipboard.writeText(text).then(() => (copy.textContent = "Copied"))
    const dl = h("button", "", "Download ." + format)
    dl.type = "button"
    dl.onclick = () => {
      const a = document.createElement("a")
      a.href = URL.createObjectURL(new Blob([text], { type: format === "json" ? "application/json" : "application/xml" }))
      a.download = (C.structure.root || "output") + "." + format
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    }
    const bar = h("div", "out-bar")
    bar.append(copy, dl)
    box.replaceChildren(bar, h("pre", "mono", text))
  }

  $("#sim-run").onclick = run
  $("#sim-input").addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault()
      run()
    }
  })
})()
//# sourceURL=app/mappings/simulate.js
