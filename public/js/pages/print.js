import { getJson } from "../api.js";
import { escapeHtml, formatActiveFilters, formatDash, formatDate, formatDateTimeAsDate } from "../format.js";
import { readState } from "../state.js";

export function renderPrint(root) {
  const defaults = { sort: "name", dir: "asc", limit: 100 };
  const state = readState(window.location.search, defaults);
  const controller = new AbortController();

  root.className = "container page-main";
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

  loadAllPages()
    .then(({ all, total, stats }) => {
      const printed = formatDate(new Date().toISOString().slice(0, 10));
      const updated = formatDateTimeAsDate(stats.last_updated);
      const totalOffers = all.reduce((acc, s) => acc + (s.total_offers || 1), 0);
      const rows = all.map((s) => `<tr>
        <td class="num">${formatDash(s.enrollment_no)}</td>
        <td>${escapeHtml(s.name)}</td>
        <td>${formatDash(s.branch)}</td>
        <td class="num">${formatDash(s.batch)}</td>
        <td>${escapeHtml(s.company)}</td>
        <td>${formatDash(s.role)}</td>
        <td class="col-num">${formatDash(s.compensation_raw)}</td>
        <td class="num">${formatDash(formatDate(s.post_date, s.date_is_approximate))}</td>
      </tr>`).join("");

      root.innerHTML = `
        <section class="panel">
          <div class="print-sheet-header">
            <div class="panel-head" style="margin-bottom:0">
              <div>
                <h1 class="page-title">USARD Placement Tracker — Placed Students</h1>
                <p class="muted" style="font-size:var(--text-sm)">Training and Placement Cell · ${updated ? `Data last updated ${updated}` : "Data not yet loaded"}</p>
              </div>
              <button type="button" class="btn btn-primary no-print" data-print-now>Print sheet</button>
            </div>
            <p class="text-2" style="font-size:var(--text-sm)">Filters: ${escapeHtml(formatActiveFilters(state))} · Date printed: ${printed}</p>
            <p class="text-2 num" style="font-size:var(--text-sm)">Students shown: <strong>${total}</strong> · Combined total offers across shown students: <strong>${totalOffers}</strong></p>
            <p class="caveat-line">Note: Expected compensation figures are company- and role-level estimates, not confirmed individual salary offers.</p>
          </div>
          <div class="table-wrap" style="margin-top:var(--space-4)">
            <table class="data-table">
              <thead><tr><th>Enrollment No</th><th>Name</th><th>Branch</th><th>Batch</th><th>Company</th><th>Role</th><th class="col-num">Comp. (est.)</th><th>Post Date</th></tr></thead>
              <tbody>${rows || '<tr><td colspan="8" class="muted">No matching placed students.</td></tr>'}</tbody>
            </table>
          </div>
        </section>`;
      root.querySelector("[data-print-now]")?.addEventListener("click", () => window.print());
    })
    .catch((err) => {
      if (err?.name === "AbortError") return;
      root.innerHTML = `<section class="panel"><p class="muted">${escapeHtml(err.detail || "Unable to prepare printable sheet.")}</p></section>`;
    });

  return () => controller.abort();
}
