import { renderOverview } from "./pages/overview.js";
import { renderStudents } from "./pages/students.js";
import { renderCompanies } from "./pages/companies.js";
import { renderTimeline } from "./pages/timeline.js";
import { renderAbout } from "./pages/about.js";
import { renderPrint } from "./pages/print.js";
import { renderNotFound } from "./pages/notfound.js";

const PUBLIC_ROUTES = [
  { name: "overview", pattern: /^\/$/, render: renderOverview },
  { name: "students", pattern: /^\/students\/?$/, render: renderStudents },
  { name: "companies", pattern: /^\/companies\/?$/, render: renderCompanies },
  { name: "timeline", pattern: /^\/timeline\/?$/, render: renderTimeline },
  { name: "about", pattern: /^\/about\/?$/, render: renderAbout },
  { name: "print", pattern: /^\/print\/?$/, render: renderPrint },
];

export function matchRoute(pathname) {
  const clean = pathname || "/";
  if (/^\/admin\/?$/.test(clean)) {
    return { name: "admin", params: {}, isAdmin: true };
  }
  for (const r of PUBLIC_ROUTES) {
    const m = clean.match(r.pattern);
    if (m) {
      const params = {};
      if (r.paramName) params[r.paramName] = decodeURIComponent(m[1]);
      return { name: r.name, params, render: r.render, isAdmin: false };
    }
  }
  return { name: "notfound", params: {}, render: renderNotFound, isAdmin: false };
}

export function createRouter({ onRoute }) {
  let cleanup = null;
  let navSeq = 0;

  async function renderCurrent() {
    const seq = ++navSeq;
    if (typeof cleanup === "function") {
      try { cleanup(); } catch { /* ignore */ }
      cleanup = null;
    }
    const route = matchRoute(window.location.pathname);
    let renderFn = route.render;
    if (route.isAdmin) {
      const mod = await import("./admin/admin.js");
      renderFn = mod.render;
    }
    if (seq !== navSeq) return;
    const maybeCleanup = await onRoute(route, renderFn);
    if (seq === navSeq && typeof maybeCleanup === "function") {
      cleanup = maybeCleanup;
    } else if (typeof maybeCleanup === "function") {
      maybeCleanup();
    }
  }

  function navigate(href, { replace = false } = {}) {
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin) {
      window.location.href = href;
      return;
    }
    const target = `${url.pathname}${url.search}${url.hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (target !== current) {
      if (replace) window.history.replaceState({}, "", target);
      else window.history.pushState({}, "", target);
    }
    renderCurrent();
    if (!url.hash) window.scrollTo(0, 0);
  }

  function onClick(event) {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target.closest("a[href]");
    if (!anchor) return;
    if (anchor.hasAttribute("download") || anchor.target === "_blank") return;
    const href = anchor.getAttribute("href");
    if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return;
    const url = new URL(anchor.href, window.location.origin);
    if (url.origin !== window.location.origin) return;
    event.preventDefault();
    navigate(`${url.pathname}${url.search}${url.hash}`);
  }

  function onPopState() {
    renderCurrent();
  }

  document.addEventListener("click", onClick);
  window.addEventListener("popstate", onPopState);
  renderCurrent();

  return {
    navigate,
    refresh: renderCurrent,
    destroy() {
      document.removeEventListener("click", onClick);
      window.removeEventListener("popstate", onPopState);
      if (typeof cleanup === "function") cleanup();
    },
  };
}
