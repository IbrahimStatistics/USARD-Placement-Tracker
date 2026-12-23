import { getBlob, getJson } from "../api.js";
import { escapeHtml, formatActiveFilters, formatDash, formatDate } from "../format.js";
import { buildHref, patchState, readState } from "../state.js";
import { renderFilterBar } from "../components/filterbar.js";
import { openStudentDialog } from "../components/dialog.js";
import { renderPagination } from "../components/pagination.js";
import { pillGroupHtml, wirePillGroups } from "../components/pills.js";
import { patchKeyedList, skeletonRowsHtml, sortableHeaderHtml, wireSortButtons } from "../components/table.js";
import { emptyStateHtml, errorStateHtml } from "../components/empty.js";
import { showToast } from "../components/toast.js";

const PHONE_SORT_ITEMS = [
  { value: "post_date", label: "Date" },
  { value: "name", label: "Name" },
  { value: "company", label: "Company" },
  { value: "offer_count", label: "Offers" },
];

export function renderStudents(root) {
  const defaults = { sort: "post_date", dir: "desc", limit: 25 };
  let state = readState(window.location.search, defaults);
  let meta = { batches: [], branches: [], companies: [], offer_types: [] };
  let filterCleanup = null;
  let offPhoneSort = null;
  let activeCtrl = null;
  let hasLoadedOnce = false;
  let lastSortKey = "";
  const trSigMap = new Map();
  const listSigMap = new Map();

  root.className = "container page-main has-mobile-fab";
  root.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Students</h1>
      <p class="caveat-line">Expected compensation is a company and role-level estimate, not each student's actual offer.</p>
      <p class="print-only-meta" id="st-print-meta"></p>
    </div>
    <div id="st-filters"></div>
    <p id="st-count" class="students-count-line muted num" aria-live="polite" hidden></p>
    <div id="st-results" aria-live="polite"></div>
    <div id="st-pages"></div>
  `;

  function renderFilterControls() {
    if (filterCleanup) filterCleanup();
    const printHref = buildHref("/print", state, defaults);
    const actionsHtml = `
      <button type="button" class="btn btn-sm" data-action="copy-link">Copy link</button>
      <button type="button" class="btn btn-sm" data-action="export-csv">Export CSV</button>
      <a class="btn btn-sm" href="${printHref}">Print placed students</a>
    `;
    filterCleanup = renderFilterBar(root.querySelector("#st-filters"), {
      state,
      meta,
      fields: { search: true, batch: true, branch: true, company: true, offerType: true, multiOnly: true },
      actionsHtml,
      onChange: (patch) => { state = patchState(state, patch, defaults); renderFilterControls(); loadList(); },
      onClear: () => {
        state = patchState(state, { q: "", batch: "", branch: "", company: "", offer_type: "", multi_only: false }, defaults);
        renderFilterControls();
        loadList();
      },
    });
    const copyBtn = root.querySelector('[data-action="copy-link"]');
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(window.location.href); showToast("Link copied"); }
        catch { showToast("Copy the URL from your address bar"); }
      });
    }
    const csvBtn = root.querySelector('[data-action="export-csv"]');
    if (csvBtn) {
      csvBtn.addEventListener("click", async () => {
        try {
          const { blob, disposition } = await getBlob("/api/students.csv", {
            q: state.q, batch: state.batch, branch: state.branch,
            company: state.company, offer_type: state.offer_type,
            multi_only: state.multi_only ? "1" : "", sort: state.sort, dir: state.dir,
          });
          const match = disposition.match(/filename="([^"]+)"/i);
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = match ? match[1] : "placement-students.csv";
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
        } catch (err) {
          showToast(err.detail || "Export failed");
        }
      });
    }
  }

  function renderLoading() {
    const resEl = root.querySelector("#st-results");
    if (hasLoadedOnce) {
      resEl.classList.add("is-busy");
      resEl.setAttribute("aria-busy", "true");
      return;
    }
    resEl.setAttribute("aria-busy", "true");
    const skRows = Array.from({ length: 8 }, () => `<div class="students-skeleton-row" aria-hidden="true"><span class="skeleton-line" style="width:65%"></span><span class="skeleton-line" style="width:85%"></span></div>`).join("");
    resEl.innerHTML = `
      <div class="students-table-only table-wrap"><table class="data-table"><tbody>${skeletonRowsHtml(10, 8)}</tbody></table></div>
      <div class="students-list-only"><div class="students-plain-list">${skRows}</div></div>`;
  }

  function renderRows(data) {
    const resEl = root.querySelector("#st-results");
    resEl.classList.remove("is-busy");
    resEl.setAttribute("aria-busy", "false");
    hasLoadedOnce = true;

    const printMeta = root.querySelector("#st-print-meta");
    if (printMeta) printMeta.textContent = `Filters: ${formatActiveFilters(state)} | Printed: ${formatDate(new Date().toISOString().slice(0, 10))}`;

    const countEl = root.querySelector("#st-count");
    const items = data.items || [];
    if (items.length === 0) {
      if (countEl) { countEl.hidden = true; countEl.textContent = ""; }
      const msg = state.q ? `No students match "${state.q}". Clear filters to see all placed students.` : "No students match the selected filters.";
      resEl.innerHTML = emptyStateHtml({ title: "Nothing matches", message: msg, actionLabel: "Clear filters", actionId: "clear" });
      resEl.querySelector('[data-empty-action="clear"]')?.addEventListener("click", () => {
        state = patchState(state, { q: "", batch: "", branch: "", company: "", offer_type: "", multi_only: false }, defaults);
        renderFilterControls();
        loadList();
      });
      root.querySelector("#st-pages").innerHTML = "";
      return;
    }

    if (countEl) {
      const stuCount = Number(data.total_students ?? data.total ?? items.length);
      const offCount = Number(data.total_offers ?? stuCount);
      countEl.textContent = `${stuCount} ${stuCount === 1 ? "student" : "students"}, ${offCount} ${offCount === 1 ? "offer" : "offers"}`;
      countEl.hidden = false;
    }

    const head = `<tr>
      <th>Enrollment No</th>
      ${sortableHeaderHtml({ key: "name", label: "Name", currentSort: state.sort, currentDir: state.dir })}
      <th>Branch</th>
      <th>Batch</th>
      ${sortableHeaderHtml({ key: "company", label: "Company", currentSort: state.sort, currentDir: state.dir })}
      <th>Role</th>
      <th class="col-num">Comp. (est.)</th>
      <th>Confidence</th>
      ${sortableHeaderHtml({ key: "post_date", label: "Post Date", currentSort: state.sort, currentDir: state.dir })}
      ${sortableHeaderHtml({ key: "offer_count", label: "Offers", currentSort: state.sort, currentDir: state.dir, align: "right" })}
    </tr>`;

    const trHtml = (s) => {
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
    };

    const plainRowHtml = (s) => {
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
    };

    const dirLabel = state.dir === "asc" ? "↑" : "↓";
    const sortKey = `${state.sort}|${state.dir}`;
    if (!resEl.querySelector("[data-st-shell]")) {
      if (offPhoneSort) { offPhoneSort(); offPhoneSort = null; }
      trSigMap.clear();
      listSigMap.clear();
      lastSortKey = "";
      resEl.innerHTML = `<div data-st-shell="1">
        <div class="students-table-only table-wrap"><table class="data-table"><thead id="st-thead"></thead><tbody id="st-tbody"></tbody></table></div>
        <div class="students-list-only"><div id="st-phone-sort"></div><div class="students-plain-list" id="st-plain-list"></div></div>
      </div>`;
    }

    if (sortKey !== lastSortKey) {
      lastSortKey = sortKey;
      const thead = resEl.querySelector("#st-thead");
      thead.innerHTML = head;
      wireSortButtons(thead, state.sort, state.dir, (sort, dir) => {
        state = patchState(state, { sort, dir, page: 1 }, defaults);
        loadList();
      });
      if (offPhoneSort) { offPhoneSort(); offPhoneSort = null; }
      const pSort = resEl.querySelector("#st-phone-sort");
      pSort.innerHTML = `<div class="students-phone-sort no-print">
        ${pillGroupHtml({ name: "sort", label: "Sort", items: PHONE_SORT_ITEMS, selected: state.sort, hideAll: true, allowDeselect: false })}
        <button type="button" class="chip-btn" data-phone-dir aria-label="Sort direction: ${state.dir === "asc" ? "ascending" : "descending"}">${dirLabel}</button>
      </div>`;
      offPhoneSort = wirePillGroups(pSort, (_name, val) => {
        const nextDir = val === "name" || val === "company" ? "asc" : "desc";
        state = patchState(state, { sort: val, dir: nextDir, page: 1 }, defaults);
        loadList();
      });
    }

    patchKeyedList(resEl.querySelector("#st-tbody"), items, (s) => s.student_key, trHtml, trSigMap, "data-student-key", "tbody");
    patchKeyedList(resEl.querySelector("#st-plain-list"), items, (s) => s.student_key, plainRowHtml, listSigMap, "data-student-key", "div");

    renderPagination(root.querySelector("#st-pages"), {
      total: data.total,
      page: state.page,
      limit: state.limit,
      onPage: (page) => { state = patchState(state, { page }, defaults); loadList(); },
      onLimit: (limit) => { state = patchState(state, { limit, page: 1 }, defaults); loadList(); },
    });
  }

  async function loadList() {
    if (activeCtrl) activeCtrl.abort();
    activeCtrl = new AbortController();
    renderLoading();
    try {
      const data = await getJson("/api/students", {
        q: state.q, batch: state.batch, branch: state.branch, company: state.company,
        offer_type: state.offer_type, multi_only: state.multi_only ? "1" : "",
        sort: state.sort, dir: state.dir, limit: state.limit, offset: (state.page - 1) * state.limit,
      }, activeCtrl.signal);
      renderRows(data);
    } catch (err) {
      if (err?.name === "AbortError") return;
      const resEl = root.querySelector("#st-results");
      resEl.classList.remove("is-busy");
      resEl.setAttribute("aria-busy", "false");
      resEl.innerHTML = errorStateHtml({ message: err.detail || "Unable to load students.", retryId: "students" });
      resEl.querySelector("[data-retry]")?.addEventListener("click", () => loadList());
    }
  }

  const resultsEl = root.querySelector("#st-results");
  resultsEl.addEventListener("click", (e) => {
    if (e.target.closest("[data-phone-dir]")) {
      state = patchState(state, { dir: state.dir === "asc" ? "desc" : "asc", page: 1 }, defaults);
      loadList();
      return;
    }
    const row = e.target.closest("[data-student-key]");
    if (row) {
      const trigger = e.target.closest("[data-open-student]") || row;
      openStudentDialog(row.getAttribute("data-student-key"), trigger);
    }
  });
  resultsEl.addEventListener("keydown", (e) => {
    const row = e.target.closest("tr[data-student-key]");
    if (!row) return;
    const isActivate = e.key === "Enter" || e.key === " " || e.code === "Enter" || e.code === "Space";
    if (isActivate && !e.target.closest("a, button")) {
      e.preventDefault();
      openStudentDialog(row.getAttribute("data-student-key"), row);
    }
  });

  renderFilterControls();
  loadList();
  getJson("/api/meta").then((m) => {
    meta = m;
    renderFilterControls();
  }).catch(() => { /* render with empty dropdowns */ });

  return () => {
    if (activeCtrl) activeCtrl.abort();
    if (filterCleanup) filterCleanup();
    if (offPhoneSort) offPhoneSort();
  };
}
