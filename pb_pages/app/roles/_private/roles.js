// /app/roles/: the page's actions. Changes go to ./api/role (POST JSON), then the page loads again. The tokens are
// read, made and revoked through P1's own token API (/api/_c/api-tokens/v1), with a 2-minute superuser token that
// ./api/role gives ("auth", "token"): P1 doesn't let the app call its own address.
(() => {
  const $ = (id) => document.getElementById(id)
  const TOKENS = "/api/_c/api-tokens/v1"

  // POST to ./api/role: the answer's data, or null (the error shown in `err`)
  async function post(body, err) {
    if (err) err.hidden = true
    try {
      const res = await fetch("/app/roles/api/role", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
      })
      if (res.status === 401) { location.href = "/app/login"; return null }
      const data = await res.json().catch(() => ({}))
      if (res.ok) return data
      if (err) { err.textContent = data.message || "Saving failed."; err.hidden = false }
    } catch (e) {
      if (err) { err.textContent = "No connection: " + e.message; err.hidden = false }
    }
    return null
  }
  // P1's token API, with a fresh 2-minute superuser token
  async function tokenApi(method, url, body) {
    const a = await post({ action: "auth" })
    if (!a) throw new Error("not signed in")
    const res = await fetch(url, {
      method,
      headers: Object.assign({ Authorization: a.auth }, body ? { "Content-Type": "application/json" } : {}),
      body: body ? JSON.stringify(body) : undefined,
    })
    if (res.status === 204) return null
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.message || res.statusText)
    return data
  }
  const date = (s) => (s ? String(s).slice(0, 10) : "")

  // ---- New role ----
  const newForm = $("r-new"), newOpen = $("r-new-open")
  newOpen.addEventListener("click", () => { newForm.hidden = false; newOpen.hidden = true; $("r-new-name").focus() })
  $("r-new-cancel").addEventListener("click", () => { newForm.hidden = true; newOpen.hidden = false })
  newForm.addEventListener("submit", async (e) => {
    e.preventDefault()
    if (await post({ action: "create", name: $("r-new-name").value }, newForm.querySelector(".r-error"))) location.reload()
  })

  // ---- Each role's row ----
  for (const row of document.querySelectorAll("tr[data-role]")) {
    const id = row.dataset.role
    const err = row.querySelector(".r-error")
    const on = (cls, fn) => { const b = row.querySelector("." + cls); if (b) b.addEventListener("click", fn) }

    const rename = row.querySelector(".r-rename")
    on("r-rename-open", () => { rename.hidden = false; row.querySelector(".r-name").hidden = true; rename.elements.name.focus() })
    on("r-rename-cancel", () => { rename.hidden = true; row.querySelector(".r-name").hidden = false })
    rename.addEventListener("submit", async (e) => {
      e.preventDefault()
      if (await post({ action: "rename", id, name: rename.elements.name.value }, err)) location.reload()
    })

    on("r-block", async (e) => {
      if (await post({ action: "active", id, value: e.currentTarget.dataset.value === "true" }, err)) location.reload()
    })

    // delete: asked twice (the button changes to "Really delete?")
    on("r-delete", async (e) => {
      const b = e.currentTarget
      if (!b.dataset.sure) { b.dataset.sure = "1"; b.querySelector(".fd-button__text").textContent = "Really delete?"; return }
      if (await post({ action: "delete", id }, err)) location.reload()
    })

    // new token: the app checks and prepares, the browser makes it through P1's token API; shown once
    on("r-token", async (e) => {
      const b = e.currentTarget
      b.disabled = true
      const prep = await post({ action: "token", id }, err)
      if (prep) {
        try {
          const res = await fetch(prep.request.url, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: prep.auth },
            body: JSON.stringify(prep.request.body),
          })
          const data = await res.json().catch(() => ({}))
          if (!res.ok || !data.token) throw new Error(data.message || res.statusText)
          showKey(row.dataset.name, data.token)
        } catch (e2) {
          err.textContent = "Couldn't make the token: " + e2.message
          err.hidden = false
        }
      }
      b.disabled = false
    })
  }

  // ---- The new token, once ----
  function showKey(role, token) {
    $("r-key-role").textContent = role
    $("r-key-value").textContent = token
    $("r-key-curl").textContent =
      `curl -X POST ${location.origin}/api/flows/<partner>/<flow> \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  --data-binary @message.json`
    $("r-key").hidden = false
    $("r-key").scrollIntoView({ block: "nearest" })
    $("r-key-done").focus()
  }
  $("r-key-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("r-key-value").textContent); $("r-key-copy").textContent = "Copied" } catch (_) {}
  })
  $("r-key-done").addEventListener("click", () => location.reload())

  // ---- The tokens of every role: counted in the table; a click shows them, each with Revoke ----
  async function loadTokens() {
    const cells = document.querySelectorAll("[data-tokens]")
    if (!cells.length) return
    let list = []
    try {
      const data = await tokenApi("GET", TOKENS)
      list = (Array.isArray(data) ? data : data.items || data.tokens || []).filter((t) => t.ownerCollection === "senders" || t.collection === "senders")
    } catch (e) {
      for (const c of cells) c.textContent = "?"
      cells[0].title = "Couldn't read the tokens: " + e.message
      return
    }
    for (const c of cells) {
      const id = c.dataset.tokens
      const mine = list.filter((t) => (t.owner || t.ownerId || t.record) === id)
      const now = Date.now()
      const live = mine.filter((t) => !t.expires || Date.parse(t.expires) > now)
      c.textContent = live.length === 1 ? "1 token" : live.length + " tokens"
      if (!mine.length) continue
      c.classList.remove("muted")
      c.classList.add("is-link")
      c.tabIndex = 0
      c.setAttribute("role", "button")
      const listRow = document.querySelector(`[data-token-list="${id}"]`)
      const box = listRow.querySelector(".r-token-list")
      box.innerHTML = ""
      for (const t of mine) {
        const line = document.createElement("div")
        line.className = "r-tok"
        const expired = t.expires && Date.parse(t.expires) <= now
        line.innerHTML = `<code></code><span class="muted"></span>`
        line.querySelector("code").textContent = (t.prefix ? t.prefix + "… " : "") + (t.name || "")
        line.querySelector(".muted").textContent = (expired ? "expired " : "expires ") + (date(t.expires) || "never") +
          (t.lastUsed ? " · last used " + date(t.lastUsed) : " · never used")
        if (t.id) {
          const rv = document.createElement("button")
          rv.type = "button"
          rv.className = "fd-button fd-button--transparent fd-button--compact"
          rv.textContent = "Revoke"
          rv.addEventListener("click", async () => {
            if (!rv.dataset.sure) { rv.dataset.sure = "1"; rv.textContent = "Really revoke?"; return }
            rv.disabled = true
            try { await tokenApi("DELETE", TOKENS + "/" + encodeURIComponent(t.id)); line.remove(); loadTokens() } catch (e) { rv.textContent = "Failed: " + e.message }
          })
          line.appendChild(rv)
        }
        box.appendChild(line)
      }
      const toggle = () => { listRow.hidden = !listRow.hidden }
      c.onclick = toggle
      c.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle() } }
    }
  }
  loadTokens()
})()
