import { getJson } from "../api.js";
import { escapeHtml, formatActiveFilters, formatDash, formatDate, formatDateTimeAsDate, formatLpa, formatNumber, formatPercent } from "../format.js";
import { buildHref, patchState, readState } from "../state.js";
import { renderFilterBar } from "../components/filterbar.js";
import { openStudentDialog } from "../components/dialog.js";
import { renderMatrixTable, skeletonCardsHtml } from "../components/table.js";
import { errorStateHtml } from "../components/empty.js";
import { renderAllCharts } from "../charts/charts.js";

export function renderOverview(root) {
  const defaults = { sort: "post_date", dir: "desc", limit: 25 };
  let state = readState(window.location.search, defaults);
  let rankingLimit = 10;
  let rankingMode = "10";
  let rankingView = "list";
  let latestMeta = { batches: [], branches: [] };
  let latestBatchCount = null;
  let filterCleanup = null;
  let aborted = false;
  let dataCtrl = null;
  let rankCtrl = null;
  let chartRaf = 0;
  const metaCtrl = new AbortController();

  root.className = "container page-main has-mobile-fab";
  root.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Overview</h1>
      <p class="freshness-line" id="ov-freshness">Loading freshness…</p>
      <p class="print-only-meta" id="ov-print-meta"></p>
    </div>
    <div id="ov-filters"></div>
    <section class="panel" id="ov-kpis" aria-label="Headline figures">${skeletonCardsHtml(2)}</section>
    <section class="panel" id="ov-packages" aria-label="Package figures">${skeletonCardsHtml(2)}</section>
    <section class="panel" id="ov-ranking" aria-label="Company ranking"></section>
    <section class="panel" id="ov-batches" aria-label="Offers by batch"></section>
    <section class="panel" id="ov-grid-students" aria-label="Branch by batch students"></section>
    <section class="panel" id="ov-grid-percent" aria-label="Branch by batch placement percentage"></section>
    <section class="panel" id="ov-charts" aria-label="Charts"></section>
    <section class="panel" id="ov-recent" aria-label="Recent offers"></section>
  `;

  function updatePrintMeta() {
    const el = root.querySelector("#ov-print-meta");
    if (el) el.textContent = `Filters: ${formatActiveFilters(state)} | Printed: ${formatDate(new Date().toISOString().slice(0, 10))}`;
  }

  function renderKpis(stats) {
    const freshness = root.querySelector("#ov-freshness");
    const lastDate = formatDateTimeAsDate(stats.last_updated);
    freshness.textContent = lastDate ? `Data last updated ${lastDate}` : "Data not yet loaded";

    const shareVal = stats.placement_share_available ? formatPercent(stats.placement_share_percentage) : "—";
    const shareNote = stats.placement_share_available
      ? `Roster size ${formatNumber(stats.roster_size)}`
      : state.branch ? "Not available for a single branch" : "Roster size not configured";

    root.querySelector("#ov-kpis").innerHTML = `<div class="kpi-grid">
      <div class="kpi-item"><span class="kpi-label">Offers</span><span class="kpi-value num">${formatNumber(stats.total_offers)}</span><span class="kpi-note">Total placement rows</span></div>
      <div class="kpi-item"><span class="kpi-label">Students placed</span><span class="kpi-value num">${formatNumber(stats.total_placed_students)}</span><span class="kpi-note">Distinct people placed</span></div>
      <div class="kpi-item"><span class="kpi-label">Companies</span><span class="kpi-value num">${formatNumber(stats.total_companies)}</span><span class="kpi-note">Distinct recruiters</span></div>
      <div class="kpi-item"><span class="kpi-label">Batches covered</span><span class="kpi-value num" id="ov-batch-count">${latestBatchCount === null ? "—" : latestBatchCount}</span><span class="kpi-note">Batches with recorded offers</span></div>
      <div class="kpi-item"><span class="kpi-label">Multiple offers</span><span class="kpi-value num">${formatNumber(stats.students_with_multiple_offers)}</span><span class="kpi-note">Students with 2+ offers</span></div>
      <div class="kpi-item"><span class="kpi-label">Placement share</span><span class="kpi-value num" ${stats.placement_share_available ? "" : 'title="Roster size not configured"'}>${shareVal}</span><span class="kpi-note">${escapeHtml(shareNote)}</span></div>
    </div>`;
  }

  function renderPackages(stats) {
    const count = stats.verified_compensation_count || 0;
    const head = `<div class="panel-head"><h2 class="section-title">Packages</h2><span class="muted num" style="font-size:var(--text-sm)">${count} verified annual package${count === 1 ? "" : "s"}</span></div>`;
    if (count === 0) {
      root.querySelector("#ov-packages").innerHTML = `${head}<p class="muted">No verified annual packages are available for this selection. Monthly stipends, unknown periods, and flagged rows are excluded.</p>`;
      return;
    }
    root.querySelector("#ov-packages").innerHTML = `${head}
      <div class="pkg-grid">
        <div class="kpi-item"><span class="kpi-label">Average package</span><span class="kpi-value num">${formatLpa(stats.average_package)}</span><span class="kpi-note">Midpoint mean</span></div>
        <div class="kpi-item"><span class="kpi-label">Median package</span><span class="kpi-value num">${formatLpa(stats.median_package)}</span><span class="kpi-note">Midpoint median</span></div>
        <div class="kpi-item"><span class="kpi-label">Highest package</span><span class="kpi-value kpi-value--accent num">${formatLpa(stats.highest_package)}</span><span class="kpi-note">Upper range bound</span></div>
        <div class="kpi-item"><span class="kpi-label">Lowest package</span><span class="kpi-value num">${formatLpa(stats.lowest_package)}</span><span class="kpi-note">Lower range bound</span></div>
      </div>
      <p class="caveat-line" style="margin-top:var(--space-3)">Covers verified annual packages only. Monthly stipends, unknown periods, and rows flagged for review are excluded.</p>`;
  }

  function renderRankingContent(rows, totalCount) {
    const host = root.querySelector("#ov-ranking");
    const capNote = rankingLimit === 100 && totalCount > 100
      ? `Top 100 of ${totalCount} — <a href="/companies">view all companies</a>`
      : `Showing ${Math.min(rows.length, rankingLimit)} of ${totalCount}`;

    const controls = `<div class="filter-actions no-print">
      <div class="segmented" role="group" aria-label="Company limit">
        ${[10, 50, 100].map((n) => `<button type="button" class="pill pill-btn" data-rank-limit="${n}" aria-pressed="${rankingMode === String(n) ? "true" : "false"}">Top ${n}</button>`).join("")}
        <button type="button" class="pill pill-btn" data-rank-limit="all" aria-pressed="${rankingMode === "all" ? "true" : "false"}">All</button>
      </div>
      <div class="segmented" role="group" aria-label="Company view">
        <button type="button" class="pill pill-btn" data-rank-view="list" aria-pressed="${rankingView === "list" ? "true" : "false"}">List</button>
        <button type="button" class="pill pill-btn" data-rank-view="table" aria-pressed="${rankingView === "table" ? "true" : "false"}">Table</button>
      </div>
    </div>`;

    let body = "";
    if (rows.length === 0) {
      body = `<p class="muted">No companies match this selection.</p>`;
    } else if (rankingView === "list") {
      const maxOffers = Math.max(...rows.map((r) => r.offers_count), 1);
      body = `<ol class="rank-list">${rows.map((c, idx) => {
        const pct = Math.max(2, (c.offers_count / maxOffers) * 100);
        return `<li class="rank-item">
          <span class="muted num">${idx + 1}</span>
          <div><a href="/companies?company=${encodeURIComponent(c.company)}"><strong>${escapeHtml(c.company)}</strong></a>
            <div class="rank-bar-track"><div class="rank-bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
          </div>
          <span class="num">${c.offers_count} <span class="muted">(${c.students_count})</span></span>
        </li>`;
      }).join("")}</ol>`;
    } else {
      body = `<div class="table-wrap"><table class="data-table">
        <thead><tr><th class="col-num">#</th><th>Company</th><th class="col-num">Offers</th><th class="col-num">Students</th><th class="col-num">Roles</th><th>First post</th><th>Latest post</th></tr></thead>
        <tbody>${rows.map((c, idx) => `<tr>
          <td class="col-num">${idx + 1}</td>
          <td><a href="/companies?company=${encodeURIComponent(c.company)}">${escapeHtml(c.company)}</a></td>
          <td class="col-num">${c.offers_count}</td>
          <td class="col-num">${c.students_count}</td>
          <td class="col-num">${c.roles_count}</td>
          <td class="num">${formatDash(formatDate(c.first_post_date))}</td>
          <td class="num">${formatDash(formatDate(c.latest_post_date))}</td>
        </tr>`).join("")}</tbody>
      </table></div>`;
    }

    host.innerHTML = `<div class="panel-head"><h2 class="section-title">Company ranking</h2><span class="muted" style="font-size:var(--text-sm)">${capNote}</span></div>${controls}<div style="margin-top:var(--space-3)">${body}</div>`;
    for (const b of host.querySelectorAll("[data-rank-limit]")) {
      b.addEventListener("click", () => {
        const val = b.getAttribute("data-rank-limit");
        rankingMode = val;
        rankingLimit = val === "all" ? 100 : Number(val);
        loadRankingFromCompanies();
      });
    }
    for (const b of host.querySelectorAll("[data-rank-view]")) {
      b.addEventListener("click", () => {
        rankingView = b.getAttribute("data-rank-view");
        loadRankingFromCompanies();
      });
    }
  }

  async function loadRankingFromCompanies() {
    if (rankCtrl) rankCtrl.abort();
    rankCtrl = new AbortController();
    try {
      const res = await getJson("/api/companies", { batch: state.batch, limit: rankingLimit, sort: "offers_count", dir: "desc" }, rankCtrl.signal);
      if (!aborted) renderRankingContent(res.items, res.total);
    } catch (err) {
      if (!aborted && err?.name !== "AbortError") {
        root.querySelector("#ov-ranking").innerHTML = errorStateHtml({ message: err.detail, retryId: "rank" });
      }
    }
  }

  function renderBatches(data) {
    const items = data.items || [];
    latestBatchCount = items.filter((i) => i.batch !== null).length;
    const batchCountEl = root.querySelector("#ov-batch-count");
    if (batchCountEl) batchCountEl.textContent = String(latestBatchCount);
    const rows = items.map((b) => {
      const label = b.batch === null ? `<span class="muted">Unspecified</span>` : `<a href="/students?batch=${encodeURIComponent(b.batch)}">${escapeHtml(b.batch)}</a>`;
      const share = b.placement_share_available
        ? formatPercent(b.placement_share_percentage)
        : `<span class="muted" title="Roster size not configured" aria-label="Roster size not configured">—</span>`;
      return `<tr><th scope="row">${label}</th><td class="col-num">${b.offers}</td><td class="col-num">${b.students}</td><td class="col-num">${share}</td></tr>`;
    }).join("");
    root.querySelector("#ov-batches").innerHTML = `<div class="panel-head"><h2 class="section-title">Offers by batch</h2></div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Batch</th><th class="col-num">Offers</th><th class="col-num">Students</th><th class="col-num">Placement share</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function renderRecent(stats) {
    const rows = (stats.recent_placements || []).map((r) => `<tr>
      <td><button type="button" class="link-btn" data-open-student="${escapeHtml(r.student_key)}">${escapeHtml(r.name)}</button></td>
      <td>${escapeHtml(r.company)}</td>
      <td>${formatDash(r.role)}</td>
      <td class="col-num">${formatDash(r.compensation_raw)}</td>
      <td class="num">${formatDash(formatDate(r.post_date, r.date_is_approximate))}</td>
    </tr>`).join("");
    const host = root.querySelector("#ov-recent");
    host.innerHTML = `<div class="panel-head"><h2 class="section-title">Recent offers</h2></div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Name</th><th>Company</th><th>Role</th><th class="col-num">Comp. (est.)</th><th>Post Date</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="muted">No offers yet.</td></tr>'}</tbody></table></div>`;
    for (const btn of host.querySelectorAll("[data-open-student]")) {
      btn.addEventListener("click", () => openStudentDialog(btn.getAttribute("data-open-student"), btn));
    }
  }

  function renderFilterControls() {
    if (filterCleanup) filterCleanup();
    const printHref = buildHref("/print", state, defaults);
    filterCleanup = renderFilterBar(root.querySelector("#ov-filters"), {
      state,
      meta: latestMeta,
      fields: { batch: true, branch: true },
      actionsHtml: `<a class="btn btn-sm" href="${printHref}">Print placed students</a>`,
      onChange: (patch) => { state = patchState(state, patch, defaults); renderFilterControls(); loadData(); },
      onClear: () => { state = patchState(state, { batch: "", branch: "" }, defaults); renderFilterControls(); loadData(); },
    });
  }

  function loadData() {
    if (dataCtrl) dataCtrl.abort();
    if (rankCtrl) rankCtrl.abort();
    if (chartRaf) cancelAnimationFrame(chartRaf);
    dataCtrl = new AbortController();
    const { signal } = dataCtrl;
    latestBatchCount = null;
    updatePrintMeta();

    const params = { batch: state.batch, branch: state.branch };
    getJson("/api/stats", params, signal).then((stats) => {
      if (aborted || signal.aborted) return;
      renderKpis(stats);
      renderPackages(stats);
      if (rankingView === "table") loadRankingFromCompanies();
      else renderRankingContent(stats.by_company.slice(0, rankingLimit), stats.by_company.length);
      renderRecent(stats);
      chartRaf = requestAnimationFrame(() => {
        if (aborted || signal.aborted) return;
        const box = root.querySelector("#ov-charts");
        if (stats.charts) {
          box.innerHTML = `<div class="panel-head"><h2 class="section-title">Trends and distributions</h2></div><div id="ov-charts-inner"></div>`;
          renderAllCharts(box.querySelector("#ov-charts-inner"), stats.charts);
        } else {
          box.innerHTML = errorStateHtml({ message: "Charts unavailable", retryId: "all" });
        }
      });
    }).catch((err) => {
      if (aborted || err?.name === "AbortError") return;
      root.querySelector("#ov-kpis").innerHTML = errorStateHtml({ message: err?.detail || "Stats failed", retryId: "all" });
      root.querySelector("#ov-packages").innerHTML = "";
    });

    getJson("/api/batches", { branch: state.branch }, signal).then((data) => {
      if (!aborted && !signal.aborted) renderBatches(data);
    }).catch((err) => {
      if (!aborted && err?.name !== "AbortError") {
        root.querySelector("#ov-batches").innerHTML = errorStateHtml({ message: err?.detail || "Batches failed", retryId: "all" });
      }
    });

    getJson("/api/breakdown", params, signal).then((data) => {
      if (aborted || signal.aborted) return;
      root.querySelector("#ov-grid-students").innerHTML = `<div class="panel-head"><h2 class="section-title">Branch by batch (students placed)</h2></div>${renderMatrixTable({ items: data.items, mode: "students", caption: "Distinct students placed by branch and batch" })}`;
      root.querySelector("#ov-grid-percent").innerHTML = `<div class="panel-head"><h2 class="section-title">Placement percentage grid</h2><span class="muted" style="font-size:var(--text-sm)">Placed distinct students divided by total branch students</span></div>${renderMatrixTable({ items: data.items, mode: "percent", caption: "Placement percentage by branch and batch" })}`;
    }).catch((err) => {
      if (aborted || err?.name === "AbortError") return;
      root.querySelector("#ov-grid-students").innerHTML = errorStateHtml({ message: err?.detail || "Breakdown failed", retryId: "all" });
      root.querySelector("#ov-grid-percent").innerHTML = "";
    });
  }

  root.addEventListener("click", (e) => {
    const retry = e.target.closest("[data-retry]");
    if (retry) {
      if (retry.getAttribute("data-retry") === "rank") loadRankingFromCompanies();
      else loadData();
    }
  });

  renderFilterControls();
  loadData();
  getJson("/api/meta", null, metaCtrl.signal).then((meta) => {
    if (aborted) return;
    latestMeta = meta;
    renderFilterControls();
  }).catch(() => { /* keep empty filter options */ });

  return () => {
    aborted = true;
    if (chartRaf) cancelAnimationFrame(chartRaf);
    metaCtrl.abort();
    if (dataCtrl) dataCtrl.abort();
    if (rankCtrl) rankCtrl.abort();
    if (filterCleanup) filterCleanup();
  };
}
