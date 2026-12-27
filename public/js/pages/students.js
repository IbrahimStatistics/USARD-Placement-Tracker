import { getBlob, getJson, peekGet } from "../api.js";
import { formatActiveFilters, formatDate, formatNumber, formatScopeLine } from "../format.js";
import { CURRENT_BATCH, buildHref, patchState, readState } from "../state.js";
import { metaSignature, renderFilterBar } from "../components/filterbar.js";
import { openStudentDialog } from "../components/dialog.js";
import { printTab } from "../components/printdoc.js";
import { renderPagination } from "../components/pagination.js";
import { pillGroupHtml, wirePillGroups } from "../components/pills.js";
import { patchKeyedList, skeletonRowsHtml, sortableHeaderHtml, studentPlainRowHtml, studentTrHtml, wireSortButtons } from "../components/table.js";
import { emptyStateHtml, errorStateHtml } from "../components/empty.js";
import { beginProgress, captureRects, createCountAnimator, fadeIn, finishProgress, playFlip, prefersReducedMotion, resetProgress, staggerList } from "../components/motion.js";
import { showToast } from "../components/toast.js";
import { beginSearchBusy, endSearchBusy } from "../components/searchbusy.js";

const PHONE_SORT_ITEMS = [
  { value: "post_date", label: "Date" },
  { value: "name", label: "Name" },
  { value: "company", label: "Company" },
  { value: "offer_count", label: "Offers" },
];

