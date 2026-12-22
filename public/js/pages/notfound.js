export function renderNotFound(root) {
  root.className = "container page-main";
  root.innerHTML = `
    <section class="panel not-found-panel">
      <h1 class="page-title">404 — Page not found</h1>
      <p class="muted">That page does not exist. <a href="/">Return to Overview</a>.</p>
    </section>
  `;
  return () => {};
}
