import { escapeHtml } from "../format.js";

export function emptyStateHtml({ title = "Nothing matches", message = "Try adjusting or clearing your filters.", actionLabel = "", actionId = "" }) {
  const btn = actionLabel
    ? `<button type="button" class="btn btn-sm" data-empty-action="${escapeHtml(actionId)}">${escapeHtml(actionLabel)}</button>`
    : "";
  return `<div class="empty-box" role="status">
    <strong>${escapeHtml(title)}</strong>
    <p class="muted">${escapeHtml(message)}</p>
    ${btn}
  </div>`;
}

export function errorStateHtml({ title = "Could not load data", message = "Please try again.", retryId = "retry" }) {
  return `<div class="error-box" role="alert">
    <strong>${escapeHtml(title)}</strong>
    <p class="muted">${escapeHtml(message)}</p>
    <button type="button" class="btn btn-sm" data-retry="${escapeHtml(retryId)}">Retry</button>
  </div>`;
}
