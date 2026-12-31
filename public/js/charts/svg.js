import { escapeHtml } from "../format.js";

export function niceMax(rawMax) {
  const n = Number(rawMax);
  if (!Number.isFinite(n) || n <= 0) return 1;
  const exp = Math.floor(Math.log10(n));
  const frac = n / (10 ** exp);
  let nice = 10;
  if (frac <= 1) nice = 1;
  else if (frac <= 2) nice = 2;
  else if (frac <= 5) nice = 5;
  return nice * (10 ** exp);
}

export function linearScale(value, domainMax, rangeMax) {
  const d = Number(domainMax);
  const r = Number(rangeMax);
  const v = Number(value);
  if (!Number.isFinite(d) || d <= 0 || !Number.isFinite(v) || !Number.isFinite(r)) return 0;
  return Math.max(0, Math.min(r, (v / d) * r));
}

export function emptyChartSvg(message = "No data for this selection") {
  return `<div class="empty-box"><p class="muted">${escapeHtml(message)}</p></div>`;
}

export function horizontalBarsSvg({ rows, labelKey, valueKey, secondaryFn = null, mutedPredicate = null, filterType = "", rawLabelKey = null, ariaLabel }) {
  if (!Array.isArray(rows) || rows.length === 0) return emptyChartSvg();
  const maxVal = niceMax(Math.max(...rows.map((r) => Number(r[valueKey] || 0))));
  const width = 460;
  const rowH = 44;
  const padTop = 8;
  const padBot = 10;
  const height = padTop + rows.length * rowH + padBot;
  const barMaxW = width - 8;

  const items = rows.map((r, i) => {
    const y = padTop + i * rowH;
    const rawLabel = r[labelKey] === null || r[labelKey] === undefined || r[labelKey] === "" ? "Not stated" : String(r[labelKey]);
    const filterVal = rawLabelKey ? (r[rawLabelKey] ?? "") : (r[labelKey] ?? "");
    const isFilterable = Boolean(filterType && filterVal);
    const val = Number(r[valueKey] || 0);
    const w = val > 0 ? Math.max(2, linearScale(val, maxVal, barMaxW)) : 0;
    const cls = mutedPredicate && mutedPredicate(r) ? "chart-bar-muted" : "chart-bar-accent";
    const rightText = secondaryFn ? secondaryFn(r) : String(val);
    const trunc = rawLabel.length > 38 ? `${rawLabel.slice(0, 37)}…` : rawLabel;
    const markAttrs = `class="chart-mark" data-chart-mark data-mark-label="${escapeHtml(rawLabel)}" data-mark-value="${escapeHtml(rightText)}" data-mark-filter-type="${isFilterable ? escapeHtml(filterType) : ""}" data-mark-filter-val="${isFilterable ? escapeHtml(String(filterVal)) : ""}" role="${isFilterable ? "button" : "img"}" tabindex="-1" aria-label="${escapeHtml(`${rawLabel}: ${rightText}`)}"`;
    return `<g ${markAttrs}>
      <rect class="chart-mark-hit" x="2" y="${y}" width="${width - 4}" height="${rowH - 4}" rx="6"/>
      <text class="chart-axis-text" x="4" y="${y + 14}">${escapeHtml(trunc)}</text>
      <text class="chart-value-text" x="${width - 4}" y="${y + 14}" text-anchor="end">${escapeHtml(rightText)}</text>
      <rect x="4" y="${y + 21}" width="${barMaxW}" height="12" rx="6" fill="var(--hairline)"/>
      ${w > 0 ? `<rect class="${cls}" x="4" y="${y + 21}" width="${w.toFixed(1)}" height="12" rx="6"/>` : ""}
    </g>`;
  }).join("");

  return `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(ariaLabel)}">${items}</svg>`;
}

