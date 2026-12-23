import { escapeHtml } from "../format.js";

export function skeletonRowsHtml(colCount, rowCount = 6) {
  const rows = [];
  for (let i = 0; i < rowCount; i++) {
    const cells = Array.from({ length: colCount }, () => `<td><span class="skeleton-line"></span></td>`).join("");
    rows.push(`<tr class="skeleton-row" aria-hidden="true">${cells}</tr>`);
  }
  return rows.join("");
}

export function skeletonCardsHtml(count = 5) {
  return Array.from({ length: count }, () => `<div class="skeleton-card" aria-hidden="true"></div>`).join("");
}

export function sortableHeaderHtml({ key, label, currentSort, currentDir, align = "left" }) {
  const isActive = currentSort === key;
  const ariaSort = isActive ? (currentDir === "asc" ? "ascending" : "descending") : "none";
  const indicator = isActive ? (currentDir === "asc" ? "▲" : "▼") : "↕";
  const cls = align === "right" ? ' class="col-num"' : "";
  return `<th scope="col"${cls} aria-sort="${ariaSort}">
    <button type="button" class="sort-btn" data-sort="${escapeHtml(key)}">
      <span>${escapeHtml(label)}</span>
      <span class="sort-indicator" aria-hidden="true">${indicator}</span>
    </button>
  </th>`;
}

export function wireSortButtons(root, currentSort, currentDir, onSort) {
  for (const btn of root.querySelectorAll("[data-sort]")) {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-sort");
      const nextDir = currentSort === key ? (currentDir === "asc" ? "desc" : "asc") : (key === "name" || key === "company" ? "asc" : "desc");
      onSort(key, nextDir);
    });
  }
}

export function patchKeyedList(container, items, keyFn, htmlFn, sigMap, keyAttr = "data-student-key", wrapTag = "div") {
  const existing = new Map();
  for (const el of container.children) {
    const k = el.getAttribute(keyAttr);
    if (k !== null) existing.set(k, el);
  }
  const tpl = document.createElement(wrapTag);
  let cursor = container.firstElementChild;
  for (const item of items) {
    const key = keyFn(item);
    const html = htmlFn(item);
    let node = existing.get(key);
    if (node) {
      existing.delete(key);
      if (sigMap.get(key) !== html) {
        tpl.innerHTML = html;
        const fresh = tpl.firstElementChild;
        container.replaceChild(fresh, node);
        node = fresh;
        sigMap.set(key, html);
      }
      if (node !== cursor) container.insertBefore(node, cursor);
      cursor = node.nextElementSibling;
    } else {
      tpl.innerHTML = html;
      const fresh = tpl.firstElementChild;
      sigMap.set(key, html);
      container.insertBefore(fresh, cursor);
    }
  }
  for (const [k, el] of existing.entries()) {
    el.remove();
    sigMap.delete(k);
  }
}

export function renderMatrixTable({ items, mode, caption }) {
  const batches = [...new Set(items.map((i) => i.batch ?? null))].sort((a, b) => {
    if (a === null) return 1;
    if (b === null) return -1;
    return b.localeCompare(a);
  });
  const branches = [...new Set(items.map((i) => i.branch ?? null))].sort((a, b) => {
    if (a === null) return 1;
    if (b === null) return -1;
    return a.localeCompare(b);
  });
  const map = new Map();
  for (const it of items) map.set(`${it.branch ?? "__NULL__"}|${it.batch ?? "__NULL__"}`, it);

  const headCols = batches.map((b) => {
    if (b === null) return `<th scope="col" class="col-num"><span class="muted">Unspecified</span></th>`;
    return `<th scope="col" class="col-num"><a href="/students?batch=${encodeURIComponent(b)}">${escapeHtml(b)}</a></th>`;
  }).join("");

  const bodyRows = branches.map((br) => {
    let rowTotal = 0;
    const brLabel = br === null
      ? `<span class="muted">Unspecified</span>`
      : `<a href="/students?branch=${encodeURIComponent(br)}">${escapeHtml(br)}</a>`;
    const cells = batches.map((b) => {
      const rec = map.get(`${br ?? "__NULL__"}|${b ?? "__NULL__"}`);
      if (!rec) return `<td class="col-num"><span class="muted" aria-label="None">—</span></td>`;
      rowTotal += rec.students;
      if (mode === "percent") {
        if (!rec.placement_share_available) {
          return `<td class="col-num"><span class="muted" title="Roster size not configured" aria-label="Roster size not configured">—</span></td>`;
        }
        return `<td class="col-num">${escapeHtml(rec.placement_share_percentage)}%</td>`;
      }
      if (br !== null && b !== null) {
        return `<td class="col-num"><a class="matrix-cell-link" href="/students?branch=${encodeURIComponent(br)}&batch=${encodeURIComponent(b)}">${rec.students}</a></td>`;
      }
      return `<td class="col-num">${rec.students}</td>`;
    }).join("");
    const totalCell = mode === "percent" ? `<td class="col-num"><span class="muted">—</span></td>` : `<td class="col-num"><strong>${rowTotal}</strong></td>`;
    return `<tr><th scope="row">${brLabel}</th>${cells}${totalCell}</tr>`;
  }).join("");

  const colTotals = batches.map((b) => {
    if (mode === "percent") return `<td class="col-num"><span class="muted">—</span></td>`;
    const sum = items.filter((i) => (i.batch ?? null) === b).reduce((acc, i) => acc + i.students, 0);
    return `<td class="col-num"><strong>${sum}</strong></td>`;
  }).join("");
  const grandTotal = items.reduce((acc, i) => acc + i.students, 0);
  const footRow = mode === "percent"
    ? ""
    : `<tfoot><tr><th scope="row">Total</th>${colTotals}<td class="col-num"><strong>${grandTotal}</strong></td></tr></tfoot>`;

  return `<div class="table-wrap"><table class="data-table">
    <caption class="sr-only">${escapeHtml(caption)}</caption>
    <thead><tr><th scope="col">Branch</th>${headCols}<th scope="col" class="col-num">Total</th></tr></thead>
    <tbody>${bodyRows}</tbody>
    ${footRow}
  </table></div>`;
}
