import { renderOverview } from "./pages/overview.js";
import { renderStudents } from "./pages/students.js";
import { renderCompanies } from "./pages/companies.js";
import { renderTimeline } from "./pages/timeline.js";
import { renderAbout } from "./pages/about.js";
import { renderPrint } from "./pages/print.js";
import { renderNotFound } from "./pages/notfound.js";
import { prefersReducedMotion } from "./components/motion.js";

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

const TAB_ORDER = ["overview", "students", "companies", "timeline", "about"];

export function createRouter({ onRoute }) {
  let cleanup = null;
  let navSeq = 0;
  let hasPainted = false;
  let enterTimer = 0;
  let activePath = window.location.pathname;
  let activeName = "";
  const scrollPositions = new Map();

  async function renderCurrent({ restoreScroll = false, toTop = false } = {}) {
    const seq = ++navSeq;
    const route = matchRoute(window.location.pathname);
    const pi = TAB_ORDER.indexOf(activeName);
    const ni = TAB_ORDER.indexOf(route.name);
    const dir = !hasPainted || route.name === activeName ? "" : (pi >= 0 && ni >= 0 ? (ni > pi ? "right" : "left") : "fade");
    const useMotion = Boolean(dir) && !prefersReducedMotion();

    if (typeof cleanup === "function") {
      try { cleanup(); } catch { /* ignore */ }
      cleanup = null;
    }
    activePath = window.location.pathname;
    activeName = route.name;
    let renderFn = route.render;
    if (route.isAdmin) {
      const mod = await import("./admin/admin.js");
      renderFn = mod.render;
    }
    if (seq !== navSeq) return;

    let maybeCleanup;
    const mount = async () => { maybeCleanup = await onRoute(route, renderFn); };
    if (useMotion && typeof document.startViewTransition === "function" && dir !== "fade") {
      document.documentElement.dataset.navDir = dir;
      const vt = document.startViewTransition(mount);
      await vt.updateCallbackDone;
      vt.finished.finally(() => { delete document.documentElement.dataset.navDir; });
    } else {
      await mount();
      if (useMotion) {
        const mainEl = document.getElementById("main-content");
        if (mainEl) {
          const cls = dir === "right" ? "is-enter-r" : dir === "left" ? "is-enter-l" : "is-entering";
          clearTimeout(enterTimer);
          mainEl.classList.remove("is-entering", "is-enter-r", "is-enter-l");
          void mainEl.offsetWidth;
          mainEl.classList.add(cls);
          const done = () => { clearTimeout(enterTimer); mainEl.classList.remove(cls); };
          mainEl.addEventListener("animationend", done, { once: true });
          enterTimer = window.setTimeout(done, 240);
        }
      }
    }
    if (seq === navSeq && typeof maybeCleanup === "function") cleanup = maybeCleanup;
    else if (typeof maybeCleanup === "function") maybeCleanup();
    hasPainted = true;
    if (seq === navSeq) {
      if (restoreScroll) {
        const y = scrollPositions.get(activePath) ?? 0;
        requestAnimationFrame(() => window.scrollTo(0, y));
      } else if (toTop) window.scrollTo(0, 0);
    }
  }

  async function navigate(href, { replace = false } = {}) {
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin) {
      window.location.href = href;
      return;
    }
    scrollPositions.set(activePath, window.scrollY);
    const target = `${url.pathname}${url.search}${url.hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (target !== current) {
      if (replace) window.history.replaceState({}, "", target);
      else window.history.pushState({}, "", target);
    }
    await renderCurrent({ toTop: !url.hash });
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
    // The site search pushes an entry so Back closes it; that pop changes no URL,
    // and re-rendering here would refetch the list behind the open panel.
    if (document.documentElement.classList.contains("has-site-search")) return;
    scrollPositions.set(activePath, window.scrollY);
    renderCurrent({ restoreScroll: true });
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
