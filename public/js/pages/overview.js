import { getJson, peekGet } from "../api.js";
import { escapeHtml, formatActiveFilters, formatDash, formatDate, formatDateTimeAsDate, formatLpa, formatNumber, formatPercent, formatRelativeAge, formatScopeLine } from "../format.js";
import { CURRENT_BATCH, buildHref, hrefWith, patchState, readState } from "../state.js";
import { metaSignature, renderFilterBar } from "../components/filterbar.js";
import { openStudentDialog } from "../components/dialog.js";
import { batchesTableHtml, rankingBodyHtml, recentOffersTableHtml, renderMatrixTable, skeletonCardsHtml } from "../components/table.js";
import { errorStateHtml } from "../components/empty.js";
import { printTab } from "../components/printdoc.js";
import { beginProgress, createCountAnimator, fadeIn, fadeOut, finishProgress, kpiItemHtml, resetProgress } from "../components/motion.js";
import { renderAllCharts } from "../charts/charts.js";
import { getLogoManifestSync, loadLogoManifest } from "../components/logos.js";
import { OFFICIAL_2025_26, officialAveragePackage } from "../official-report.js";

export function renderOverview(root) {
  const defaults = { batch: CURRENT_BATCH, sort: "post_date", dir: "desc", limit: 25 };
  let state = readState(window.location.search, defaults);
  let rankingLimit = 10;
  let rankingMode = "10";
  let rankingView = "list";
  let latestMeta = peekGet("/api/meta") || { batches: [], branches: [] };
  let metaSig = metaSignature(latestMeta);
  let logoManifest = getLogoManifestSync();
  let lastRankRows = null;
  let lastRankTotal = 0;
  const official = OFFICIAL_2025_26;
  let latestBatchCount = null;
  let filterCleanup = null;
  let aborted = false;
  let dataCtrl = null;
  let rankCtrl = null;
  let chartRaf = 0;
  let hasLoadedOnce = false;
  const counts = createCountAnimator();
  const metaCtrl = new AbortController();

  root.className = "container page-main has-mobile-fab";
  root.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Overview</h1>
      <p class="scope-line muted" id="ov-scope"></p>
      <p class="freshness-line" id="ov-freshness">Loading freshness…</p>
      <p class="print-only-meta" id="ov-print-meta"></p>
    </div>
    <div id="ov-filters"></div>
    <section class="panel" id="ov-kpis" aria-label="Headline figures">${skeletonCardsHtml(2)}</section>
    <section class="newest-strip" id="ov-newest" aria-label="Newest placements" hidden></section>
    <section class="panel" id="ov-packages" aria-label="Package figures">${skeletonCardsHtml(2)}</section>
    <section class="panel" id="ov-ranking" aria-label="Company ranking"></section>
    <section class="panel" id="ov-batches" aria-label="Offers by batch"></section>
    <section class="panel" id="ov-grid-students" aria-label="Branch by batch students"></section>
    <section class="panel" id="ov-grid-percent" aria-label="Branch by batch placement percentage"></section>
    <section class="panel" id="ov-charts" aria-label="Charts"></section>
    <section class="panel" id="ov-official" aria-label="Official placement report" hidden></section>
    <section class="panel" id="ov-recent" aria-label="Recent offers"></section>
  `;

  function updatePrintMeta() {
    const el = root.querySelector("#ov-print-meta");
    if (el) el.textContent = `Filters: ${formatActiveFilters(state)} | Printed: ${formatDate(new Date().toISOString().slice(0, 10))}`;
  }

  function renderKpis(stats) {
    const lastDate = formatDateTimeAsDate(stats.last_updated);
    root.querySelector("#ov-freshness").textContent = lastDate ? `Data last updated ${lastDate}` : "Data not yet loaded";
    const shareNote = stats.placement_share_available
      ? `Roster size ${formatNumber(stats.roster_size)}`
      : state.branch ? "Not available for a single branch" : "Roster size not configured";
    const host = root.querySelector("#ov-kpis");
    host.innerHTML = `<div class="kpi-grid">
      ${kpiItemHtml({ key: "offers", label: "Offers", finalText: formatNumber(stats.total_offers), note: "Total placement rows" })}
      ${kpiItemHtml({ key: "students", label: "Students placed", finalText: formatNumber(stats.total_placed_students), note: "Distinct people placed" })}
      ${kpiItemHtml({ key: "companies", label: "Companies", finalText: formatNumber(stats.total_companies), note: "Distinct recruiters" })}
      ${kpiItemHtml({ key: "batches", label: "Batches covered", finalText: latestBatchCount === null ? "—" : formatNumber(latestBatchCount), note: "Batches with recorded offers" })}
      ${kpiItemHtml({ key: "multi", label: "Multiple offers", finalText: formatNumber(stats.students_with_multiple_offers), note: "Students with 2+ offers" })}
      ${kpiItemHtml({ key: "share", label: "Placement share", finalText: stats.placement_share_available ? formatPercent(stats.placement_share_percentage) : "—", note: escapeHtml(shareNote), title: stats.placement_share_available ? "" : "Roster size not configured" })}
    </div>`;
    counts.animate(host.querySelector('[data-count-key="offers"]'), "offers", stats.total_offers, formatNumber);
    counts.animate(host.querySelector('[data-count-key="students"]'), "students", stats.total_placed_students, formatNumber);
    counts.animate(host.querySelector('[data-count-key="companies"]'), "companies", stats.total_companies, formatNumber);
    counts.animate(host.querySelector('[data-count-key="multi"]'), "multi", stats.students_with_multiple_offers, formatNumber);
    if (latestBatchCount !== null) counts.animate(host.querySelector('[data-count-key="batches"]'), "batches", latestBatchCount, formatNumber);
    counts.animate(host.querySelector('[data-count-key="share"]'), "share", stats.placement_share_available ? stats.placement_share_percentage : null, formatPercent);
  }

  function renderNewestStrip(stats) {
    const host = root.querySelector("#ov-newest");
    const items = (stats.recent_placements || []).slice(0, 3);
    if (items.length === 0) { host.hidden = true; host.innerHTML = ""; return; }
    host.hidden = false;
    host.innerHTML = `<span class="newest-label">Newest</span><div class="newest-list">${items.map((r) => {
      const dt = formatDate(r.post_date, r.date_is_approximate) || "—";
      const age = formatRelativeAge(r.post_date, r.date_is_approximate);
      return `<a class="newest-item" href="${escapeHtml(hrefWith("/companies", state, {}, { company: r.company }))}"><span class="newest-item-co">${escapeHtml(r.company)}</span><span class="newest-item-meta num">${formatDash(r.branch)} · ${escapeHtml(dt)}${age ? ` · ${escapeHtml(age)}` : ""}</span></a>`;
    }).join("")}</div>`;
  }

  function renderPackages(stats) {
    const count = stats.verified_compensation_count || 0;
    // The report publishes an average package, never a student list, so this is the
    // one figure on the page that can come from it. Everything else stays computed
    // from the site's own rows.
    const officialAvg = officialAveragePackage(state.batch, state.branch);
    const head = `<div class="panel-head"><h2 class="section-title">Packages</h2><span class="muted num" style="font-size:var(--text-sm)">${count} verified annual package${count === 1 ? "" : "s"}</span></div>`;
    const host = root.querySelector("#ov-packages");
    if (count === 0 && !officialAvg) {
      host.innerHTML = `${head}<p class="muted">No verified annual packages are available for this selection. Monthly stipends, unknown periods, and flagged rows are excluded.</p>`;
      return;
    }
    const avgValue = officialAvg ? officialAvg.value : stats.average_package;
    const avgNote = officialAvg
      ? `<span class="badge badge--official">Official report</span> ${escapeHtml(officialAvg.note)}`
      : "Midpoint mean";
    host.innerHTML = `${head}<div class="pkg-grid">
      ${kpiItemHtml({ key: "avg", label: "Average package", finalText: formatLpa(avgValue) ?? "—", note: avgNote, title: officialAvg ? escapeHtml(officialAvg.title) : "" })}
      ${kpiItemHtml({ key: "med", label: "Median package", finalText: formatLpa(stats.median_package) ?? "—", note: "Midpoint median" })}
      ${kpiItemHtml({ key: "hi", label: "Highest package", finalText: formatLpa(stats.highest_package) ?? "—", note: "Upper range bound", accent: true })}
      ${kpiItemHtml({ key: "lo", label: "Lowest package", finalText: formatLpa(stats.lowest_package) ?? "—", note: "Lower range bound" })}
    </div><p class="caveat-line" style="margin-top:var(--space-3)">Student counts and placement percentages come from students identified in public placement posts and sources. The average package comes from the official USAR/USARD placement report where one exists.</p><p class="caveat-line">Covers verified annual packages only. Monthly stipends, unknown periods, and rows flagged for review are excluded.</p>`;
    counts.animate(host.querySelector('[data-count-key="avg"]'), "avg", avgValue, formatLpa);
    counts.animate(host.querySelector('[data-count-key="med"]'), "med", stats.median_package, formatLpa);
    counts.animate(host.querySelector('[data-count-key="hi"]'), "hi", stats.highest_package, formatLpa);
    counts.animate(host.querySelector('[data-count-key="lo"]'), "lo", stats.lowest_package, formatLpa);
  }

  function renderRankingContent(rows, totalCount) {
    lastRankRows = rows;
    lastRankTotal = totalCount;
    const host = root.querySelector("#ov-ranking");
    const capNote = rankingLimit === 100 && totalCount > 100
      ? `Top 100 of ${totalCount} — <a href="${escapeHtml(hrefWith("/companies", state))}">view all companies</a>`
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

    const body = rankingBodyHtml(rows, rankingView, state, logoManifest);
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
    const batchCountEl = root.querySelector('[data-count-key="batches"]');
    if (batchCountEl) {
      const sr = batchCountEl.previousElementSibling;
      if (sr?.classList.contains("sr-only")) sr.textContent = formatNumber(latestBatchCount);
      counts.animate(batchCountEl, "batches", latestBatchCount, formatNumber);
    }
    root.querySelector("#ov-batches").innerHTML = `<div class="panel-head"><h2 class="section-title">Offers by batch</h2></div>${batchesTableHtml(items, state)}`;
  }

  function renderOfficial() {
    const host = root.querySelector("#ov-official");
    if (!host) return;
    if (!official || state.branch) { host.hidden = true; host.innerHTML = ""; return; }
    const known = new Set((latestMeta.companies || []).map((c) => String(c).trim().toLowerCase()));
    const rows = (official.companies || []).map((entry) => {
      const trackerName = (entry.tracker_company || "").trim();
      const onSite = trackerName && known.has(trackerName.toLowerCase());
      const label = entry.students === 1 ? "student" : "students";
      const status = onSite
        ? `<a href="${escapeHtml(hrefWith("/companies", state, {}, { company: trackerName }))}">On record</a>`
        : `<span class="official-missing" title="The college has not published which students these are">Students not published</span>`;
      return `<tr>
        <td>${escapeHtml(entry.company)}</td>
        <td class="num">${entry.students} ${label}</td>
        <td class="num">${escapeHtml(entry.package)}</td>
        <td>${status}</td>
      </tr>`;
    }).join("");
    host.hidden = false;
    host.innerHTML = `<div class="panel-head"><h2 class="section-title">Official ${escapeHtml(official.session)} report</h2><span class="muted num" style="font-size:var(--text-sm)">${official.total_students} students &middot; ${(official.companies || []).length} companies</span></div>
      <p class="caveat-line">${escapeHtml(official.note)} <a href="${escapeHtml(official.source)}" target="_blank" rel="noopener">Read the report</a></p>
      <div class="official-table-wrap"><table class="official-table">
        <thead><tr><th scope="col">Company</th><th scope="col">Students</th><th scope="col">Package</th><th scope="col">On this site</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;
  }

  function renderRecent(stats) {
    const host = root.querySelector("#ov-recent");
    host.innerHTML = `<div class="panel-head"><h2 class="section-title">Recent offers</h2></div>${recentOffersTableHtml(stats.recent_placements)}`;
    for (const btn of host.querySelectorAll("[data-open-student]")) {
      btn.addEventListener("click", () => openStudentDialog(btn.getAttribute("data-open-student"), btn));
    }
  }

  function renderFilterControls() {
    const scopeEl = root.querySelector("#ov-scope");
    if (scopeEl) scopeEl.textContent = formatScopeLine(state);
    if (filterCleanup) filterCleanup();
    filterCleanup = renderFilterBar(root.querySelector("#ov-filters"), {
      state,
      meta: latestMeta,
      defaults,
      fields: { batch: true, branch: true },
      actionsHtml: `<button type="button" class="btn btn-sm" data-action="print-view">Print</button>`,
      onChange: (patch) => { state = patchState(state, patch, defaults); renderFilterControls(); loadData(); },
      onClear: () => { state = patchState(state, { batch: CURRENT_BATCH, branch: "" }, defaults); renderFilterControls(); loadData(); },
      onAction: (name, btn) => { if (name === "print-view") printTab(btn); },
    });
  }

  function handleChartFilter(type, val) {
    if (type === "branch") {
      state = patchState(state, { branch: val }, defaults);
      renderFilterControls();
      loadData();
    } else if (type === "company") {
      window.history.pushState({}, "", hrefWith("/students", state, {}, { company: val }));
      window.dispatchEvent(new PopStateEvent("popstate"));
    } else if (type === "role") {
      window.history.pushState({}, "", hrefWith("/students", state, {}, { q: val }));
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
  }

  function loadData() {
    if (dataCtrl) dataCtrl.abort();
    if (rankCtrl) rankCtrl.abort();
    if (chartRaf) cancelAnimationFrame(chartRaf);
    dataCtrl = new AbortController();
    const { signal } = dataCtrl;
    const isFilterReload = hasLoadedOnce;
    const targets = ["#ov-ranking", "#ov-batches", "#ov-grid-students", "#ov-grid-percent", "#ov-recent"].map((s) => root.querySelector(s));
    const fadeP = isFilterReload ? Promise.all(targets.map((el) => fadeOut(el, 100))) : Promise.resolve();
    if (isFilterReload) beginProgress();
    latestBatchCount = null;
    updatePrintMeta();

    const params = { batch: state.batch, branch: state.branch };
    Promise.all([getJson("/api/stats", params, signal), fadeP]).then(([stats]) => {
      if (aborted || signal.aborted) return;
      hasLoadedOnce = true;
      renderKpis(stats);
      renderNewestStrip(stats);
      renderPackages(stats);
      if (rankingView === "table") loadRankingFromCompanies();
      else renderRankingContent(stats.by_company.slice(0, rankingLimit), stats.by_company.length);
      renderRecent(stats);
      renderOfficial();
      fadeIn(root.querySelector("#ov-kpis"));
      fadeIn(root.querySelector("#ov-packages"));
      if (isFilterReload) { fadeIn(root.querySelector("#ov-ranking")); fadeIn(root.querySelector("#ov-recent")); }
      chartRaf = requestAnimationFrame(() => {
        if (aborted || signal.aborted) return;
        const box = root.querySelector("#ov-charts");
        if (stats.charts) {
          box.innerHTML = `<div class="panel-head"><h2 class="section-title">Trends and distributions</h2></div><div id="ov-charts-inner"></div>`;
          renderAllCharts(box.querySelector("#ov-charts-inner"), stats.charts, { onFilter: handleChartFilter });
        } else box.innerHTML = errorStateHtml({ message: "Charts unavailable", retryId: "all" });
      });
    }).catch((err) => {
      if (aborted || err?.name === "AbortError") return;
      root.querySelector("#ov-kpis").innerHTML = errorStateHtml({ message: err?.detail || "Stats failed", retryId: "all" });
      root.querySelector("#ov-packages").innerHTML = "";
    }).finally(() => { if (isFilterReload) finishProgress(); });

    Promise.all([getJson("/api/batches", { branch: state.branch }, signal), fadeP]).then(([data]) => {
      if (aborted || signal.aborted) return;
      renderBatches(data);
      if (isFilterReload) fadeIn(root.querySelector("#ov-batches"));
    }).catch((err) => {
      if (!aborted && err?.name !== "AbortError") root.querySelector("#ov-batches").innerHTML = errorStateHtml({ message: err?.detail || "Batches failed", retryId: "all" });
    });

    Promise.all([getJson("/api/breakdown", params, signal), fadeP]).then(([data]) => {
      if (aborted || signal.aborted) return;
      root.querySelector("#ov-grid-students").innerHTML = `<div class="panel-head"><h2 class="section-title">Branch by batch (students placed)</h2></div>${renderMatrixTable({ items: data.items, batchTotals: data.batch_totals, branchTotals: data.branch_totals, mode: "students", caption: "Distinct students placed by branch and batch", state })}`;
      root.querySelector("#ov-grid-percent").innerHTML = `<div class="panel-head"><h2 class="section-title">Placement percentage grid</h2><span class="muted" style="font-size:var(--text-sm)">Placed distinct students divided by total branch students</span></div>${renderMatrixTable({ items: data.items, batchTotals: data.batch_totals, branchTotals: data.branch_totals, mode: "percent", caption: "Placement percentage by branch and batch", state })}`;
      if (isFilterReload) { fadeIn(root.querySelector("#ov-grid-students")); fadeIn(root.querySelector("#ov-grid-percent")); }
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
  if (!logoManifest) loadLogoManifest().then((m) => { logoManifest = m; if (!aborted && lastRankRows) renderRankingContent(lastRankRows, lastRankTotal); });
  getJson("/api/meta", null, metaCtrl.signal).then((meta) => {
    if (aborted) return;
    const sig = metaSignature(meta);
    if (sig === metaSig) return;
    latestMeta = meta;
    metaSig = sig;
    renderFilterControls();
    renderOfficial();
  }).catch(() => { /* keep empty filter options */ });

  return () => {
    aborted = true;
    counts.cancelAll();
    resetProgress();
    if (chartRaf) cancelAnimationFrame(chartRaf);
    metaCtrl.abort();
    if (dataCtrl) dataCtrl.abort();
    if (rankCtrl) rankCtrl.abort();
    if (filterCleanup) filterCleanup();
  };
}
