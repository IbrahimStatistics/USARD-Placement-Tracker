import { getJson } from "../api.js";
import { escapeHtml, formatDash, formatDate } from "../format.js";
import { patchState, readState } from "../state.js";
import { renderFilterBar } from "../components/filterbar.js";
import { openStudentDialog } from "../components/dialog.js";
import { renderPagination } from "../components/pagination.js";
import { pillGroupHtml, wirePillGroups } from "../components/pills.js";
import { renderMatrixTable, skeletonCardsHtml } from "../components/table.js";
import { emptyStateHtml, errorStateHtml } from "../components/empty.js";

const SORT_ITEMS = [
  { value: "offers_count", label: "Offers" },
  { value: "students_count", label: "Students" },
  { value: "latest_post_date", label: "Latest date" },
  { value: "company", label: "Name" },
];

export function renderCompanies(root) {
  const defaults = { sort: "offers_count", dir: "desc", limit: 25 };
  let state = readState(window.location.search, defaults);
  let meta = { batches: [] };
  let filterCleanup = null;
  let offSortPills = null;
  let activeCtrl = null;

  root.className = "container page-main has-mobile-fab";
  root.innerHTML = `
    <div class="page-header"><h1 class="page-title">Companies</h1></div>
    <div id="co-filters"></div>
    <div class="company-sort-bar" id="co-sort-bar"></div>
    <section id="co-drill-host"></section>
    <div id="co-results" aria-live="polite"></div>
    <div id="co-pages"></div>
    <section class="panel" id="co-matrix"></section>
  `;

  function renderFilterControls() {
    if (filterCleanup) filterCleanup();
    filterCleanup = renderFilterBar(root.querySelector("#co-filters"), {
      state: { ...state, company: "" },
      meta,
      fields: { search: true, searchPlaceholder: "Search company name", batch: true },
      actionsHtml: `<button type="button" class="chip-btn" data-action="show-all" aria-pressed="${state.limit === 100 ? "true" : "false"}">Show up to 100</button>`,
      onChange: (patch) => { state = patchState(state, patch, defaults); renderFilterControls(); loadList(); loadMatrix(); },
      onClear: () => { state = patchState(state, { q: "", batch: "", company: "" }, defaults); renderFilterControls(); loadList(); loadMatrix(); },
    });
    const showAllBtn = root.querySelector('[data-action="show-all"]');
    if (showAllBtn) {
      showAllBtn.addEventListener("click", () => {
        state = patchState(state, { limit: state.limit === 100 ? 25 : 100, page: 1 }, defaults);
        renderFilterControls();
        loadList();
      });
    }
  }

  function renderSortBar() {
    if (offSortPills) offSortPills();
    const host = root.querySelector("#co-sort-bar");
    host.innerHTML = [
      pillGroupHtml({ name: "sort", label: "Sort", items: SORT_ITEMS, selected: state.sort, hideAll: true, allowDeselect: false }),
      pillGroupHtml({ name: "dir", label: "Order", items: [{ value: "desc", label: "Descending" }, { value: "asc", label: "Ascending" }], selected: state.dir, hideAll: true, allowDeselect: false }),
    ].join("");
    offSortPills = wirePillGroups(host, (name, val) => {
      if (name === "sort") {
        const nextDir = val === "company" ? "asc" : "desc";
        state = patchState(state, { sort: val, dir: nextDir, page: 1 }, defaults);
      } else {
        state = patchState(state, { dir: val, page: 1 }, defaults);
      }
      renderSortBar();
      loadList();
    });
  }

  async function renderDrilldown(companyName, onAfterClose = null) {
    const host = root.querySelector("#co-drill-host");
    if (!companyName) { host.innerHTML = ""; return; }

    host.innerHTML = `<div class="expand-panel" role="region" aria-label="Students placed at ${escapeHtml(companyName)}">
      <div class="panel-head" style="margin-bottom:0">
        <h2 class="section-title">${escapeHtml(companyName)}</h2>
        <div class="filter-actions">
          <a class="btn btn-sm" href="/students?company=${encodeURIComponent(companyName)}">Open in Students</a>
          <button type="button" class="btn btn-sm" data-close-drill>Close</button>
        </div>
      </div>
      <div id="co-drill-body"><p class="muted">Loading students placed at ${escapeHtml(companyName)}…</p></div>
    </div>`;
    host.querySelector("[data-close-drill]").addEventListener("click", () => {
      state = patchState(state, { company: "" }, defaults);
      host.innerHTML = "";
      if (typeof onAfterClose === "function") onAfterClose();
    });

    const inner = host.querySelector("#co-drill-body");
    try {
      const data = await getJson("/api/students", { company: companyName, limit: 25 });
      const rows = (data.items || []).map((s) => `<tr>
        <td><button type="button" class="link-btn" data-open-student="${escapeHtml(s.student_key)}">${escapeHtml(s.name)}</button></td>
        <td class="num">${formatDash(s.enrollment_no)}</td>
        <td>${formatDash(s.role)}</td>
        <td class="col-num">${formatDash(s.compensation_raw)}</td>
        <td class="num">${formatDash(formatDate(s.post_date, s.date_is_approximate))}</td>
      </tr>`).join("");
      inner.innerHTML = `
        <div class="table-wrap"><table class="data-table">
          <thead><tr><th>Name</th><th>Enrollment</th><th>Role</th><th class="col-num">Comp. (est.)</th><th>Post Date</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="5" class="muted">No students found.</td></tr>'}</tbody>
        </table></div>
        <p style="margin-top:var(--space-2)"><a href="/students?company=${encodeURIComponent(companyName)}">View all ${data.total} student(s) placed at ${escapeHtml(companyName)}</a></p>`;
      for (const btn of inner.querySelectorAll("[data-open-student]")) {
        btn.addEventListener("click", () => openStudentDialog(btn.getAttribute("data-open-student"), btn));
      }
    } catch (err) {
      inner.innerHTML = `<p class="muted">${escapeHtml(err.detail || "Unable to load company students.")}</p>`;
    }
  }

  function roleChipsHtml(roles) {
    if (!Array.isArray(roles) || roles.length === 0) return `<span class="muted" style="font-size:var(--text-xs)">Role not stated</span>`;
    const visible = roles.slice(0, 2).map((r) => `<span class="pill">${escapeHtml(r)}</span>`).join("");
    const extra = roles.length > 2 ? `<span class="pill num">+${roles.length - 2}</span>` : "";
    return `${visible}${extra}`;
  }

  function renderTiles(data) {
    const resEl = root.querySelector("#co-results");
    const items = data.items || [];
    if (items.length === 0) {
      resEl.innerHTML = emptyStateHtml({ title: "Nothing matches", message: "No companies match your filters." });
      root.querySelector("#co-pages").innerHTML = "";
      return;
    }

    const tiles = items.map((c) => {
      const active = Boolean(state.company && state.company.toLowerCase() === c.company.toLowerCase());
      const batchChips = (c.batches || []).map((b) => `<a class="badge" href="/students?batch=${encodeURIComponent(b)}">${escapeHtml(b)}</a>`).join("");
      const latest = formatDate(c.latest_post_date);
      const stuLabel = c.students_count === 1 ? "student" : "students";
      return `<article class="company-tile${active ? " is-selected" : ""}" role="button" tabindex="0" data-select-company="${escapeHtml(c.company)}" aria-expanded="${active ? "true" : "false"}">
        <h2 class="company-tile-title" title="${escapeHtml(c.company)}">${escapeHtml(c.company)}</h2>
        <div class="company-tile-counts">
          <div class="company-tile-offers"><span class="company-tile-num num">${c.offers_count}</span><span class="muted" style="font-size:var(--text-sm)">offers</span></div>
          <div class="text-2 num" style="font-size:var(--text-sm)">${c.students_count} ${stuLabel}</div>
        </div>
        <div class="chip-list">${roleChipsHtml(c.roles)}</div>
        <div class="chip-list">${batchChips || '<span class="muted">—</span>'}</div>
        <div class="company-tile-foot num">${latest ? escapeHtml(latest) : "—"}</div>
      </article>`;
    }).join("");

    resEl.innerHTML = `<div class="company-tiles-grid">${tiles}</div>`;

    for (const tile of resEl.querySelectorAll("[data-select-company]")) {
      const toggle = () => {
        const name = tile.getAttribute("data-select-company");
        const next = state.company && state.company.toLowerCase() === name.toLowerCase() ? "" : name;
        state = patchState(state, { company: next }, defaults);
        renderDrilldown(next, () => renderTiles(data));
        renderTiles(data);
      };
      tile.addEventListener("click", (e) => {
        if (e.target.closest("a")) return;
        toggle();
      });
      tile.addEventListener("keydown", (e) => {
        if ((e.key === "Enter" || e.key === " ") && !e.target.closest("a")) {
          e.preventDefault();
          toggle();
        }
      });
    }

    renderPagination(root.querySelector("#co-pages"), {
      total: data.total, page: state.page, limit: state.limit,
      onPage: (page) => { state = patchState(state, { page }, defaults); loadList(); },
      onLimit: (limit) => { state = patchState(state, { limit, page: 1 }, defaults); loadList(); },
    });
  }

  async function loadList() {
    if (activeCtrl) activeCtrl.abort();
    activeCtrl = new AbortController();
    root.querySelector("#co-results").innerHTML = `<div class="company-tiles-grid">${skeletonCardsHtml(6)}</div>`;
    try {
      const data = await getJson("/api/companies", {
        q: state.q, batch: state.batch, sort: state.sort, dir: state.dir,
        limit: state.limit, offset: (state.page - 1) * state.limit,
      }, activeCtrl.signal);
      renderTiles(data);
    } catch (err) {
      if (err?.name === "AbortError") return;
      root.querySelector("#co-results").innerHTML = errorStateHtml({ message: err.detail || "Failed to load companies." });
      root.querySelector("[data-retry]")?.addEventListener("click", () => loadList());
    }
  }

  async function loadMatrix() {
    try {
      const data = await getJson("/api/breakdown", { batch: state.batch });
      root.querySelector("#co-matrix").innerHTML = `<div class="panel-head"><h2 class="section-title">Branch by batch (students placed)</h2></div>${renderMatrixTable({ items: data.items, mode: "students", caption: "Distinct students placed by branch and batch" })}`;
    } catch (err) {
      root.querySelector("#co-matrix").innerHTML = errorStateHtml({ message: err.detail || "Failed to load breakdown." });
    }
  }

  (async () => {
    try { meta = await getJson("/api/meta"); } catch { /* ignore */ }
    renderFilterControls();
    renderSortBar();
    loadList();
    loadMatrix();
    if (state.company) renderDrilldown(state.company, () => loadList());
  })();

  return () => {
    if (activeCtrl) activeCtrl.abort();
    if (filterCleanup) filterCleanup();
    if (offSortPills) offSortPills();
  };
}
