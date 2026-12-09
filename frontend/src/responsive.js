/**
 * Adaptive tables, for every page at once.
 *
 * Each table cell is given the name of its column (data-label). On phones the CSS (styles.css, "adaptive layer")
 * then shows every row as a small card: "Status  Open", "Priority  High"… instead of a table that has to be scrolled
 * sideways. Only attributes are added, never elements, so React's own rendering is not disturbed.
 */
function labelTable(table) {
  const heads = [...table.querySelectorAll('thead th, tr:first-child > th')].map((th) => th.textContent.replace(/[⇅↑↓▲▼↕]/g, '').trim());
  if (!heads.length) return;
  table.classList.add('adaptive');
  for (const tr of table.querySelectorAll('tbody tr, tr')) {
    let i = 0;
    for (const cell of tr.children) {
      if (cell.tagName === 'TD') {
        const label = heads[i] || '';
        if (cell.getAttribute('data-label') !== label) cell.setAttribute('data-label', label);
        if (!label && cell.querySelector('input[type=checkbox]')) cell.classList.add('cell-check');
      }
      i += Number(cell.getAttribute('colspan') || 1);
    }
  }
}

let queued = false;
function labelAll() {
  queued = false;
  document.querySelectorAll('main table').forEach(labelTable);
}

export function startAdaptiveTables() {
  if (typeof MutationObserver === 'undefined') return;
  const run = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(labelAll);
  };
  new MutationObserver(run).observe(document.body, { childList: true, subtree: true });
  run();
}
