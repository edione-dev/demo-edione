// A tree table: the first column is the tree (expand/collapse), the others are plain text. Used for both sides of
// /app/mappings. Drawn as a Fiori tree table (fundamental-styles: fd-table--tree, compact; data-nesting-level on the
// first cell, fd-table__expand for the arrow). Only the rows of open nodes are in the DOM. All text goes in with textContent (an uploaded XSD is
// untrusted input).
//
//   const t = new TreeTable(el, columns, { decorate(tr, node), onRender() })
//   t.set(nodes)   // nodes: { key, name, badge, badgeClass, cols: { occ: "0..1", … }, title, children, open }
//   t.expandAll() / t.collapseAll() / t.search("text") / t.setFilter(node => bool | null) / t.count()
//   t.node(key) / t.rowOf(key) -> { tr, exact }: the row of that node, or of its nearest shown ancestor
//   t.reveal(key): opens the node's ancestors and scrolls its row into view
// Lazy nodes (a big schema, xsd.js): a node with `lazy: true` has a `children` getter that builds them on first
// read. The table reads it only when the node is opened, or when a key below it is asked for (node, rowOf,
// reveal: its path is loaded). Search, filters, "Expand all" and count() see only the nodes loaded so far.
;(function (root) {
  "use strict"

  const h = (tag, cls, text) => {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    if (text != null) e.textContent = text
    return e
  }

  class TreeTable {
    constructor(el, columns, opts = {}) {
      this.el = el
      this.columns = columns
      this.opts = opts
      this.nodes = []
      this.byKey = new Map()
      this.rows = new Map() // key -> tr, for the rows in the DOM
      this.query = ""
      this.filter = null
      this.hits = null // nodes that match the search, or null
      this.keep = null // nodes shown while searching or filtering: the matches and their ancestors
      this.missing = new Set() // keys asked for that aren't in the tree (so they aren't searched again)
    }

    // the children loaded so far (a lazy node's are not read)
    static loaded(n) {
      return n.lazy ? [] : n.children || []
    }

    // registers nodes (and their loaded descendants) under a parent
    adopt(list, depth, parent, openLevels) {
      for (const n of list) {
        n.parent = parent
        n.open = n.open ?? depth < openLevels
        if (n.key != null) this.byKey.set(n.key, n)
        this.adopt(TreeTable.loaded(n), depth + 1, n, openLevels)
      }
    }

    // a node's children, built now if it is lazy (and registered)
    kids(n) {
      if (!n.lazy) return n.children || []
      const list = n.children || []
      this.adopt(list, 0, n, 0)
      this.missing.clear()
      return list
    }

    // loads the path to a key that isn't loaded yet: the nodes whose key is a prefix of it ("/" is the source's
    // root; "/" and "." separate the steps), and compositors ("…|sequence0") on the way
    ensure(key) {
      if (key == null || this.byKey.has(key) || this.missing.has(key)) return this.byKey.get(key) || null
      const prefixOf = (k) => k === "/" || key.startsWith(k + "/") || key.startsWith(k + ".")
      const find = (list) => {
        for (const n of list) {
          if (n.key === key) return n
          const via = n.key != null && String(n.key).includes("|") ? TreeTable.loaded(n) : n.key != null && prefixOf(String(n.key)) ? this.kids(n) : null
          const hit = via && find(via)
          if (hit) return hit
        }
        return null
      }
      const hit = find(this.nodes)
      if (!hit) this.missing.add(key)
      return hit
    }

    set(nodes, openLevels = 1) {
      this.nodes = nodes
      this.byKey = new Map()
      this.missing = new Set()
      this.adopt(nodes, 0, null, openLevels)
      this.search(this.query)
    }

    each(fn) {
      const walk = (list) => list.forEach((n) => (fn(n), walk(TreeTable.loaded(n))))
      walk(this.nodes)
    }

    count() {
      let c = 0
      this.each(() => c++)
      return c
    }

    node(key) {
      return this.byKey.get(key) || this.ensure(key)
    }

    expandAll() {
      this.each((n) => (n.open = true))
      this.render()
    }

    collapseAll() {
      this.each((n) => (n.open = false))
      this.render()
    }

    setFilter(fn) {
      this.filter = fn
      return this.search(this.query)
    }

    // keeps the nodes that match the search (and the filter) and their ancestors, opened
    search(q) {
      this.query = (q || "").trim().toLowerCase()
      if (!this.query && !this.filter) {
        this.hits = this.keep = null
      } else {
        this.hits = new Set()
        this.keep = new Set()
        this.each((n) => {
          const text = [n.name, n.badge, ...Object.values(n.cols || {})].join(" ").toLowerCase()
          if ((!this.query || text.includes(this.query)) && (!this.filter || this.filter(n))) {
            this.hits.add(n)
            for (let p = n; p; p = p.parent) {
              this.keep.add(p)
              if (p !== n) p.open = true
            }
          }
        })
      }
      this.render()
      return this.hits ? this.hits.size : null
    }

    // the row of a node; if it isn't shown (a closed ancestor, filtered out), the row of the nearest shown ancestor
    rowOf(key) {
      let n = this.byKey.get(key) || this.ensure(key)
      let exact = true
      while (n) {
        const tr = this.rows.get(n.key)
        if (tr) return { tr, exact }
        n = n.parent
        exact = false
      }
      return null
    }

    reveal(key) {
      const n = this.byKey.get(key) || this.ensure(key)
      if (!n) return
      for (let p = n.parent; p; p = p.parent) p.open = true
      if (this.keep && !this.keep.has(n)) {
        this.query = ""
        this.filter = null
        this.hits = this.keep = null
        if (this.opts.onReset) this.opts.onReset()
      }
      this.render()
      const tr = this.rows.get(key)
      if (tr) tr.scrollIntoView({ block: "nearest" })
    }

    render() {
      const scroll = this.el.scrollTop
      const table = h("table", "fd-table fd-table--tree fd-table--compact fd-table--no-outer-border tree")
      const head = h("tr", "fd-table__row")
      for (const c of this.columns) {
        const th = h("th", "fd-table__cell col-" + c.key, c.label)
        th.scope = "col"
        head.append(th)
      }
      const thead = h("thead", "fd-table__header")
      thead.append(head)
      table.append(thead)
      const body = h("tbody", "fd-table__body")
      this.rows = new Map()
      const rows = (list, depth) => {
        for (const n of list) {
          if (this.keep && !this.keep.has(n)) continue
          const tr = this.row(n, depth)
          if (n.key != null) this.rows.set(n.key, tr)
          body.append(tr)
          if (n.open) {
            const kids = this.kids(n)
            if (kids.length) rows(kids, depth + 1)
          }
        }
      }
      rows(this.nodes, 0)
      table.append(body)
      this.el.replaceChildren(table)
      this.el.scrollTop = scroll
      if (this.opts.onRender) this.opts.onRender()
    }

    row(n, depth) {
      const tr = h("tr", "fd-table__row fd-table__row--hoverable")
      if (this.hits && this.hits.has(n) && this.query) tr.classList.add("hit")
      for (const c of this.columns) {
        const td = h("td", "fd-table__cell col-" + c.key)
        if (c.key === "name") {
          td.dataset.nestingLevel = String(Math.min(depth + 1, 20)) // Fiori indents up to 20 levels
          const has = n.lazy || (n.children && n.children.length)
          if (has) {
            td.classList.add("fd-table__cell--expand")
            tr.setAttribute("aria-expanded", n.open ? "true" : "false")
            const tog = h("button", "fd-table__expand" + (n.open ? " fd-table__expand--open" : ""))
            tog.type = "button"
            tog.setAttribute("aria-label", (n.open ? "Collapse " : "Expand ") + n.name)
            tog.onclick = (e) => {
              e.stopPropagation()
              n.open = !n.open
              this.render()
            }
            td.append(tog)
          }
          if (n.badge) td.append(h("span", "badge " + (n.badgeClass || ""), n.badge))
          td.append(h("span", "name", n.name))
          if (n.title) td.title = n.title
        } else {
          const v = (n.cols && n.cols[c.key]) || ""
          td.textContent = v
          if (v.length > 40) td.title = v
        }
        tr.append(td)
      }
      if (this.opts.decorate) this.opts.decorate(tr, n)
      return tr
    }
  }

  root.TreeTable = TreeTable
})(window)
//# sourceURL=app/mappings/tree.js
