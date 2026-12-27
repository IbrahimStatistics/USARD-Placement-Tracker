import { getJson, peekGet } from "../api.js";
import { escapeHtml, formatDash, formatDate, formatScopeLine } from "../format.js";
import { CURRENT_BATCH, hrefWith, patchState, readState } from "../state.js";
import { metaSignature, renderFilterBar } from "../components/filterbar.js";
import { openDialog, openStudentDialog } from "../components/dialog.js";
import { renderPagination } from "../components/pagination.js";
import { pillGroupHtml, wirePillGroups } from "../components/pills.js";
import { renderMatrixTable, skeletonCardsHtml, skeletonTilesHtml } from "../components/table.js";
import { emptyStateHtml, errorStateHtml } from "../components/empty.js";
import { beginProgress, fadeIn, finishProgress, observeReveal, prefersReducedMotion, resetProgress, staggerList } from "../components/motion.js";
import { beginSearchBusy, endSearchBusy } from "../components/searchbusy.js";
import { showToast } from "../components/toast.js";
import { companyLogoHtml, getLogoManifestSync, loadLogoManifest } from "../components/logos.js";
import { OFFICIAL_2025_26 } from "../official-report.js";

const SORT_ITEMS = [
  { value: "offers_count", label: "Offers" },
  { value: "students_count", label: "Students" },
  { value: "latest_post_date", label: "Latest date" },
  { value: "company", label: "Name" },
];

