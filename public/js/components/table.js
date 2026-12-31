import { escapeHtml, formatDash, formatDate, formatPercent } from "../format.js";
import { hrefWith } from "../state.js";
import { companyLogoHtml } from "./logos.js";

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

export function skeletonTilesHtml(count = 6) {
  return Array.from({ length: count }, () => `<div class="company-tile skeleton-tile" aria-hidden="true"><span class="skeleton-line" style="width:62%;height:20px"></span><span class="skeleton-line" style="width:36%;height:26px"></span><span class="skeleton-line" style="width:74%"></span><span class="skeleton-line" style="width:45%;margin-top:auto"></span></div>`).join("");
}

export function sortableHeaderHtml({ key, label, currentSort, currentDir, align = "left" }) {
  const isActive = currentSort === key;
  const ariaSort = isActive ? (currentDir === "asc" ? "ascending" : "descending") : "none";
  const indicator = isActive ? "▲" : "↕";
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
  // First paint of a tab: one parse for the whole list instead of one parse per
  // row. Keyed patching only earns its keep once there are rows to keep.
  if (container.children.length === 0 && sigMap.size === 0 && items.length > 0) {
    const parts = [];
    for (const item of items) {
      const html = htmlFn(item);
      sigMap.set(keyFn(item), html);
      parts.push(html);
    }
    container.innerHTML = parts.join("");
    return;
  }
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

function formatOneDecimalPct(students, rosterSize) {
  return `${((Number(students) * 100) / Number(rosterSize)).toFixed(1)}%`;
}

function naCellHtml(label = "Branch roster not loaded") {
  return `<span class="muted" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">n/a</span>`;
}

export function renderMatrixTable({ items, batchTotals = null, branchTotals = null, mode, caption, state = {} }) {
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

  const batchTotalMap = new Map();
  if (Array.isArray(batchTotals)) {
    for (const bt of batchTotals) batchTotalMap.set(bt.batch ?? null, bt);
  }
  const branchTotalMap = new Map();
  if (Array.isArray(branchTotals)) {
    for (const brt of branchTotals) branchTotalMap.set(brt.branch ?? null, brt);
  }

  let hasNa = false;
  const valueKey = mode === "offers" ? "offers" : "students";

  const headCols = batches.map((b) => {
    if (b === null) return `<th scope="col" class="col-num"><span class="muted">Unspecified</span></th>`;
    return `<th scope="col" class="col-num"><a href="${escapeHtml(hrefWith("/students", state, {}, { batch: b }))}">${escapeHtml(b)}</a></th>`;
  }).join("");

  const bodyRows = branches.map((br) => {
    let rowTotal = 0;
    const brLabel = br === null
      ? `<span class="muted">Unspecified</span>`
      : `<a href="${escapeHtml(hrefWith("/students", state, {}, { branch: br }))}">${escapeHtml(br)}</a>`;
    const cells = batches.map((b) => {
      const rec = map.get(`${br ?? "__NULL__"}|${b ?? "__NULL__"}`);
      if (!rec) return `<td class="col-num"><span class="muted" aria-label="None">—</span></td>`;
      rowTotal += Number(rec[valueKey] || 0);
      if (mode === "percent") {
        if (!rec.placement_share_available || !(Number(rec.roster_size) > 0)) {
          hasNa = true;
          return `<td class="col-num">${naCellHtml("Branch roster not loaded")}</td>`;
        }
        const pct = Number.isFinite(Number(rec.placement_share_percentage))
          ? `${Number(rec.placement_share_percentage).toFixed(1)}%`
          : formatOneDecimalPct(rec.students, rec.roster_size);
        return `<td class="col-num" title="${escapeHtml(`${rec.students} of ${rec.roster_size} students`)}">${escapeHtml(pct)}</td>`;
      }
      if (br !== null && b !== null) {
        return `<td class="col-num"><a class="matrix-cell-link" href="${escapeHtml(hrefWith("/students", state, {}, { branch: br, batch: b }))}">${rec[valueKey]}</a></td>`;
      }
      return `<td class="col-num">${rec[valueKey]}</td>`;
    }).join("");

    let totalCell;
    if (mode === "percent") {
      const bt = branchTotalMap.get(br);
      let branchPct = null;
      let branchTitle = "Branch roster not loaded";
      if (bt && bt.placement_share_available && Number(bt.roster_size) > 0) {
        branchPct = Number.isFinite(Number(bt.placement_share_percentage))
          ? `${Number(bt.placement_share_percentage).toFixed(1)}%`
          : formatOneDecimalPct(bt.students, bt.roster_size);
        branchTitle = `${bt.students} of ${bt.roster_size} students`;
      } else if (br !== null) {
        const nonNullBatches = batches.filter((b) => b !== null);
        let stuSum = 0;
        let rosSum = 0;
        let allKnown = nonNullBatches.length > 0;
        for (const b of nonNullBatches) {
          const rec = map.get(`${br}|${b}`);
          if (!rec) { allKnown = false; break; }
          if (!rec.placement_share_available || !(Number(rec.roster_size) > 0)) { allKnown = false; break; }
          stuSum += Number(rec.students || 0);
          rosSum += Number(rec.roster_size || 0);
        }
        if (allKnown && rosSum > 0) {
          branchPct = formatOneDecimalPct(stuSum, rosSum);
          branchTitle = `${stuSum} of ${rosSum} students`;
        }
      }
      if (branchPct !== null) {
        totalCell = `<td class="col-num" title="${escapeHtml(branchTitle)}"><strong>${escapeHtml(branchPct)}</strong></td>`;
      } else {
        hasNa = true;
        totalCell = `<td class="col-num">${naCellHtml("Branch roster not loaded")}</td>`;
      }
    } else {
      totalCell = `<td class="col-num"><strong>${rowTotal}</strong></td>`;
    }
    return `<tr><th scope="row">${brLabel}</th>${cells}${totalCell}</tr>`;
  }).join("");

  let knownBatchStuSum = 0;
  let knownBatchRosterSum = 0;
  const colTotals = batches.map((b) => {
    if (mode === "percent") {
      const bt = batchTotalMap.get(b);
      if (b !== null && bt && bt.placement_share_available && Number(bt.roster_size) > 0) {
        knownBatchStuSum += Number(bt.students || 0);
        knownBatchRosterSum += Number(bt.roster_size || 0);
        const pct = formatOneDecimalPct(bt.students, bt.roster_size);
        return `<td class="col-num" title="${escapeHtml(`${bt.students} of ${bt.roster_size} students`)}"><strong>${escapeHtml(pct)}</strong></td>`;
      }
      hasNa = true;
      return `<td class="col-num">${naCellHtml("Batch roster not loaded")}</td>`;
    }
    const sum = items.filter((i) => (i.batch ?? null) === b).reduce((acc, i) => acc + Number(i[valueKey] || 0), 0);
    return `<td class="col-num"><strong>${sum}</strong></td>`;
  }).join("");

  let grandTotalCell;
  if (mode === "percent") {
    if (knownBatchRosterSum > 0) {
      grandTotalCell = `<td class="col-num" title="${escapeHtml(`${knownBatchStuSum} of ${knownBatchRosterSum} students`)}"><strong>${escapeHtml(formatOneDecimalPct(knownBatchStuSum, knownBatchRosterSum))}</strong></td>`;
    } else {
      hasNa = true;
      grandTotalCell = `<td class="col-num">${naCellHtml("Batch roster not loaded")}</td>`;
    }
  } else {
    const grandTotal = items.reduce((acc, i) => acc + Number(i[valueKey] || 0), 0);
    grandTotalCell = `<td class="col-num"><strong>${grandTotal}</strong></td>`;
  }

  const footRow = `<tfoot><tr><th scope="row">Total</th>${colTotals}${grandTotalCell}</tr></tfoot>`;
  const footnote = mode === "percent"
    ? `<p class="matrix-footnote muted">Batch totals use the full batch roster.${hasNa ? " Per-branch percentages appear when per-branch roster counts are loaded." : ""}</p>`
    : "";

  return `<div class="table-wrap"><table class="data-table">
    <caption class="sr-only">${escapeHtml(caption)}</caption>
    <thead><tr><th scope="col">Branch</th>${headCols}<th scope="col" class="col-num">Total</th></tr></thead>
    <tbody>${bodyRows}</tbody>
    ${footRow}
  </table></div>${footnote}`;
}

export function studentTrHtml(s) {
  const dt = formatDate(s.post_date, s.date_is_approximate);
  const offerBadge = s.total_offers > 1
    ? `<span class="badge badge-soft num" aria-label="${s.total_offers} offers">${s.total_offers} offers</span>`
    : `<span class="num">1</span>`;
  const typeBadge = s.offer_type && s.offer_type !== "Full-time"
    ? ` <span class="badge">${escapeHtml(s.offer_type)}</span>`
    : "";
  return `<tr class="is-clickable" data-student-key="${escapeHtml(s.student_key)}" tabindex="0">
    <td class="num">${formatDash(s.enrollment_no)}</td>
    <td><button type="button" class="link-btn" data-open-student="${escapeHtml(s.student_key)}">${escapeHtml(s.name)}</button></td>
    <td>${formatDash(s.branch)}</td>
    <td class="num">${formatDash(s.batch)}</td>
    <td>${escapeHtml(s.company)}${typeBadge}</td>
    <td>${formatDash(s.role)}</td>
    <td class="col-num">${formatDash(s.compensation_raw)}</td>
    <td>${formatDash(s.confidence)}</td>
    <td class="num">${formatDash(dt)}</td>
    <td class="col-num">${offerBadge}</td>
  </tr>`;
}

export function studentPlainRowHtml(s) {
  const dt = formatDate(s.post_date, s.date_is_approximate);
  const offersText = s.total_offers > 1 ? ` · ${s.total_offers} offers` : "";
  const metaParts = [s.enrollment_no || "—", s.branch || "—", s.batch || "—", dt || "—"].join(" · ");
  const aria = `${s.name}, ${s.company}${s.total_offers > 1 ? `, ${s.total_offers} offers` : ""}`;
  return `<button type="button" class="students-plain-row" data-student-key="${escapeHtml(s.student_key)}" aria-label="${escapeHtml(aria)}">
    <span class="students-row-l1">
      <span class="students-row-name">${escapeHtml(s.name)}</span>
      <span class="students-row-company"><bdi>${escapeHtml(s.company)}</bdi></span>
    </span>
    <span class="students-row-l2 num">
      <span class="students-row-meta">${escapeHtml(metaParts)}</span>${s.total_offers > 1 ? `<span class="students-row-offers">${escapeHtml(offersText)}</span>` : ""}
    </span>
  </button>`;
}

export function rankingBodyHtml(rows, view, state = {}, logoManifest = null) {
  if (rows.length === 0) return `<p class="muted">No companies match this selection.</p>`;
  if (view === "list") {
    const maxOffers = Math.max(...rows.map((r) => r.offers_count), 1);
    return `<ol class="rank-list">${rows.map((c, idx) => {
      const pct = Math.max(2, (c.offers_count / maxOffers) * 100);
      return `<li class="rank-item"><span class="muted num">${idx + 1}</span><div><a class="company-name-row" href="${escapeHtml(hrefWith("/companies", state, {}, { company: c.company }))}">${companyLogoHtml(c.company, logoManifest)}<strong>${escapeHtml(c.company)}</strong></a><div class="rank-bar-track"><div class="rank-bar-fill" style="width:${pct.toFixed(1)}%"></div></div></div><span class="num">${c.offers_count} <span class="muted">(${c.students_count})</span></span></li>`;
    }).join("")}</ol>`;
  }
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th class="col-num">#</th><th>Company</th><th class="col-num">Offers</th><th class="col-num">Students</th><th class="col-num">Roles</th><th>First post</th><th>Latest post</th></tr></thead><tbody>${rows.map((c, idx) => `<tr><td class="col-num">${idx + 1}</td><td><a class="company-name-row" href="${escapeHtml(hrefWith("/companies", state, {}, { company: c.company }))}">${companyLogoHtml(c.company, logoManifest)}<span>${escapeHtml(c.company)}</span></a></td><td class="col-num">${c.offers_count}</td><td class="col-num">${c.students_count}</td><td class="col-num">${c.roles_count}</td><td class="num">${formatDash(formatDate(c.first_post_date))}</td><td class="num">${formatDash(formatDate(c.latest_post_date))}</td></tr>`).join("")}</tbody></table></div>`;
}

export function batchesTableHtml(items, state = {}) {
  const rows = items.map((b) => {
    const label = b.batch === null ? `<span class="muted">Unspecified</span>` : `<a href="${escapeHtml(hrefWith("/students", state, {}, { batch: b.batch }))}">${escapeHtml(b.batch)}</a>`;
    const share = b.placement_share_available
      ? formatPercent(b.placement_share_percentage)
      : `<span class="muted" title="Roster size not configured" aria-label="Roster size not configured">—</span>`;
    return `<tr><th scope="row">${label}</th><td class="col-num">${b.offers}</td><td class="col-num">${b.students}</td><td class="col-num">${share}</td></tr>`;
  }).join("");
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Batch</th><th class="col-num">Offers</th><th class="col-num">Students</th><th class="col-num">Placement share</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function recentOffersTableHtml(items) {
  const rows = (items || []).map((r) => `<tr><td><button type="button" class="link-btn" data-open-student="${escapeHtml(r.student_key)}">${escapeHtml(r.name)}</button></td><td>${escapeHtml(r.company)}</td><td>${formatDash(r.role)}</td><td class="col-num">${formatDash(r.compensation_raw)}</td><td class="num">${formatDash(formatDate(r.post_date, r.date_is_approximate))}</td></tr>`).join("");
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Name</th><th>Company</th><th>Role</th><th class="col-num">Comp. (est.)</th><th>Post Date</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="muted">No offers yet.</td></tr>'}</tbody></table></div>`;
}