export function lineChartSvg({ rows, periodKey, valueKey, ariaLabel }) {
  if (!Array.isArray(rows) || rows.length === 0) return emptyChartSvg();
  const width = 640;
  const height = 220;
  const padL = 38;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxVal = niceMax(Math.max(...rows.map((r) => Number(r[valueKey] || 0))));

  const ticks = [0, 0.5, 1].map((t) => {
    const val = Math.round(maxVal * t);
    const y = padT + plotH - t * plotH;
    return `<g>
      <line class="chart-grid-line" x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}"/>
      <text class="chart-axis-text" x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end">${val}</text>
    </g>`;
  }).join("");

  const pts = rows.map((r, i) => {
    const x = rows.length === 1 ? padL + plotW / 2 : padL + (i / (rows.length - 1)) * plotW;
    const y = padT + plotH - linearScale(r[valueKey], maxVal, plotH);
    const offersN = Number(r[valueKey] || 0);
    const stu = r.students !== undefined ? `, ${r.students} ${r.students === 1 ? "student" : "students"}` : "";
    return { x, y, period: String(r[periodKey]), value: offersN, detail: `${offersN} ${offersN === 1 ? "offer" : "offers"}${stu}` };
  });

  const pathD = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const dots = pts.map((p) => `<g class="chart-mark" data-chart-mark data-mark-label="${escapeHtml(p.period)}" data-mark-value="${escapeHtml(p.detail)}" data-mark-x="${p.x.toFixed(1)}" data-mark-y="${p.y.toFixed(1)}" role="img" tabindex="-1" aria-label="${escapeHtml(`${p.period}: ${p.detail}`)}">
    <circle class="chart-mark-hit" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="14"/>
    <circle class="chart-dot" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5"/>
  </g>`).join("");

  const step = Math.max(1, Math.ceil(pts.length / 6));
  const xLabels = pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map((p) => {
    const parts = p.period.split("-");
    const lbl = parts.length === 2 ? `${parts[1]}-${parts[0].slice(2)}` : p.period;
    return `<text class="chart-axis-text" x="${p.x.toFixed(1)}" y="${height - 10}" text-anchor="middle">${escapeHtml(lbl)}</text>`;
  }).join("");

  return `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(ariaLabel)}">
    ${ticks}
    <line class="chart-crosshair" x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" visibility="hidden"/>
    ${pts.length > 1 ? `<path class="chart-line" d="${pathD}"/>` : ""}
    ${dots}
    ${xLabels}
  </svg>`;
}

export function donutChartSvg({ rows, labelKey, valueKey, filterType = "", rawLabelKey = null, ariaLabel }) {
  if (!Array.isArray(rows) || rows.length === 0) return emptyChartSvg();
  const total = rows.reduce((acc, r) => acc + Number(r[valueKey] || 0), 0);
  if (total <= 0) return emptyChartSvg();
  if (rows.length > 5) {
    return horizontalBarsSvg({ rows, labelKey, valueKey, filterType, rawLabelKey, ariaLabel });
  }
  const cx = 100;
  const cy = 100;
  const r = 68;
  const strokeW = 24;
  const circ = 2 * Math.PI * r;
  const colors = ["var(--chart-donut-1)", "var(--chart-donut-2)", "var(--chart-donut-3)", "var(--chart-donut-4)", "var(--chart-donut-5)"];
  let offset = 0;

  const arcLabels = [];
  const slices = rows.map((row, idx) => {
    const lbl = row[labelKey] || "Unspecified";
    const filterVal = rawLabelKey ? (row[rawLabelKey] ?? "") : (row[labelKey] ?? "");
    const isFilterable = Boolean(filterType && filterVal);
    const val = Number(row[valueKey] || 0);
    const frac = val / total;
    const len = frac * circ;
    const pct = Math.round(frac * 100);
    const valText = `${val} ${val === 1 ? "offer" : "offers"} (${pct}%)`;
    const midAngle = ((offset + len / 2) / circ) * 2 * Math.PI - Math.PI / 2;
    if (frac >= 0.06) {
      const lx = cx + r * Math.cos(midAngle);
      const ly = cy + r * Math.sin(midAngle);
      arcLabels.push(`<text class="chart-donut-arc-label" x="${lx.toFixed(1)}" y="${(ly + 3.5).toFixed(1)}" text-anchor="middle" aria-hidden="true">${pct}%</text>`);
    }
    const seg = `<circle class="chart-slice" cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${colors[idx] || colors[4]}" stroke-width="${strokeW}" stroke-dasharray="${len.toFixed(2)} ${circ.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})" data-chart-mark data-mark-label="${escapeHtml(lbl)}" data-mark-value="${escapeHtml(valText)}" data-mark-filter-type="${isFilterable ? escapeHtml(filterType) : ""}" data-mark-filter-val="${isFilterable ? escapeHtml(String(filterVal)) : ""}" role="${isFilterable ? "button" : "img"}" tabindex="-1" aria-label="${escapeHtml(`${lbl}: ${valText}`)}"/>`;
    offset += len;
    return seg;
  }).join("");

  const legend = rows.map((row, idx) => {
    const lbl = row[labelKey] || "Unspecified";
    const val = Number(row[valueKey] || 0);
    return `<span class="chart-legend-item"><span class="chart-swatch" style="background:${colors[idx] || colors[4]}"></span>${escapeHtml(lbl)}: <strong class="num">${val}</strong></span>`;
  }).join("");

  return `<svg class="chart-svg chart-svg--donut" viewBox="0 0 200 200" role="img" aria-label="${escapeHtml(ariaLabel)}">
    ${slices}
    ${arcLabels.join("")}
    <text class="chart-value-text" x="${cx}" y="${cy + 5}" text-anchor="middle" style="font-size:18px;font-weight:700">${total}</text>
  </svg><div class="chart-legend" style="justify-content:center">${legend}</div>`;
}
