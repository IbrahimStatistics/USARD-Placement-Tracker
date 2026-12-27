import { getJson, peekGet } from "../api.js";
import { escapeHtml, formatDate, formatNumber, formatScopeLine, linkifyText } from "../format.js";
import { CURRENT_BATCH, hrefWith, patchState, readState } from "../state.js";
import { metaSignature, renderFilterBar } from "../components/filterbar.js";
import { renderPagination } from "../components/pagination.js";
import { openStudentDialog } from "../components/dialog.js";
import { skeletonCardsHtml } from "../components/table.js";
import { emptyStateHtml, errorStateHtml } from "../components/empty.js";
import { fadeIn, observeReveal } from "../components/motion.js";

const VIEWS = ["placements", "announcements"];

function plural(count, one, many) {
  return `${formatNumber(count)} ${count === 1 ? one : many}`;
}

function driveHtml(drive, state = {}) {
  const companyHref = hrefWith("/companies", state, {}, { company: drive.company });
  const branches = drive.branches.length ? ` · ${drive.branches.map((b) => escapeHtml(b)).join(", ")}` : "";
  const names = drive.students
    .map(
      (s) =>
        `<button type="button" class="name-btn" data-student-key="${escapeHtml(s.student_key)}">${escapeHtml(s.name)}</button>`
    )
    .join(", ");
  return `<li class="timeline-drive">
      <p class="timeline-drive-head"><a href="${escapeHtml(companyHref)}">${escapeHtml(drive.company)}</a> · ${plural(drive.students_count, "student", "students")}${branches}</p>
      <p class="timeline-drive-names text-2">${names}</p>
    </li>`;
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function periodOf(isoDate) {
  const raw = String(isoDate || "");
  const year = raw.slice(0, 4);
  const monthIndex = Number(raw.slice(5, 7)) - 1;
  return { year, month: MONTH_NAMES[monthIndex] || "" };
}

function dateNodeHtml(group, state = {}) {
  const dt = formatDate(group.date, group.is_approximate);
  return `<li class="tl-node tl-node--date">
        <span class="tl-dot" aria-hidden="true"></span>
        <div class="tl-node-body">
          <h4 class="tl-date num">${escapeHtml(dt)}</h4>
          <ul class="timeline-drives">${group.drives.map((d) => driveHtml(d, state)).join("")}</ul>
        </div>
      </li>`;
}

function placementsHtml(data, hasFilter = false, state = {}) {
  const groups = data.groups || [];
  if (groups.length === 0) {
    return emptyStateHtml(hasFilter
      ? { title: "Nothing matches these filters", message: "Try another batch or branch, or set both back to all." }
      : { title: "No placements recorded yet", message: "Placements appear here as soon as the first workbook is imported." });
  }
  const totals = data.totals || {};
  const summary = `<p class="muted" style="font-size:var(--text-sm)">${formatNumber(totals.companies || 0)} companies · ${formatNumber(totals.offers || 0)} offers · ${formatNumber(totals.students || 0)} students</p>`;
  const parts = [];
  let currentYear = null;
  let currentMonth = null;
  for (const group of groups) {
    const { year, month } = periodOf(group.date);
    if (year !== currentYear) {
      currentYear = year;
      currentMonth = null;
      parts.push(`<li class="tl-node tl-node--year">
        <span class="tl-dot tl-dot--year" aria-hidden="true"></span>
        <div class="tl-node-body"><h2 class="tl-period tl-period--year num">${escapeHtml(year)}</h2></div>
      </li>`);
    }
    if (month !== currentMonth) {
      currentMonth = month;
      parts.push(`<li class="tl-node tl-node--month">
        <span class="tl-dot tl-dot--month" aria-hidden="true"></span>
        <div class="tl-node-body"><h3 class="tl-period tl-period--month">${escapeHtml(month)}</h3></div>
      </li>`);
    }
    parts.push(dateNodeHtml(group, state));
  }

  return `${summary}<ol class="tl-spine">${parts.join("")}</ol>`;
}

function announcementsHtml(items, state = {}) {
  if (items.length === 0) {
    return emptyStateHtml({
      title: "No announcements yet",
      message: "Announcements published by the cell appear here once they are added.",
    });
  }
  return `<ol class="timeline-list">${items
    .map((a) => {
      const dt = formatDate(a.published_on, a.date_is_approximate);
      const batchChip = a.batch
        ? `<a class="badge" href="${escapeHtml(hrefWith("/students", state, {}, { batch: a.batch }))}">${escapeHtml(a.batch)}</a>`
        : "";
      return `<li class="timeline-item">
        <div class="record-card-top">
          <h2 class="sub-title">${escapeHtml(a.title)}</h2>
          <div class="chip-list">
            ${batchChip}
            <span class="badge num">${escapeHtml(dt)}</span>
          </div>
        </div>
        <p class="text-2" style="white-space:pre-line">${linkifyText(a.body)}</p>
      </li>`;
    })
    .join("")}</ol>`;
}

export function renderTimeline(root) {
  const defaults = { batch: CURRENT_BATCH, view: "placements", limit: 25 };
  let state = readState(window.location.search, defaults);
  if (!VIEWS.includes(state.view)) {
    state = patchState(state, { view: "placements" }, defaults);
  }
  let meta = peekGet("/api/meta") || { batches: [], branches: [] };
  let metaSig = metaSignature(meta);
  let filterCleanup = null;
  let revealCleanup = null;
  const controller = new AbortController();
  const metaCtrl = new AbortController();

  root.className = "container page-main has-mobile-fab";
  root.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Timeline</h1>
      <p class="scope-line muted" id="tl-scope"></p>
      <p class="muted" style="font-size:var(--text-sm)">Every placement drive, newest first. Month-only dates appear as mm-yyyy.</p>
    </div>
    <div class="pill-group" style="margin-bottom:var(--space-4)">
      <div class="pill-group-row" role="group" aria-label="Timeline view">
        <button type="button" class="chip-btn" data-tl-view="placements" aria-pressed="false">Placements</button>
        <button type="button" class="chip-btn" data-tl-view="announcements" aria-pressed="false">Announcements</button>
      </div>
    </div>
    <div id="tl-filters"></div>
    <div id="tl-list">${skeletonCardsHtml(4)}</div>
    <div id="tl-pages"></div>
  `;

  const listEl = root.querySelector("#tl-list");
  const pagesEl = root.querySelector("#tl-pages");
  const viewButtons = [...root.querySelectorAll("[data-tl-view]")];

  function renderFilterControls() {
    const scopeEl = root.querySelector("#tl-scope");
    if (scopeEl) scopeEl.textContent = formatScopeLine(state);
    if (filterCleanup) { filterCleanup(); filterCleanup = null; }
    const filtersEl = root.querySelector("#tl-filters");
    if (state.view !== "placements") { filtersEl.innerHTML = ""; return; }
    filterCleanup = renderFilterBar(filtersEl, {
      state,
      meta,
      defaults,
      fields: { batch: true, branch: true },
      onChange: (patch) => { state = patchState(state, patch, defaults); renderFilterControls(); load(); },
      onClear: () => { state = patchState(state, { batch: CURRENT_BATCH, branch: "" }, defaults); renderFilterControls(); load(); },
    });
  }

  function syncToggle() {
    for (const btn of viewButtons) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-tl-view") === state.view ? "true" : "false");
    }
  }

  async function loadPlacements() {
    const data = await getJson("/api/timeline", { batch: state.batch, branch: state.branch }, controller.signal);
    listEl.innerHTML = placementsHtml(data, Boolean(state.batch || state.branch), state);
    pagesEl.innerHTML = "";
    fadeIn(listEl);
    if (revealCleanup) revealCleanup();
    revealCleanup = observeReveal(listEl, ".tl-node--date", { max: 12 });
  }

  async function loadAnnouncements() {
    const data = await getJson(
      "/api/announcements",
      { limit: state.limit, offset: (state.page - 1) * state.limit },
      controller.signal
    );
    listEl.innerHTML = announcementsHtml(data.items || [], state);
    fadeIn(listEl);
    if (revealCleanup) revealCleanup();
    revealCleanup = observeReveal(listEl, ".timeline-item", { max: 12 });
    renderPagination(pagesEl, {
      total: data.total,
      page: state.page,
      limit: state.limit,
      onPage: (page) => {
        state = patchState(state, { page }, defaults);
        load();
      },
    });
  }

  async function load() {
    syncToggle();
    try {
      if (state.view === "announcements") await loadAnnouncements();
      else await loadPlacements();
    } catch (err) {
      if (err?.name === "AbortError") return;
      listEl.innerHTML = errorStateHtml({ message: err.detail || "Unable to load the timeline." });
      pagesEl.innerHTML = "";
      listEl.querySelector("[data-retry]")?.addEventListener("click", () => load());
    }
  }

  for (const btn of viewButtons) {
    btn.addEventListener("click", () => {
      const next = btn.getAttribute("data-tl-view");
      if (next === state.view) return;
      state = patchState(state, { view: next, page: 1 }, defaults);
      renderFilterControls();
      listEl.innerHTML = skeletonCardsHtml(4);
      load();
    });
  }

  listEl.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-student-key]");
    if (btn) openStudentDialog(btn.getAttribute("data-student-key"), btn);
  });

  renderFilterControls();
  load();
  getJson("/api/meta", null, metaCtrl.signal).then((m) => {
    const sig = metaSignature(m);
    if (sig === metaSig) return;
    meta = m;
    metaSig = sig;
    renderFilterControls();
  }).catch(() => { /* keep empty filter options */ });

  return () => {
    controller.abort();
    metaCtrl.abort();
    if (revealCleanup) revealCleanup();
    if (filterCleanup) filterCleanup();
  };
}
