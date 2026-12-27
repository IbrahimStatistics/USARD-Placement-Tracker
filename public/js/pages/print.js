import { getJson } from "../api.js";
import { escapeHtml, formatActiveFilters, formatDash, formatDate, formatDateTimeAsDate } from "../format.js";
import { readState } from "../state.js";

// A4 portrait with 14mm margins: the printable box is 182mm x 269mm, which is
// about 688 x 1016 CSS px at 96dpi. Each sheet is capped at 267mm and its rows
// are measured into 980px, so a page can never overflow into a blank sheet and
// a page is never three rows deep.
const PAGE_CONTENT_PX = 980;

const COLUMNS = [
  { key: "enrollment_no", label: "Enrollment No", cls: "col-enr" },
  { key: "name", label: "Name", cls: "col-name" },
  { key: "branch", label: "Branch", cls: "col-branch" },
  { key: "batch", label: "Batch", cls: "col-batch" },
  { key: "company", label: "Company", cls: "col-company" },
  { key: "role", label: "Role", cls: "col-role" },
  { key: "compensation_raw", label: "Comp. (est.)", cls: "col-comp" },
  { key: "post_date", label: "Post Date", cls: "col-date" },
];

export function renderPrint(root) {
  const defaults = { sort: "name", dir: "asc", limit: 100 };
  const state = readState(window.location.search, defaults);
  const controller = new AbortController();

  root.className = "container page-main print-main";
  root.innerHTML = `<section class="panel"><p class="muted">Preparing printable placed-students sheet…</p></section>`;

  async function loadAllPages() {
    const baseQuery = {
      q: state.q, batch: state.batch, branch: state.branch,
      company: state.company, offer_type: state.offer_type,
      multi_only: state.multi_only ? "1" : "",
      sort: state.sort, dir: state.dir, limit: 100,
    };
    const [stats, firstPage] = await Promise.all([
      getJson("/api/stats", { batch: state.batch, branch: state.branch }, controller.signal),
      getJson("/api/students", { ...baseQuery, offset: 0 }, controller.signal),
    ]);
    const total = firstPage.total;
    const all = [...firstPage.items];
    const offsets = [];
    for (let offset = 100; offset < total && offset < 5000; offset += 100) offsets.push(offset);
    if (offsets.length > 0) {
      const rest = await Promise.all(offsets.map((offset) => getJson("/api/students", { ...baseQuery, offset }, controller.signal)));
      for (const page of rest) all.push(...page.items);
    }
    return { all, total, stats };
  }

  function cellHtml(s, col) {
    switch (col.key) {
      case "name": return escapeHtml(s.name || "—");
      case "company": return escapeHtml(s.company || "—");
      case "role": return formatDash(s.role);
      case "branch": return formatDash(s.branch);
      case "batch": return formatDash(s.batch);
      case "enrollment_no": return formatDash(s.enrollment_no);
      case "compensation_raw": return formatDash(s.compensation_raw);
      case "post_date": return formatDash(formatDate(s.post_date, s.date_is_approximate));
      default: return "—";
    }
  }

  const rowHtml = (s) => `<tr>${COLUMNS.map((c) => `<td class="${c.cls}${c.cls === "col-comp" ? " num" : ""}">${cellHtml(s, c)}</td>`).join("")}</tr>`;
  const headRowHtml = () => `<tr>${COLUMNS.map((c) => `<th class="${c.cls}${c.cls === "col-comp" ? " col-num" : ""}" scope="col">${c.label}</th>`).join("")}</tr>`;
  const tableHtml = (rows) => `<table class="print-table"><thead>${headRowHtml()}</thead><tbody>${rows.join("")}</tbody></table>`;
  const footHtml = (title, index, pages) => `<footer class="print-page-foot"><span class="print-foot-title">${escapeHtml(title)}</span><span class="print-foot-page">Page ${index + 1} of ${pages}</span></footer>`;

  /**
   * Rows are one line at a fixed height, so a page holds an exact number of them.
   * The chrome around the table (document header, continuation line, table head,
   * footer) is measured once from a probe laid out at the real 182mm width, and
   * the rest is arithmetic. No page can overflow, no row can be split, and the
   * last page is as full as the rest.
   */
  function paginate(rowsHtml, probe, headerHtml, runningTitle) {
    const shell = (head, rows) => `<section class="print-page"><div class="print-page-body">${head}${tableHtml(rows)}</div>${footHtml(runningTitle, 0, 1)}</section>`;
    const pxPerMm = 96 / 25.4;
    const pagePx = 267 * pxPerMm;

    probe.innerHTML = shell(headerHtml, rowsHtml.slice(0, 2));
    const headPx = probe.querySelector(".print-doc-head")?.getBoundingClientRect().height || 0;
    const footPx = probe.querySelector(".print-page-foot")?.getBoundingClientRect().height || 0;
    const tableHeadPx = probe.querySelector("thead")?.getBoundingClientRect().height || 0;
    const rowPx = probe.querySelector("tbody tr")?.getBoundingClientRect().height || 24;

    probe.innerHTML = shell(`<div class="print-cont-head">${escapeHtml(runningTitle)}</div>`, []);
    const contPx = probe.querySelector(".print-cont-head")?.getBoundingClientRect().height || 0;

    const rowsOn = (chrome) => Math.max(1, Math.floor((pagePx - chrome - footPx - tableHeadPx) / rowPx));
    const firstCount = rowsOn(headPx);
    const restCount = rowsOn(contPx);

    const pages = [];
    let i = 0;
    while (i < rowsHtml.length) {
      const take = pages.length === 0 ? firstCount : restCount;
      pages.push(rowsHtml.slice(i, i + take));
      i += take;
    }
    if (pages.length === 0) pages.push([]);
    return { pages, firstCount, restCount, rowPx: Math.round(rowPx) };
  }

  loadAllPages()
    .then(({ all, total, stats }) => {
      const generated = formatDate(new Date().toISOString().slice(0, 10));
      const updated = formatDateTimeAsDate(stats.last_updated);
      const totalOffers = all.reduce((acc, s) => acc + (s.total_offers || 1), 0);
      const filters = formatActiveFilters(state);
      const runningTitle = `USARD Placement Tracker — Placed students · ${filters}`;
      const rowsHtml = all.map(rowHtml);

      const headerHtml = `
        <header class="print-doc-head">
          <div class="print-doc-title">
            <img class="print-mark" src="/favicon.svg" alt="" width="26" height="26">
            <div>
              <h1 class="print-doc-h1">USARD Placement Tracker — Placed Students</h1>
              <p class="print-doc-sub">Unofficial student archive · not affiliated with USARD or its Training &amp; Placement Cell</p>
            </div>
          </div>
          <div class="print-doc-meta">
            <p class="print-doc-fact"><span>Filters</span><b>${escapeHtml(filters)}</b></p>
            <p class="print-doc-fact"><span>Generated</span><b>${generated || "—"}</b></p>
            <p class="print-doc-fact"><span>Data last updated</span><b>${updated || "not loaded"}</b></p>
            <p class="print-doc-fact"><span>Students shown</span><b>${total}</b></p>
            <p class="print-doc-fact"><span>Offers across those students</span><b>${totalOffers}</b></p>
          </div>
          <p class="print-doc-note">Expected compensation is a company- and role-level estimate, not a confirmed individual salary offer. Enrollment numbers are as printed on the announcement, or matched by name against the roll list.</p>
        </header>`;
      // Kept outside the sheet: it is a toolbar for the screen, and the header
      // inside the page has to measure the same here and on paper.
      const actionsHtml = `<div class="print-doc-actions no-print">
        <button type="button" class="btn btn-primary" data-print-now>Print sheet</button>
        <a class="btn" href="/students">Back to the site</a>
      </div>`;

      root.innerHTML = `
        <div class="print-doc">
          ${actionsHtml}
          <div class="print-pages" data-print-pages></div>
          <div class="print-measure" data-print-measure aria-hidden="true"></div>
        </div>`;

      const pagesHost = root.querySelector("[data-print-pages]");
      const probe = root.querySelector("[data-print-measure]");

      if (rowsHtml.length === 0) {
        pagesHost.innerHTML = `<section class="print-page"><div class="print-page-body">${headerHtml}<p class="print-empty">No matching placed students for these filters.</p></div>${footHtml(runningTitle, 0, 1)}</section>`;
        probe.innerHTML = "";
      } else {
        const { pages, firstCount, restCount, rowPx } = paginate(rowsHtml, probe, headerHtml, runningTitle);
        root.dataset.printLayout = `${firstCount}/${restCount}/${rowPx}`;
        pagesHost.innerHTML = pages.map((rows, index) => {
          const head = index === 0 ? headerHtml : `<div class="print-cont-head">${escapeHtml(runningTitle)}</div>`;
          return `<section class="print-page" aria-label="Page ${index + 1} of ${pages.length}"><div class="print-page-body">${head}${tableHtml(rows)}</div>${footHtml(runningTitle, index, pages.length)}</section>`;
        }).join("");
        probe.innerHTML = "";
      }
      root.querySelector("[data-print-now]")?.addEventListener("click", () => window.print());
    })
    .catch((err) => {
      if (err?.name === "AbortError") return;
      root.innerHTML = `<section class="panel"><p class="muted">${escapeHtml(err.detail || "Unable to prepare printable sheet.")}</p></section>`;
    });

  return () => controller.abort();
}