export function renderStudents(root) {
  const defaults = { batch: CURRENT_BATCH, sort: "post_date", dir: "desc", limit: 25 };
  let state = readState(window.location.search, defaults);
  let meta = peekGet("/api/meta") || { batches: [], branches: [], companies: [], offer_types: [] };
  let metaSig = metaSignature(meta);
  let filterCleanup = null;
  let offPhoneSort = null;
  let activeCtrl = null;
  let hasLoadedOnce = false;
  let lastSortKey = "";
  let prevKeySig = "";
  const trSigMap = new Map();
  const listSigMap = new Map();
  const counts = createCountAnimator();

  root.className = "container page-main has-mobile-fab";
  root.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Students</h1>
      <p class="scope-line muted" id="st-scope"></p>
      <p class="caveat-line">Expected compensation is a company and role-level estimate, not each student's actual offer.</p>
      <p class="print-only-meta" id="st-print-meta"></p>
    </div>
    <div id="st-filters"></div>
    <p id="st-count" class="students-count-line muted num" hidden><span class="sr-only" aria-live="polite" data-st-count-sr></span><span aria-hidden="true"><span data-cnt-s></span> <span data-cnt-sw></span>, <span data-cnt-o></span> <span data-cnt-ow></span></span></p>
    <div id="st-results" aria-live="polite"></div>
    <div id="st-pages"></div>
  `;

  function renderFilterControls() {
    const scopeEl = root.querySelector("#st-scope");
    if (scopeEl) scopeEl.textContent = formatScopeLine(state);
    if (filterCleanup) filterCleanup();
    const actionsHtml = `
      <button type="button" class="btn btn-sm" data-action="copy-link">Copy link</button>
      <button type="button" class="btn btn-sm" data-action="export-csv">Export CSV</button>
      <button type="button" class="btn btn-sm" data-action="print-view">Print</button>
    `;
    filterCleanup = renderFilterBar(root.querySelector("#st-filters"), {
      state,
      meta,
      defaults,
      fields: { search: true, batch: true, branch: true, company: true, offerType: true, multiOnly: true },
      actionsHtml,
      onChange: (patch) => {
        const qOnly = Object.keys(patch).length === 1 && "q" in patch;
        state = patchState(state, patch, defaults);
        if (!qOnly) renderFilterControls();
        loadList();
      },
      onClear: () => {
        state = patchState(state, { q: "", batch: CURRENT_BATCH, branch: "", company: "", offer_type: "", multi_only: false }, defaults);
        renderFilterControls();
        loadList();
      },
      onAction: (name, btn) => {
        if (name === "print-view") printTab(btn);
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
      <div class="students-table-only table-wrap"><table class="data-table"><thead><tr><th>Enrollment No</th><th>Name</th><th>Branch</th><th>Batch</th><th>Company</th><th>Role</th><th class="col-num">Comp. (est.)</th><th>Confidence</th><th>Post Date</th><th class="col-num">Offers</th></tr></thead><tbody>${skeletonRowsHtml(10, 8)}</tbody></table></div>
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
      if (countEl) { countEl.hidden = true; countEl.querySelector("[data-st-count-sr]").textContent = ""; }
      const msg = state.q ? `No students match "${state.q}". Clear filters to see all placed students.` : "No students match the selected filters.";
      resEl.innerHTML = emptyStateHtml({ title: "Nothing matches", message: msg, actionLabel: "Clear filters", actionId: "clear" });
      resEl.querySelector('[data-empty-action="clear"]')?.addEventListener("click", () => {
        state = patchState(state, { q: "", batch: CURRENT_BATCH, branch: "", company: "", offer_type: "", multi_only: false }, defaults);
        renderFilterControls();
        loadList();
      });
      root.querySelector("#st-pages").innerHTML = "";
      return;
    }

    if (countEl) {
      const stuCount = Number(data.total_students ?? data.total ?? items.length);
      const offCount = Number(data.total_offers ?? stuCount);
      const sw = stuCount === 1 ? "student" : "students";
      const ow = offCount === 1 ? "offer" : "offers";
      countEl.querySelector("[data-st-count-sr]").textContent = `${formatNumber(stuCount)} ${sw}, ${formatNumber(offCount)} ${ow}`;
      countEl.querySelector("[data-cnt-sw]").textContent = sw;
      countEl.querySelector("[data-cnt-ow]").textContent = ow;
      countEl.hidden = false;
      counts.animate(countEl.querySelector("[data-cnt-s]"), "stu", stuCount, formatNumber);
      counts.animate(countEl.querySelector("[data-cnt-o]"), "off", offCount, formatNumber);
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

    const tbody = resEl.querySelector("#st-tbody");
    const beforeRows = captureRects(tbody, "tr[data-student-key]", "data-student-key");
    patchKeyedList(tbody, items, (s) => s.student_key, studentTrHtml, trSigMap, "data-student-key", "tbody");
    playFlip(tbody, "tr[data-student-key]", beforeRows, "data-student-key");
    patchKeyedList(resEl.querySelector("#st-plain-list"), items, (s) => s.student_key, studentPlainRowHtml, listSigMap, "data-student-key", "div");

    const scrollToResults = () => resEl.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    renderPagination(root.querySelector("#st-pages"), {
      total: data.total,
      page: state.page,
      limit: state.limit,
      onPage: (page) => { state = patchState(state, { page }, defaults); loadList(); scrollToResults(); },
      onLimit: (limit) => { state = patchState(state, { limit, page: 1 }, defaults); loadList(); scrollToResults(); },
    });
  }

  async function loadList() {
    if (activeCtrl) activeCtrl.abort();
    activeCtrl = new AbortController();
    const { signal } = activeCtrl;
    const isFilterReload = hasLoadedOnce;
    const resEl = root.querySelector("#st-results");
    const countEl = root.querySelector("#st-count");
    const isSearch = Boolean(state.q);
    renderLoading();
    if (isFilterReload) beginProgress();
    if (isSearch) beginSearchBusy();
    try {
      const data = await getJson("/api/students", {
        q: state.q, batch: state.batch, branch: state.branch, company: state.company,
        offer_type: state.offer_type, multi_only: state.multi_only ? "1" : "",
        sort: state.sort, dir: state.dir, limit: state.limit, offset: (state.page - 1) * state.limit,
      }, signal);
      if (signal.aborted) return;
      const nextSig = (data.items || []).map((s) => s.student_key).join("|");
      const unchanged = isFilterReload && nextSig === prevKeySig;
      prevKeySig = nextSig;
      renderRows(data);
      if (!unchanged) {
        fadeIn(resEl);
        if (!countEl.hidden) fadeIn(countEl);
        staggerList(resEl, "#st-tbody tr");
        staggerList(resEl, "#st-plain-list .students-plain-row");
      }
    } catch (err) {
      if (err?.name === "AbortError") return;
      resEl.classList.remove("is-busy");
      resEl.setAttribute("aria-busy", "false");
      resEl.innerHTML = errorStateHtml({ message: err.detail || "Unable to load students.", retryId: "students" });
      resEl.querySelector("[data-retry]")?.addEventListener("click", () => loadList());
    } finally {
      if (isFilterReload) finishProgress();
      if (isSearch) endSearchBusy();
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
    const sig = metaSignature(m);
    if (sig === metaSig) return;
    meta = m;
    metaSig = sig;
    renderFilterControls();
  }).catch(() => { /* render with empty dropdowns */ });

  return () => {
    counts.cancelAll();
    resetProgress();
    if (activeCtrl) activeCtrl.abort();
    if (filterCleanup) filterCleanup();
    if (offPhoneSort) offPhoneSort();
  };
}
