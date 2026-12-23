import { escapeHtml } from "../format.js";
import { hrefWith, readState } from "../state.js";

export function renderNotFound(root) {
  const state = readState(window.location.search);
  root.className = "container page-main";
  root.innerHTML = `
    <section class="panel not-found-panel">
      <h1 class="page-title">404 — Page not found</h1>
      <p class="muted">That page does not exist. <a href="${escapeHtml(hrefWith("/", state))}">Return to Overview</a>.</p>
    </section>
  `;
  return () => {};
}
