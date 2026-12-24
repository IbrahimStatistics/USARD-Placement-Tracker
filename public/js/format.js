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

export function linkifyText(value) {
  const safe = escapeHtml(String(value == null ? "" : value));
  return safe.replace(/\bhttps?:\/\/[^\s<]+/gi, (raw) => {
    const tailMatch = raw.match(/[.,;:!?)\]]+$/);
    const tail = tailMatch ? tailMatch[0] : "";
    const url = tail ? raw.slice(0, -tail.length) : raw;
    if (!url || url.length < 9) return raw;
    return `<a class="inline-link" href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${tail}`;
  });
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

export function formatRelativeAge(isoDate, isApproximate = 0, nowMs = Date.now()) {
  if (!isoDate) return "";
  const m = String(isoDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  const targetMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const now = new Date(nowMs);
  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = Math.round((todayMs - targetMs) / 86400000);
  if (Number(isApproximate) === 1) {
    const months = (now.getUTCFullYear() - Number(m[1])) * 12 + (now.getUTCMonth() - (Number(m[2]) - 1));
    if (months <= 0) return "this month";
    if (months === 1) return "1 month ago";
    if (months < 12) return `${months} months ago`;
    const yrs = Math.floor(months / 12);
    return yrs === 1 ? "1 year ago" : `${yrs} years ago`;
  }
  if (days <= 0) return "Today";
  if (days === 1) return "1 day ago";
  if (days < 7) return `${days} days ago`;
  if (days < 30) {
    const weeks = Math.round(days / 7);
    return weeks === 1 ? "1 week ago" : `${weeks} weeks ago`;
  }
  if (days < 365) {
    const months = Math.round(days / 30);
    return months === 1 ? "1 month ago" : `${months} months ago`;
  }
  const years = Math.round(days / 365);
  return years === 1 ? "1 year ago" : `${years} years ago`;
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

export function formatScopeLine(state = {}) {
  const batch = state.batch || "All batches";
  const branch = state.branch || "All branches";
  return `Batch ${batch} · ${branch}`;
}

export function countActiveFilters(state, defaults = {}) {
  let n = 0;
  for (const key of ["q", "batch", "branch", "company", "offer_type"]) {
    if (state[key] && state[key] !== defaults[key]) n += 1;
  }
  if (state.multi_only && !defaults.multi_only) n += 1;
  return n;
}
