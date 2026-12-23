import { getJson } from "../api.js";
import { escapeHtml, formatDate, formatNumber } from "../format.js";
import { patchState, readState } from "../state.js";
import { renderPagination } from "../components/pagination.js";
import { openStudentDialog } from "../components/dialog.js";
import { skeletonCardsHtml } from "../components/table.js";
import { emptyStateHtml, errorStateHtml } from "../components/empty.js";

const VIEWS = ["placements", "announcements"];

function plural(count, one, many) {
  return `${formatNumber(count)} ${count === 1 ? one : many}`;
}

function driveHtml(drive) {
  const companyHref = `/companies?company=${encodeURIComponent(drive.company)}`;
  const branches = drive.branches.length ? ` · ${drive.branches.map((b) => escapeHtml(b)).join(", ")}` : "";
  const names = drive.students
    .map(
      (s) =>
        `<button type="button" class="name-btn" data-student-key="${escapeHtml(s.student_key)}">${escapeHtml(s.name)}</button>`
    )
    .join(", ");
  return `<li class="timeline-drive">
      <p class="timeline-drive-head"><a href="${companyHref}">${escapeHtml(drive.company)}</a> · ${plural(drive.students_count, "student", "students")}${branches}</p>
      <p class="timeline-drive-names text-2">${names}</p>
    </li>`;
}

function placementsHtml(data) {
  const groups = data.groups || [];
  if (groups.length === 0) {
    return emptyStateHtml({
      title: "No placements recorded yet",
      message: "Placements appear here as soon as the first workbook is imported.",
    });
  }
  const totals = data.totals || {};
  const summary = `<p class="muted" style="font-size:var(--text-sm)">${formatNumber(totals.companies || 0)} companies · ${formatNumber(totals.offers || 0)} offers · ${formatNumber(totals.students || 0)} students</p>`;
  const list = groups
    .map((group) => {
      const dt = formatDate(group.date, group.is_approximate);
      return `<li class="tl-node">
        <span class="tl-dot" aria-hidden="true"></span>
        <div class="tl-node-body">
          <h2 class="tl-date num">${escapeHtml(dt)}</h2>
          <ul class="timeline-drives">${group.drives.map(driveHtml).join("")}</ul>
        </div>
      </li>`;
    })
    .join("");
  return `${summary}<ol class="tl-spine">${list}</ol>`;
}

function announcementsHtml(items) {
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
        ? `<a class="badge" href="/students?batch=${encodeURIComponent(a.batch)}">${escapeHtml(a.batch)}</a>`
        : "";
      return `<li class="timeline-item">
        <div class="record-card-top">
          <h2 class="sub-title">${escapeHtml(a.title)}</h2>
          <div class="chip-list">
            ${batchChip}
            <span class="badge num">${escapeHtml(dt)}</span>
          </div>
        </div>
        <p class="text-2" style="white-space:pre-line">${escapeHtml(a.body)}</p>
      </li>`;
    })
    .join("")}</ol>`;
}

export function renderTimeline(root) {
  const defaults = { view: "placements", limit: 25 };
  let state = readState(window.location.search, defaults);
  if (!VIEWS.includes(state.view)) {
    state = patchState(state, { view: "placements" }, defaults);
  }
  const controller = new AbortController();

  root.className = "container page-main";
  root.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Timeline</h1>
      <p class="muted" style="font-size:var(--text-sm)">Every placement drive, newest first. Month-only dates appear as mm-yyyy.</p>
    </div>
    <div class="pill-group" style="margin-bottom:var(--space-4)">
      <div class="pill-group-row" role="group" aria-label="Timeline view">
        <button type="button" class="chip-btn" data-tl-view="placements" aria-pressed="false">Placements</button>
        <button type="button" class="chip-btn" data-tl-view="announcements" aria-pressed="false">Announcements</button>
      </div>
    </div>
    <div id="tl-list">${skeletonCardsHtml(4)}</div>
    <div id="tl-pages"></div>
  `;

  const listEl = root.querySelector("#tl-list");
  const pagesEl = root.querySelector("#tl-pages");
  const viewButtons = [...root.querySelectorAll("[data-tl-view]")];

  function syncToggle() {
    for (const btn of viewButtons) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-tl-view") === state.view ? "true" : "false");
    }
  }

  async function loadPlacements() {
    const data = await getJson("/api/timeline", {}, controller.signal);
    listEl.innerHTML = placementsHtml(data);
    pagesEl.innerHTML = "";
  }

  async function loadAnnouncements() {
    const data = await getJson(
      "/api/announcements",
      { limit: state.limit, offset: (state.page - 1) * state.limit },
      controller.signal
    );
    listEl.innerHTML = announcementsHtml(data.items || []);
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
      listEl.innerHTML = skeletonCardsHtml(4);
      load();
    });
  }

  listEl.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-student-key]");
    if (btn) openStudentDialog(btn.getAttribute("data-student-key"), btn);
  });

  load();
  return () => controller.abort();
}
