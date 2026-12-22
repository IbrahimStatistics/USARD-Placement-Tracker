export const DASH = "—";

export function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatDash(value) {
  if (value === null || value === undefined || value === "") {
    return `<span class="muted" aria-label="Not available">${DASH}</span>`;
  }
  return escapeHtml(value);
}

export function formatDate(isoDate, isApproximate = 0) {
  if (!isoDate) return null;
  const m = String(isoDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(isoDate);
  if (Number(isApproximate) === 1) return `${m[2]}-${m[1]}`;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

export function formatDateTimeAsDate(isoTimestamp) {
  if (!isoTimestamp) return null;
  const m = String(isoTimestamp).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

export function formatNumber(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
  return Number(value).toLocaleString("en-IN");
}

export function formatLpa(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
  const num = Number(value);
  const rounded = Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, "");
  return `${rounded} LPA`;
}

export function formatPercent(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
  const num = Number(value);
  const text = Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, "");
  return `${text}%`;
}

export function pickCurrentBatch(batches) {
  if (!Array.isArray(batches) || batches.length === 0) return null;
  return batches[0];
}

export function formatActiveFilters(state) {
  const parts = [];
  if (state.q) parts.push(`Search: ${state.q}`);
  if (state.batch) parts.push(`Batch: ${state.batch}`);
  if (state.branch) parts.push(`Branch: ${state.branch}`);
  if (state.company) parts.push(`Company: ${state.company}`);
  if (state.offer_type) parts.push(`Offer type: ${state.offer_type}`);
  if (state.multi_only) parts.push("Multiple offers only");
  return parts.length > 0 ? parts.join(" · ") : "None (all records)";
}

export function countActiveFilters(state) {
  let n = 0;
  if (state.q) n += 1;
  if (state.batch) n += 1;
  if (state.branch) n += 1;
  if (state.company) n += 1;
  if (state.offer_type) n += 1;
  if (state.multi_only) n += 1;
  return n;
}
