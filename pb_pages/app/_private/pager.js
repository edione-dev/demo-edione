// The SAP Fiori Pagination (fundamental-styles fd-pagination, in /fiori/fd.css) for the lists under /app (Messages,
// AS2 monitor). A page puts it in with ctx.resolve('pager.js', { mode: 'script' }), before its own script, then:
//   const size = fdPager.perPage("messages")   the messages per page chosen in this browser (10, 20, 50 or 100)
//   fdPager.render(el, { page, pages, total }, { onPage(page) {...}, perPage: size, onPerPage(size) {...} })
//     draws it into el; onPage: a page was asked for; onPerPage: another number per page was chosen (already saved)
// "Results per page" is a plain <select> (SAP's Select needs select.css and a popover script we don't load).
// Up to 9 pages: every page as a button (fd-pagination--short). More: the first, the last, the pages around the
// current one and "..." between them, with the current page as an input (type a number + Enter). On a narrow window
// SAP shows only first / previous / "Page: [n] of N" / next / last.
window.fdPager = (() => {
  const B = "fd-button fd-button--transparent"
  const SIZES = [10, 20, 50, 100]
  const DEFAULT_SIZE = 50
  const sizeKey = (list) => "ams.perPage." + list
  function perPage(list) {
    const n = parseInt(localStorage.getItem(sizeKey(list)), 10)
    return SIZES.includes(n) ? n : DEFAULT_SIZE
  }
  const arrow = (page, label, icon, disabled, mobile) =>
    `<button type="button" class="${B} fd-pagination__button${mobile ? " fd-pagination__button--mobile" : ""}"` +
    ` data-page="${page}" aria-label="${label}" title="${label}"${disabled ? ' aria-disabled="true" disabled' : ""}>` +
    `<i class="sap-icon sap-icon--${icon}" role="presentation"></i></button>`
  const link = (n, current) => n === current
    ? `<button type="button" class="${B} fd-pagination__link is-active" aria-label="Current page, page ${n}" aria-current="true">${n}</button>`
    : `<button type="button" class="${B} fd-pagination__link" data-page="${n}" aria-label="Go to page ${n}">${n}</button>`
  // the page numbers to show (0 = "..."): at most 9 elements
  function numbers(cur, pages) {
    const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i)
    if (pages <= 9) return range(1, pages)
    if (cur <= 5) return [...range(1, 7), 0, pages]
    if (cur >= pages - 4) return [1, 0, ...range(pages - 6, pages)]
    return [1, 0, ...range(cur - 2, cur + 2), 0, pages]
  }

  function render(el, { page, pages, total }, { onPage, perPage: size, onPerPage, list }) {
    pages = Math.max(1, pages | 0)
    page = Math.min(Math.max(1, page | 0), pages)
    el.hidden = total === 0
    const short = pages <= 9
    const input = `<label class="fd-form-label fd-pagination__label" aria-label="Page input, current page, page ${page}">Page:</label>` +
      `<input class="fd-input fd-pagination__input" type="number" min="1" max="${pages}" value="${page}" aria-label="Page ${page} of ${pages}" required>` +
      `<label class="fd-form-label fd-pagination__label">of ${pages}</label>`
    const items = numbers(page, pages).map((n) =>
      n === 0 ? '<span class="fd-pagination__more" role="presentation"></span>'
        // the current page: the input (shown when there are many pages, or on a narrow window) and its button
        : n === page ? input + link(n, page) : link(n, page)).join("")
    const sizes = onPerPage ? `<div class="fd-pagination__per-page">
          <label class="fd-form-label fd-pagination__per-page-label" for="${el.id}-size">Results per page:</label>
          <select class="pager-size" id="${el.id}-size">${SIZES.map((n) => `<option${n === size ? " selected" : ""}>${n}</option>`).join("")}</select>
        </div>` : ""
    el.innerHTML = `<div class="fd-pagination${short ? " fd-pagination--short" : ""}">
        ${sizes}
        <nav class="fd-pagination__nav" aria-label="Pages">
          ${arrow(1, "First page", "media-rewind", page === 1, true)}
          ${arrow(page - 1, "Previous page", "navigation-left-arrow", page === 1)}
          ${items}
          ${arrow(page + 1, "Next page", "navigation-right-arrow", page === pages)}
          ${arrow(pages, "Last page", "media-forward", page === pages, true)}
        </nav>
        <div class="fd-pagination__total"><span class="fd-form-label fd-pagination__total-label">${total} ${total === 1 ? "result" : "results"}</span></div>
      </div>`
    el.onclick = (e) => {
      const b = e.target.closest("[data-page]")
      if (b && !b.disabled) onPage(Number(b.dataset.page))
    }
    const go = (inp) => {
      const n = Math.min(Math.max(1, parseInt(inp.value, 10) || page), pages)
      if (n !== page) onPage(n)
      else inp.value = page
    }
    const sel = el.querySelector(".pager-size")
    if (sel) sel.onchange = () => { localStorage.setItem(sizeKey(list), sel.value); onPerPage(Number(sel.value)) }
    // Enter (or leaving the field) goes to the typed page: one change event either way
    const inp = el.querySelector(".fd-pagination__input")
    inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); inp.blur() } }
    inp.onchange = () => go(inp)
  }

  return { render, perPage }
})()
//# sourceURL=app/_private/pager.js
