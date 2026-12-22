import { getJson } from "../api.js";
import { escapeHtml, formatDate } from "../format.js";
import { patchState, readState } from "../state.js";
import { renderPagination } from "../components/pagination.js";
import { skeletonCardsHtml } from "../components/table.js";
import { emptyStateHtml, errorStateHtml } from "../components/empty.js";

export function renderTimeline(root) {
  const defaults = { limit: 25 };
  let state = readState(window.location.search, defaults);
  const controller = new AbortController();

  root.className = "container page-main";
  root.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Timeline</h1>
      <p class="muted" style="font-size:var(--text-sm)">Announcements published by the college Training and Placement Cell, newest first. Month-only dates appear as mm-yyyy.</p>
    </div>
    <div id="tl-list">${skeletonCardsHtml(4)}</div>
    <div id="tl-pages"></div>
  `;

  async function load() {
    try {
      const data = await getJson("/api/announcements", {
        batch: state.batch,
        limit: state.limit,
        offset: (state.page - 1) * state.limit,
      }, controller.signal);
      const items = data.items || [];
      if (items.length === 0) {
        root.querySelector("#tl-list").innerHTML = emptyStateHtml({
          title: "No announcements yet",
          message: "Placement Cell timeline updates will appear here once published.",
        });
        root.querySelector("#tl-pages").innerHTML = "";
        return;
      }
      root.querySelector("#tl-list").innerHTML = `<ol class="timeline-list">${items.map((a) => {
        const dt = formatDate(a.published_on, a.date_is_approximate);
        const batchChip = a.batch ? `<a class="badge" href="/students?batch=${encodeURIComponent(a.batch)}">${escapeHtml(a.batch)}</a>` : "";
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
      }).join("")}</ol>`;

      renderPagination(root.querySelector("#tl-pages"), {
        total: data.total,
        page: state.page,
        limit: state.limit,
        onPage: (page) => { state = patchState(state, { page }, defaults); load(); },
      });
    } catch (err) {
      if (err?.name === "AbortError") return;
      root.querySelector("#tl-list").innerHTML = errorStateHtml({ message: err.detail || "Unable to load announcements." });
      root.querySelector("[data-retry]")?.addEventListener("click", () => load());
    }
  }

  load();
  return () => controller.abort();
}