export function renderCompanies(root) {
  const defaults = { batch: CURRENT_BATCH, sort: "offers_count", dir: "desc", limit: 25 };
  let state = readState(window.location.search, defaults);
  const initialDeepLinkCompany = state.company || "";
  let meta = peekGet("/api/meta") || { batches: [] };
  let metaSig = metaSignature(meta);
  let lastItems = [];
  let filterCleanup = null;
  let offSortPills = null;
  let activeCtrl = null;
  let matrixCtrl = null;
  let activeDialog = null;
  let deepLinkHandled = false;
  let hasLoadedOnce = false;
  let prevCoSig = "";
  let barRevealCleanup = null;
  let logoManifest = getLogoManifestSync();
  const official = OFFICIAL_2025_26;
  let lastData = null;

  root.className = "container page-main has-mobile-fab";
  root.innerHTML = `
    <div class="page-header"><h1 class="page-title">Companies</h1><p class="scope-line muted" id="co-scope"></p></div>
    <div id="co-filters"></div>
    <div class="company-sort-bar no-print" id="co-sort-bar"></div>
    <div id="co-results" aria-live="polite"></div>
    <div id="co-pages"></div>
    <section class="panel" id="co-matrix"></section>
  `;

  function removeCompanyFromUrl() {
    const params = new URLSearchParams(window.location.search);
    if (!params.has("company")) return;
    params.delete("company");
    const qs = params.toString();
    window.history.replaceState({}, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
    state.company = "";
  }

  function renderFilterControls() {
    const scopeEl = root.querySelector("#co-scope");
    if (scopeEl) scopeEl.textContent = formatScopeLine(state);
    if (filterCleanup) filterCleanup();
    filterCleanup = renderFilterBar(root.querySelector("#co-filters"), {
      state: { ...state, company: "" },
      meta,
      defaults,
      fields: { search: true, searchPlaceholder: "Search company name", batch: true },
      actionsHtml: `<button type="button" class="chip-btn" data-action="show-all" aria-pressed="${state.limit === 100 ? "true" : "false"}">Show up to 100</button>`,
      onChange: (patch) => {
        const qOnly = Object.keys(patch).length === 1 && "q" in patch;
        state = patchState(state, { ...patch, company: "" }, defaults);
        if (!qOnly) renderFilterControls();
        loadList();
        if (!qOnly) loadMatrix();
      },
      onClear: () => { state = patchState(state, { q: "", batch: CURRENT_BATCH, company: "" }, defaults); renderFilterControls(); loadList(); loadMatrix(); },
    });
    root.querySelector('[data-action="show-all"]')?.addEventListener("click", () => {
      state = patchState(state, { limit: state.limit === 100 ? 25 : 100, page: 1, company: "" }, defaults);
      renderFilterControls();
      loadList();
    });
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
        state = patchState(state, { sort: val, dir: nextDir, page: 1, company: "" }, defaults);
      } else {
        state = patchState(state, { dir: val, page: 1, company: "" }, defaults);
      }
      renderSortBar();
      loadList();
    });
  }

  function formatSummary(summary) {
    if (!summary) return "";
    const parts = [
      `${summary.offers_count} ${summary.offers_count === 1 ? "offer" : "offers"}`,
      `${summary.students_count} ${summary.students_count === 1 ? "student" : "students"}`,
    ];
    if (summary.latest_post_date) parts.push(`latest ${formatDate(summary.latest_post_date)}`);
    return parts.join(" · ");
  }

  function openCompanyDialog(companyName, triggerEl = null) {
    if (activeDialog) activeDialog.close();
    const summaryObj = lastItems.find((c) => c.company.toLowerCase() === companyName.toLowerCase()) || null;
    const displayName = summaryObj ? summaryObj.company : companyName;

    const subHeader = document.createElement("div");
    subHeader.innerHTML = `
      <p class="muted num" data-co-summary style="font-size:var(--text-sm)">${summaryObj ? escapeHtml(formatSummary(summaryObj)) : "Loading summary…"}</p>
      <div class="filter-actions">
        <a class="btn btn-sm" href="${escapeHtml(hrefWith("/students", state, {}, { company: displayName }))}">View all in Students</a>
        <button type="button" class="btn btn-sm" data-co-copy>Copy link</button>
      </div>
    `;
    subHeader.querySelector("[data-co-copy]").addEventListener("click", async () => {
      const shareUrl = `${window.location.origin}/companies?company=${encodeURIComponent(displayName)}`;
      try { await navigator.clipboard.writeText(shareUrl); showToast("Link copied"); }
      catch { showToast("Copy the link from your address bar"); }
    });

    const body = document.createElement("div");
    const ctrl = new AbortController();

    async function loadStudents() {
      body.innerHTML = `<div class="company-student-list">${skeletonCardsHtml(4)}</div>`;
      try {
        const [stuRes, coRes] = await Promise.all([
          getJson("/api/students", { company: displayName, limit: 100, sort: "post_date", dir: "desc" }, ctrl.signal),
          summaryObj ? Promise.resolve(null) : getJson("/api/companies", { q: displayName, limit: 5 }, ctrl.signal),
        ]);
        if (coRes) {
          const match = (coRes.items || []).find((c) => c.company.toLowerCase() === displayName.toLowerCase());
          const sumEl = subHeader.querySelector("[data-co-summary]");
          if (sumEl) {
            sumEl.textContent = match
              ? formatSummary(match)
              : `${stuRes.total_offers ?? stuRes.total} offers · ${stuRes.total_students ?? stuRes.total} students`;
          }
        }
        const rows = stuRes.items || [];
        if (rows.length === 0) {
          body.innerHTML = `<div class="empty-box" role="status"><p class="muted">No placed students recorded for this company yet.</p></div>`;
          return;
        }
        // The same students as a table for paper: a list of cards is a screen
        // shape, and nine cards a sheet would run to eleven sheets.
        const printRows = rows.map((s) => `<tr>
            <td>${escapeHtml(s.name)}</td>
            <td class="num">${escapeHtml(s.enrollment_no || "")}</td>
            <td>${escapeHtml(s.role || "")}</td>
            <td class="num">${escapeHtml(s.compensation_raw || "")}</td>
            <td class="num">${escapeHtml(formatDate(s.post_date, s.date_is_approximate) || "")}</td>
          </tr>`).join("");
        const printTable = `<div class="company-print-table" hidden>
          <h2 class="section-title">Placed students</h2>
          <table class="data-table">
            <thead><tr><th>Name</th><th class="col-num">Enrollment</th><th>Role</th><th class="col-num">Comp. (est.)</th><th class="col-num">Post date</th></tr></thead>
            <tbody>${printRows}</tbody>
          </table>
        </div>`;
        body.innerHTML = `<div class="company-student-list" data-print-hide>${rows.map((s) => {
          const dt = formatDate(s.post_date, s.date_is_approximate);
          return `<button type="button" class="company-student-row" data-open-student="${escapeHtml(s.student_key)}">
            <span class="company-student-top">
              <strong>${escapeHtml(s.name)}</strong>
              <span class="num muted" style="font-size:var(--text-xs)">${formatDash(dt)}</span>
            </span>
            <span class="company-student-meta num">${formatDash(s.enrollment_no)} · ${formatDash(s.role)} · ${formatDash(s.compensation_raw)}</span>
          </button>`;
        }).join("")}</div>${printTable}`;
        for (const btn of body.querySelectorAll("[data-open-student]")) {
          btn.addEventListener("click", () => openStudentDialog(btn.getAttribute("data-open-student"), btn));
        }
      } catch (err) {
        if (err?.name === "AbortError") return;
        body.innerHTML = errorStateHtml({ title: "Could not load students", message: err.detail || "Please try again.", retryId: "co-dlg" });
        body.querySelector("[data-retry]")?.addEventListener("click", loadStudents);
      }
    }

    const dlg = openDialog({
      title: displayName,
      titleLeadHtml: companyLogoHtml(displayName, logoManifest, 44),
      subHeaderEl: subHeader,
      contentEl: body,
      triggerEl,
      onClose: () => {
        ctrl.abort();
        activeDialog = null;
        removeCompanyFromUrl();
      },
    });
    activeDialog = dlg;
    loadStudents();
  }

  function roleChipsHtml(roles) {
    if (!Array.isArray(roles) || roles.length === 0) return `<span class="muted" style="font-size:var(--text-xs)">Role not stated</span>`;
    const visible = roles.slice(0, 2).map((r) => `<span class="pill">${escapeHtml(r)}</span>`).join("");
    const extra = roles.length > 2 ? `<span class="pill num">+${roles.length - 2}</span>` : "";
    return `${visible}${extra}`;
  }

  function officialOnlyItems() {
    if (!official || !Array.isArray(official.companies)) return [];
    if (state.batch && state.batch !== official.batch) return [];
    const known = new Set((meta.companies || []).map((c) => String(c).trim().toLowerCase()));
    const q = (state.q || "").trim().toLowerCase();
    return official.companies
      .filter((entry) => {
        const trackerName = (entry.tracker_company || "").trim().toLowerCase();
        const own = String(entry.company).trim().toLowerCase();
        if (trackerName && known.has(trackerName)) return false;
        if (!trackerName && known.has(own)) return false;
        if (q && !own.includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.students - a.students);
  }

  function officialTileHtml(entry) {
    const label = entry.students === 1 ? "student" : "students";
    return `<article class="company-tile company-tile--official" role="button" tabindex="0" aria-haspopup="dialog" data-official-company="${escapeHtml(entry.company)}">
        <div class="company-tile-head"><h2 class="company-tile-title" title="${escapeHtml(entry.company)}"><span class="company-tile-title-text">${escapeHtml(entry.company)}</span></h2>${companyLogoHtml(entry.company, logoManifest, 36)}</div>
        <div class="company-tile-counts">
          <div class="company-tile-offers"><span class="company-tile-num num">${entry.students}</span><span class="muted" style="font-size:var(--text-sm)">${label}</span></div>
          <div class="text-2 num" style="font-size:var(--text-sm)">${escapeHtml(entry.package)}</div>
        </div>
        <div class="chip-list"><span class="badge badge--official">Official only</span></div>
        <div class="company-tile-foot muted">Students not published</div>
      </article>`;
  }

  function officialBlockHtml() {
    const items = officialOnlyItems();
    if (items.length === 0) return "";
    return `<section class="official-block" aria-label="Official figures without student records">
        <div class="panel-head"><h2 class="section-title">Official figures, no student list</h2><span class="muted" style="font-size:var(--text-sm)">${escapeHtml(official.session)} T&amp;P report</span></div>
        <p class="caveat-line">${escapeHtml(official.note)}</p>
        <div class="company-tiles-grid">${items.map(officialTileHtml).join("")}</div>
      </section>`;
  }

  function openOfficialDialog(companyName, triggerEl = null) {
    if (activeDialog) activeDialog.close();
    const entry = (official?.companies || []).find((e) => e.company === companyName);
    if (!entry) return;
    const label = entry.students === 1 ? "student" : "students";
    const body = document.createElement("div");
    body.innerHTML = `<div class="official-dialog">
        <p class="num" style="font-size:var(--text-lg)">${entry.students} ${label} &middot; ${escapeHtml(entry.package)}</p>
        <p class="text-2" style="margin-top:var(--space-3)">The Training &amp; Placement Cell has not published which students these are, so there is no student list for this company. The figures above are from its official ${escapeHtml(official.session)} report.</p>
        <p style="margin-top:var(--space-3)"><a class="btn btn-sm" href="${escapeHtml(official.source)}" target="_blank" rel="noopener">Read the report</a></p>
      </div>`;
    activeDialog = openDialog({
      title: entry.company,
      contentEl: body,
      triggerEl,
      onClose: () => { activeDialog = null; },
    });
  }

  function wireOfficialTiles(scopeEl) {
    for (const tile of scopeEl.querySelectorAll("[data-official-company]")) {
      const name = tile.getAttribute("data-official-company");
      const open = () => openOfficialDialog(name, tile);
      tile.addEventListener("click", open);
      tile.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
      });
    }
  }

  function renderTiles(data) {
    const resEl = root.querySelector("#co-results");
    lastData = data;
    lastItems = data.items || [];
    if (lastItems.length === 0) {
      const extra = officialBlockHtml();
      resEl.innerHTML = extra || emptyStateHtml({ title: "Nothing matches", message: "No companies match your filters." });
      root.querySelector("#co-pages").innerHTML = "";
      wireOfficialTiles(resEl);
      return;
    }

    const maxOffers = Math.max(...lastItems.map((c) => c.offers_count), 1);
    const tiles = lastItems.map((c) => {
      const batchChips = (c.batches || []).map((b) => `<a class="badge" href="${escapeHtml(hrefWith("/students", state, {}, { batch: b }))}">${escapeHtml(b)}</a>`).join("");
      const latest = formatDate(c.latest_post_date);
      const stuLabel = c.students_count === 1 ? "student" : "students";
      const ratio = Math.max(0.04, c.offers_count / maxOffers).toFixed(3);
      return `<article class="company-tile" role="button" tabindex="0" aria-haspopup="dialog" data-select-company="${escapeHtml(c.company)}">
        <div class="company-tile-head"><h2 class="company-tile-title" title="${escapeHtml(c.company)}"><span class="company-tile-title-text">${escapeHtml(c.company)}</span></h2>${companyLogoHtml(c.company, logoManifest, 36)}</div>
        <div class="company-tile-counts">
          <div class="company-tile-offers"><span class="company-tile-num num">${c.offers_count}</span><span class="muted" style="font-size:var(--text-sm)">offers</span></div>
          <div class="text-2 num" style="font-size:var(--text-sm)">${c.students_count} ${stuLabel}</div>
        </div>
        <div class="chip-list">${roleChipsHtml(c.roles)}</div>
        <div class="chip-list">${batchChips || '<span class="muted">—</span>'}</div>
        <div class="company-tile-bar" aria-hidden="true"><span class="company-tile-bar-fill" style="--tile-ratio:${ratio}"></span></div>
        <div class="company-tile-foot num">${latest ? escapeHtml(latest) : "—"}</div>
      </article>`;
    }).join("");

    // On paper a card grid is thirteen pages of mostly empty card. The same
    // companies read as one table: company, offers, students, roles, batches,
    // latest post date. The tiles stay on screen untouched.
    const hasRoles = lastItems.some((c) => (c.roles || []).length > 0);
    const hasBatches = lastItems.some((c) => (c.batches || []).length > 0);
    const groupKey = hasBatches ? "batches" : "branches";
    const groupLabel = hasBatches ? "Batches" : "Branches";
    const printRows = lastItems.map((c) => `<tr>
        <td>${escapeHtml(c.company)}</td>
        <td class="num">${c.offers_count}</td>
        <td class="num">${c.students_count}</td>
        ${hasRoles ? `<td>${escapeHtml((c.roles || []).join(", "))}</td>` : ""}
        <td>${escapeHtml((c[groupKey] || []).join(", "))}</td>
        <td class="num">${escapeHtml(formatDate(c.latest_post_date) || "")}</td>
      </tr>`).join("");
    const printTable = `<div class="company-print-table" hidden>
      <h2 class="section-title">Companies</h2>
      <table class="data-table">
        <thead><tr><th>Company</th><th class="col-num">Offers</th><th class="col-num">Students</th>${hasRoles ? "<th>Roles</th>" : ""}<th>${groupLabel}</th><th class="col-num">Latest post</th></tr></thead>
        <tbody>${printRows}</tbody>
      </table>
    </div>`;

    resEl.innerHTML = `<div class="company-tiles-grid" data-print-hide>${tiles}</div>${printTable}${officialBlockHtml()}`;
    wireOfficialTiles(resEl);
    if (barRevealCleanup) barRevealCleanup();
    barRevealCleanup = observeReveal(resEl, ".company-tile-bar-fill", { max: 60, stepMs: 0 });

    for (const tile of resEl.querySelectorAll("[data-select-company]")) {
      const open = () => openCompanyDialog(tile.getAttribute("data-select-company"), tile);
      tile.addEventListener("click", (e) => {
        if (e.target.closest("a")) return;
        open();
      });
      tile.addEventListener("keydown", (e) => {
        if ((e.key === "Enter" || e.key === " ") && !e.target.closest("a")) {
          e.preventDefault();
          open();
        }
      });
    }

    const scrollToResults = () => resEl.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    renderPagination(root.querySelector("#co-pages"), {
      total: data.total, page: state.page, limit: state.limit,
      onPage: (page) => { state = patchState(state, { page, company: "" }, defaults); loadList(); scrollToResults(); },
      onLimit: (limit) => { state = patchState(state, { limit, page: 1, company: "" }, defaults); loadList(); scrollToResults(); },
    });
  }

  async function loadList() {
    if (activeCtrl) activeCtrl.abort();
    activeCtrl = new AbortController();
    const { signal } = activeCtrl;
    const isFilterReload = hasLoadedOnce;
    const resEl = root.querySelector("#co-results");
    const isSearch = Boolean(state.q);
    if (!isFilterReload) resEl.innerHTML = `<div class="company-tiles-grid">${skeletonTilesHtml(6)}</div>`;
    else resEl.classList.add("is-busy");
    if (isFilterReload) beginProgress();
    if (isSearch) beginSearchBusy();
    try {
      const data = await getJson("/api/companies", {
        q: state.q, batch: state.batch, sort: state.sort, dir: state.dir,
        limit: state.limit, offset: (state.page - 1) * state.limit,
      }, signal);
      if (signal.aborted) return;
      const nextSig = (data.items || []).map((c) => c.company).join("|");
      const unchanged = isFilterReload && nextSig === prevCoSig;
      prevCoSig = nextSig;
      hasLoadedOnce = true;
      resEl.classList.remove("is-busy");
      if (!unchanged) { renderTiles(data); fadeIn(resEl); staggerList(resEl, ".company-tile", { max: 12, stepMs: 20 }); }
      if (!deepLinkHandled && initialDeepLinkCompany) {
        deepLinkHandled = true;
        const matchedTile = [...root.querySelectorAll("[data-select-company]")].find(
          (el) => el.getAttribute("data-select-company").toLowerCase() === initialDeepLinkCompany.toLowerCase()
        ) || null;
        openCompanyDialog(initialDeepLinkCompany, matchedTile);
      }
    } catch (err) {
      if (err?.name === "AbortError") return;
      resEl.classList.remove("is-busy");
      resEl.innerHTML = errorStateHtml({ message: err.detail || "Failed to load companies." });
      resEl.querySelector("[data-retry]")?.addEventListener("click", () => loadList());
    } finally {
      if (isFilterReload) finishProgress();
    }
  }

  async function loadMatrix() {
    if (matrixCtrl) matrixCtrl.abort();
    matrixCtrl = new AbortController();
    try {
      const data = await getJson("/api/breakdown", { batch: state.batch }, matrixCtrl.signal);
      root.querySelector("#co-matrix").innerHTML = `<div class="panel-head"><h2 class="section-title">Branch by batch (students placed)</h2></div>${renderMatrixTable({ items: data.items, mode: "students", caption: "Distinct students placed by branch and batch", state })}`;
    } catch (err) {
      if (err?.name === "AbortError") return;
      root.querySelector("#co-matrix").innerHTML = errorStateHtml({ message: err.detail || "Failed to load breakdown." });
    }
  }

  renderFilterControls();
  renderSortBar();
  loadList();
  loadMatrix();
  getJson("/api/meta").then((m) => {
    const sig = metaSignature(m);
    if (sig === metaSig) return;
    meta = m;
    metaSig = sig;
    renderFilterControls();
    if (lastData) renderTiles(lastData);
  }).catch(() => { /* ignore */ });
  if (!logoManifest) loadLogoManifest().then((m) => { logoManifest = m; if (lastData) renderTiles(lastData); });

  return () => {
    resetProgress();
    if (barRevealCleanup) barRevealCleanup();
    if (activeCtrl) activeCtrl.abort();
    if (matrixCtrl) matrixCtrl.abort();
    if (activeDialog) activeDialog.close();
    if (filterCleanup) filterCleanup();
    if (offSortPills) offSortPills();
  };
}
