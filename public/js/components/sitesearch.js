import { getJson } from "../api.js";
import { escapeHtml } from "../format.js";
import { openStudentDialog } from "./dialog.js";
import { beginSearchBusy, endSearchBusy } from "./searchbusy.js";

// One search across the two things the archive is actually about: the students
// placed and the companies that placed them. Both halves come from the endpoints
// that already exist (`/api/students?q=` scores rows with the fuzzy matcher in
// netlify/functions/lib/search.mjs, `/api/companies?q=` filters by name), so this
// adds no server work and no second matcher.

const MIN_QUERY = 2;
const DEBOUNCE_MS = 300;
const RESULT_LIMIT = 5;

const MAGNIFIER_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/></svg>`;
const CLOSE_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`;

function groupTitleHtml(label, count) {
  return `<p class="site-search-group-title">${escapeHtml(label)}<span class="num">${count}</span></p>`;
}

function studentRowHtml(s) {
  const meta = [s.enrollment_no, s.branch, s.batch].filter(Boolean).join(" · ");
  return `<button type="button" class="site-search-row" data-kind="student" data-key="${escapeHtml(s.student_key || "")}">
    <span class="site-search-row-main">${escapeHtml(s.name || "")}</span>
    <span class="site-search-row-meta">${escapeHtml(meta)}${meta ? " · " : ""}${escapeHtml(s.company || "")}</span>
  </button>`;
}

function companyRowHtml(c) {
  const offers = Number(c.offers_count || 0);
  const students = Number(c.students_count || 0);
  const meta = `${offers} ${offers === 1 ? "offer" : "offers"} · ${students} ${students === 1 ? "student" : "students"}`;
  return `<button type="button" class="site-search-row" data-kind="company" data-name="${escapeHtml(c.company || "")}">
    <span class="site-search-row-main">${escapeHtml(c.company || "")}</span>
    <span class="site-search-row-meta num">${escapeHtml(meta)}</span>
  </button>`;
}

function pendingHtml() {
  const skel = `<div class="site-search-skel" aria-hidden="true"><span class="skeleton-line" style="width:58%"></span><span class="skeleton-line" style="width:32%"></span></div>`;
  return `<p class="site-search-status" role="status">Searching…</p>${skel}${skel}${skel}`;
}

