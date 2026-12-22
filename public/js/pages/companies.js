import { getJson } from "../api.js";
import { escapeHtml, formatDash, formatDate } from "../format.js";
import { patchState, readState } from "../state.js";
import { renderFilterBar } from "../components/filterbar.js";
import { openDialog, openStudentDialog } from "../components/dialog.js";
import { renderPagination } from "../components/pagination.js";
import { renderMatrixTable, skeletonRowsHtml, sortableHeaderHtml, wireSortButtons } from "../components/table.js";
import { emptyStateHtml, errorStateHtml } from "../components/empty.js";

export function renderCompanies(root) {
  const defaults = { sort: "offers_count", dir: "desc", limit: 25 };
  let state = readState(window.location.search, defaults);
  let meta = { batches: [] };
  let filterCleanup = null;
  let activeCtrl = null;

  root.className = "container page-main has-mobile-fab";
  root.innerHTML = `
    <div class="page-header"><h1 class="page-title">Companies</h1></div>
    <div id="co-filters"></div>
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
      actionsHtml: `<button type="button" class="pill pill-btn" data-action="show-all" aria-pressed="${state.limit === 100 ? "true" : "false"}">Show up to 100</button>`,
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

  async function renderDrilldown(companyName) {
    const host = root.querySelector("#co-drill-host");
    if (!companyName) { host.innerHTML = ""; return; }
    const isPhone = window.innerWidth < 640;

    const inner = document.createElement("div");
    inner.innerHTML = `<p class="muted">Loading students placed at ${escapeHtml(companyName)}…</p>`;
    const closeFn = () => {
      state = patchState(state, { company: "" }, defaults);
      host.innerHTML = "";
    };

    if (isPhone) {
      openDialog({ title: companyName, contentEl: inner, onClose: closeFn });
    } else {
      host.innerHTML = `<div class="expand-panel">
        <div class="panel-head" style="margin-bottom:0">
          <h2 class="section-title">${escapeHtml(companyName)}</h2>
          <div class="filter-actions">
            <a class="btn btn-sm" href="/students?company=${encodeURIComponent(companyName)}">Open in Students</a>
            <button type="button" class="btn btn-sm" data-close-drill>Close</button>
          </div>
        </div>
        <div id="co-drill-body"></div>
      </div>`;
      host.querySelector("[data-close-drill]").addEventListener("click", closeFn);
      host.querySelector("#co-drill-body").appendChild(inner);
    }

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

  function renderRows(data) {
    const resEl = root.querySelector("#co-results");
    const items = data.items || [];
    if (items.length === 0) {
      resEl.innerHTML = emptyStateHtml({ title: "Nothing matches", message: "No companies match your filters." });
      root.querySelector("#co-pages").innerHTML = "";
      return;
    }

    const head = `<tr>
      ${sortableHeaderHtml({ key: "company", label: "Company", currentSort: state.sort, currentDir: state.dir })}
      ${sortableHeaderHtml({ key: "offers_count", label: "Offers", currentSort: state.sort, currentDir: state.dir, align: "right" })}
      ${sortableHeaderHtml({ key: "students_count", label: "Students", currentSort: state.sort, currentDir: state.dir, align: "right" })}
      <th class="col-num">Roles</th>
      <th>Batches</th>
      <th>First post</th>
      ${sortableHeaderHtml({ key: "latest_post_date", label: "Latest post", currentSort: state.sort, currentDir: state.dir })}
      <th>Placed</th>
    </tr>`;

    const trs = items.map((c) => {
      const chips = (c.batches || []).map((b) => `<a class="badge" href="/students?batch=${encodeURIComponent(b)}">${escapeHtml(b)}</a>`).join(" ");
      const active = state.company && state.company.toLowerCase() === c.company.toLowerCase();
      return `<tr>
        <td><a href="/students?company=${encodeURIComponent(c.company)}"><strong>${escapeHtml(c.company)}</strong></a></td>
        <td class="col-num">${c.offers_count}</td>
        <td class="col-num">${c.students_count}</td>
        <td class="col-num">${c.roles_count}</td>
        <td><div class="chip-list">${chips || '<span class="muted">—</span>'}</div></td>
        <td class="num">${formatDash(formatDate(c.first_post_date))}</td>
        <td class="num">${formatDash(formatDate(c.latest_post_date))}</td>
        <td><button type="button" class="btn btn-sm" data-select-company="${escapeHtml(c.company)}" aria-expanded="${active ? "true" : "false"}">${active ? "Hide" : "Show"}</button></td>
      </tr>`;
    }).join("");

    const cards = items.map((c) => {
      const chips = (c.batches || []).map((b) => `<a class="badge" href="/students?batch=${encodeURIComponent(b)}">${escapeHtml(b)}</a>`).join(" ");
      return `<article class="record-card">
        <div class="record-card-top">
          <a href="/students?company=${encodeURIComponent(c.company)}"><strong>${escapeHtml(c.company)}</strong></a>
          <button type="button" class="btn btn-sm" data-select-company="${escapeHtml(c.company)}">Students</button>
        </div>
        <div class="record-card-meta num">${c.offers_count} offers · ${c.students_count} students · ${c.roles_count} roles</div>
        <div class="chip-list">${chips}</div>
        <div class="record-card-meta num">First: ${escapeHtml(formatDate(c.first_post_date) || "—")} · Latest: ${escapeHtml(formatDate(c.latest_post_date) || "—")}</div>
      </article>`;
    }).join("");

    resEl.innerHTML = `
      <div class="desktop-table-only table-wrap"><table class="data-table"><thead>${head}</thead><tbody>${trs}</tbody></table></div>
      <div class="mobile-cards-only">${cards}</div>`;

    wireSortButtons(resEl, state.sort, state.dir, (sort, dir) => {
      state = patchState(state, { sort, dir, page: 1 }, defaults);
      loadList();
    });

    for (const btn of resEl.querySelectorAll("[data-select-company]")) {
      btn.addEventListener("click", () => {
        const name = btn.getAttribute("data-select-company");
        const next = state.company === name ? "" : name;
        state = patchState(state, { company: next }, defaults);
        renderDrilldown(next);
        renderRows(data);
      });
    }

    renderPagination(root.querySelector("#co-pages"), {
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
    root.querySelector("#co-results").innerHTML = `<div class="desktop-table-only table-wrap"><table class="data-table"><tbody>${skeletonRowsHtml(8, 6)}</tbody></table></div>`;
    try {
      const data = await getJson("/api/companies", {
        q: state.q, batch: state.batch, sort: state.sort, dir: state.dir,
        limit: state.limit, offset: (state.page - 1) * state.limit,
      }, activeCtrl.signal);
      renderRows(data);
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
    loadList();
    loadMatrix();
    if (state.company) renderDrilldown(state.company);
  })();

  return () => {
    if (activeCtrl) activeCtrl.abort();
    if (filterCleanup) filterCleanup();
  };
}
