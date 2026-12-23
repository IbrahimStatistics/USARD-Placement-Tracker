import { escapeHtml } from "../format.js";
import { donutChartSvg, horizontalBarsSvg, lineChartSvg } from "./svg.js";
import { wireChartInteractions } from "./interact.js";

function tableHtml(headers, rows) {
  const ths = headers.map((h, idx) => `<th scope="col"${idx > 0 ? ' class="col-num"' : ""}>${escapeHtml(h)}</th>`).join("");
  const trs = rows.map((cells) =>
    `<tr>${cells.map((c, idx) => `<td${idx > 0 ? ' class="col-num"' : ""}>${escapeHtml(c)}</td>`).join("")}</tr>`
  ).join("");
  return `<div class="table-wrap"><table class="data-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`;
}

function chartCardMarkup({ id, title, caption, svgHtml, tblHtml, wide = false }) {
  return `<figure class="chart-card${wide ? " chart-card--wide" : ""}" data-chart-card="${id}">
    <div class="chart-head">
      <h3 class="chart-title">${escapeHtml(title)}</h3>
      <button type="button" class="btn btn-sm no-print" data-chart-toggle="${id}" aria-pressed="false">View as table</button>
    </div>
    <div class="chart-svg-wrap" data-chart-view="svg">${svgHtml}</div>
    <div data-chart-view="table" hidden>${tblHtml}</div>
    <figcaption class="chart-caption">${escapeHtml(caption)}</figcaption>
  </figure>`;
}

export function renderOverTimeChart(items) {
  return chartCardMarkup({
    id: "over-time",
    title: "Offers over time",
    caption: "Offers and distinct students recorded per month (ascending).",
    wide: true,
    svgHtml: lineChartSvg({
      rows: items,
      periodKey: "period",
      valueKey: "offers",
      ariaLabel: `Offers over time across ${items.length} months`,
    }),
    tblHtml: tableHtml(["Month", "Offers", "Students"], items.map((r) => [r.period, r.offers, r.students])),
  });
}

export function renderRolesChart(items) {
  const normalized = items.map((r) => ({ role: r.role ?? "Not stated", rawRole: r.role ?? "", offers: r.offers, isNull: r.role === null }));
  return chartCardMarkup({
    id: "roles",
    title: "Top roles",
    caption: "Most frequently recorded roles (top 10 plus unspecified).",
    svgHtml: horizontalBarsSvg({
      rows: normalized,
      labelKey: "role",
      rawLabelKey: "rawRole",
      valueKey: "offers",
      filterType: "role",
      mutedPredicate: (r) => r.isNull,
      ariaLabel: `Top roles bar chart with ${normalized.length} entries`,
    }),
    tblHtml: tableHtml(["Role", "Offers"], normalized.map((r) => [r.role, r.offers])),
  });
}

export function renderPayChart(items) {
  return chartCardMarkup({
    id: "pay",
    title: "Pay distribution",
    caption: "Offers grouped by maximum verified annual LPA band.",
    svgHtml: horizontalBarsSvg({
      rows: items,
      labelKey: "bucket",
      valueKey: "offers",
      mutedPredicate: (r) => r.bucket === "not stated",
      ariaLabel: "Pay distribution by LPA band",
    }),
    tblHtml: tableHtml(["Band (LPA)", "Offers"], items.map((r) => [r.bucket, r.offers])),
  });
}

export function renderRepeatRecruitersChart(items) {
  return chartCardMarkup({
    id: "repeat-recruiters",
    title: "Repeat recruiters",
    caption: "Companies with 2 or more offers (top 10) and batches covered.",
    svgHtml: horizontalBarsSvg({
      rows: items,
      labelKey: "company",
      valueKey: "offers",
      filterType: "company",
      secondaryFn: (r) => `${r.offers} (${r.batches}b)`,
      ariaLabel: `Repeat recruiters chart with ${items.length} companies`,
    }),
    tblHtml: tableHtml(["Company", "Offers", "Batches"], items.map((r) => [r.company, r.offers, r.batches])),
  });
}

export function renderBranchMixChart(items) {
  const normalized = items.map((r) => ({ branch: r.branch ?? "Unspecified", rawBranch: r.branch ?? "", offers: r.offers, students: r.students }));
  return chartCardMarkup({
    id: "branch-mix",
    title: "Branch mix",
    caption: "Offer share by branch for the current selection.",
    svgHtml: donutChartSvg({
      rows: normalized,
      labelKey: "branch",
      rawLabelKey: "rawBranch",
      valueKey: "offers",
      filterType: "branch",
      ariaLabel: "Branch mix of offers",
    }),
    tblHtml: tableHtml(["Branch", "Offers", "Students"], normalized.map((r) => [r.branch, r.offers, r.students])),
  });
}

export function renderAllCharts(container, data, { onFilter } = {}) {
  container.innerHTML = `<div class="charts-grid">
    ${renderOverTimeChart(data.over_time || [])}
    ${renderRolesChart(data.roles || [])}
    ${renderPayChart(data.pay || [])}
    ${renderRepeatRecruitersChart(data.repeat_recruiters || [])}
    ${renderBranchMixChart(data.branch_mix || [])}
  </div>`;

  for (const btn of container.querySelectorAll("[data-chart-toggle]")) {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-chart-toggle");
      const card = container.querySelector(`[data-chart-card="${id}"]`);
      const svgView = card.querySelector('[data-chart-view="svg"]');
      const tblView = card.querySelector('[data-chart-view="table"]');
      const showingTable = btn.getAttribute("aria-pressed") === "true";
      btn.setAttribute("aria-pressed", showingTable ? "false" : "true");
      btn.textContent = showingTable ? "View as table" : "View as chart";
      svgView.hidden = !showingTable;
      tblView.hidden = showingTable;
    });
  }

  wireChartInteractions(container, { onFilter });
}