export function mountSiteSearch({ row, headerEl, onNavigate }) {
  // The field sits inside the tab strip so it is at the top of the page and stays
  // there when the header tucks. It is absolutely positioned over the strip, so
  // opening it cannot move anything.
  const field = document.createElement("form");
  field.className = "site-search";
  field.setAttribute("role", "search");
  field.setAttribute("novalidate", "");
  field.innerHTML = `
    <span class="site-search-glyph" aria-hidden="true">${MAGNIFIER_ICON}</span>
    <input class="site-search-input" type="search" name="q" placeholder="Students or companies" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="search" aria-label="Search students and companies" aria-controls="site-search-results">
    <span class="site-search-spinner" aria-hidden="true"></span>
    <button type="button" class="site-search-close" aria-label="Close search">${CLOSE_ICON}</button>`;
  row.appendChild(field);

  const button = document.createElement("button");
  button.type = "button";
  button.className = "nav-search-btn";
  button.setAttribute("aria-label", "Search students and companies");
  button.setAttribute("aria-expanded", "false");
  button.innerHTML = MAGNIFIER_ICON;
  row.appendChild(button);

  // Results hang off the page, not off the header: the header has a backdrop
  // filter, which would make it the containing block for a fixed child.
  const panel = document.createElement("div");
  panel.className = "site-search-panel";
  panel.dataset.state = "idle";
  panel.innerHTML = `<div class="site-search-results" id="site-search-results" data-results aria-live="polite"></div>`;
  document.body.appendChild(panel);

  const input = field.querySelector(".site-search-input");
  const resultsEl = panel.querySelector("[data-results]");
  const closeBtn = field.querySelector(".site-search-close");

  let open = false;
  let pushedEntry = false;
  let controller = null;
  let debounceTimer = 0;
  let lastRenderedQuery = "";

  function positionPanel() {
    const bottom = Math.round(headerEl.getBoundingClientRect().bottom);
    panel.style.setProperty("--site-search-top", `${bottom}px`);
  }

  function setState(next) {
    panel.dataset.state = next;
  }

  function abortInFlight() {
    if (controller) {
      controller.abort();
      controller = null;
    }
  }

  function clearResults() {
    resultsEl.innerHTML = "";
    setState("idle");
    lastRenderedQuery = "";
  }

  function openSearch() {
    if (open) return;
    open = true;
    row.classList.add("is-search-open");
    button.setAttribute("aria-expanded", "true");
    document.documentElement.classList.add("has-site-search");
    positionPanel();
    if (!pushedEntry) {
      history.pushState({ usardSearch: true }, "");
      pushedEntry = true;
    }
    input.value = "";
    clearResults();
    input.focus({ preventScroll: true });
  }

  function finishClose() {
    open = false;
    clearTimeout(debounceTimer);
    abortInFlight();
    row.classList.remove("is-search-open");
    button.setAttribute("aria-expanded", "false");
    document.documentElement.classList.remove("has-site-search");
    clearResults();
    input.blur();
    button.focus({ preventScroll: true });
  }

  // Closing the field must not re-render the page. Opening pushed a history entry
  // for exactly this reason: Back closes the field instead of leaving the page, and
  // the router skips its re-render while `has-site-search` is on the root, so the
  // list behind the panel is not refetched on the way out.
  function closeSearch({ fromHistory = false } = {}) {
    if (!open) return;
    const hadEntry = pushedEntry;
    pushedEntry = false;
    if (hadEntry && !fromHistory) {
      history.back();
      return;
    }
    finishClose();
  }

  function renderResults(query, students, companies) {
    const sItems = (students && students.items) || [];
    const cItems = (companies && companies.items) || [];
    if (sItems.length === 0 && cItems.length === 0) {
      resultsEl.innerHTML = `<p class="site-search-empty">Nothing matches “${escapeHtml(query)}”. Try a name, an enrollment number or a company.</p>`;
      setState("empty");
      return;
    }
    const parts = [];
    if (sItems.length > 0) {
      parts.push(groupTitleHtml("Students", sItems.length));
      parts.push(sItems.map(studentRowHtml).join(""));
    }
    if (cItems.length > 0) {
      parts.push(groupTitleHtml("Companies", cItems.length));
      parts.push(cItems.map(companyRowHtml).join(""));
    }
    resultsEl.innerHTML = parts.join("");
    setState("results");
  }

  async function runSearch(query) {
    abortInFlight();
    controller = new AbortController();
    const { signal } = controller;
    const trimmed = query.trim();
    lastRenderedQuery = trimmed;
    beginSearchBusy();
    if (panel.dataset.state !== "results") {
      resultsEl.innerHTML = pendingHtml();
      setState("pending");
    }
    try {
      const [students, companies] = await Promise.all([
        getJson("/api/students", { q: trimmed, limit: RESULT_LIMIT, sort: "post_date", dir: "desc" }, signal),
        getJson("/api/companies", { q: trimmed, limit: RESULT_LIMIT }, signal),
      ]);
      if (signal.aborted) return;
      renderResults(trimmed, students, companies);
    } catch (err) {
      if (err?.name === "AbortError") return;
      resultsEl.innerHTML = `<div class="site-search-error"><p>Search could not run.</p><button type="button" class="btn btn-sm" data-search-retry>Try again</button></div>`;
      setState("error");
      resultsEl.querySelector("[data-search-retry]")?.addEventListener("click", () => runSearch(lastRenderedQuery));
    } finally {
      endSearchBusy();
    }
  }

  function onInput() {
    const query = input.value.trim();
    clearTimeout(debounceTimer);
    if (query.length < MIN_QUERY) {
      abortInFlight();
      clearResults();
      return;
    }
    if (query === lastRenderedQuery) return;
    debounceTimer = window.setTimeout(() => runSearch(query), DEBOUNCE_MS);
  }

  function moveFocus(delta) {
    const rows = [...resultsEl.querySelectorAll("[data-kind]")];
    if (rows.length === 0) return;
    const current = rows.indexOf(document.activeElement);
    const next = current === -1 ? (delta > 0 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, current + delta));
    rows[next].focus();
  }

  function activate(rowEl) {
    if (!rowEl) return;
    const kind = rowEl.dataset.kind;
    if (kind === "student") {
      const key = rowEl.dataset.key;
      closeSearch({ fromHistory: true });
      if (key) openStudentDialog(key, button);
      return;
    }
    const name = rowEl.dataset.name || "";
    closeSearch({ fromHistory: true });
    if (name) onNavigate(`/companies?company=${encodeURIComponent(name)}`);
  }

  button.addEventListener("click", openSearch);
  closeBtn.addEventListener("click", () => closeSearch());
  field.addEventListener("submit", (event) => {
    event.preventDefault();
    clearTimeout(debounceTimer);
    const query = input.value.trim();
    if (query.length >= MIN_QUERY) runSearch(query);
  });
  input.addEventListener("input", onInput);
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(1);
    } else if (event.key === "Enter" && panel.dataset.state === "results") {
      const first = resultsEl.querySelector("[data-kind]");
      if (first && input.value.trim() === lastRenderedQuery) {
        event.preventDefault();
        activate(first);
      }
    }
  });
  field.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeSearch();
    } else if (event.key === "ArrowDown" && event.target !== input) {
      event.preventDefault();
      moveFocus(1);
    } else if (event.key === "ArrowUp" && event.target !== input) {
      event.preventDefault();
      moveFocus(-1);
    }
  });
  resultsEl.addEventListener("click", (event) => {
    const rowEl = event.target.closest("[data-kind]");
    if (rowEl) activate(rowEl);
  });
  window.addEventListener("popstate", () => {
    if (open) {
      pushedEntry = false;
      finishClose();
    }
  });
  window.addEventListener("resize", () => {
    if (open) positionPanel();
  });

  return {
    destroy() {
      clearTimeout(debounceTimer);
      abortInFlight();
      panel.remove();
      field.remove();
      button.remove();
    },
  };
}
