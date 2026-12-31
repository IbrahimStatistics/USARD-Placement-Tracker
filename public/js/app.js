import { createRouter } from "./router.js";
import { renderHeader } from "./components/header.js";
import { attachSwipeNavigation } from "./components/swipe.js";
import { prefetchGet } from "./api.js";
import { readState } from "./state.js";
import { motionMs, prefersReducedMotion } from "./components/motion.js";
import { installPrintHandlers, printTab } from "./components/printdoc.js";
import { initThemeFx, isThemeFxActive } from "./theme-fx-switch.js";

const THEME_KEY = "usard-theme";
const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

export function getSavedTheme() {
  try {
    const val = localStorage.getItem(THEME_KEY);
    return val === "light" || val === "dark" ? val : null;
  } catch {
    return null;
  }
}

export function getCurrentTheme() {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

export function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  syncFavicon(theme);
}

function syncFavicon(theme) {
  const link = document.querySelector('link[rel="icon"][type="image/svg+xml"]');
  if (!link) return;
  const href = theme === "dark" ? "/favicon-dark.svg" : "/favicon-light.svg";
  if (link.getAttribute("href") !== href) link.setAttribute("href", href);
}

function commitTheme(next) {
  applyTheme(next);
  document.dispatchEvent(new CustomEvent("themechange", { detail: { theme: next } }));
}

export function setTheme(next) {
  try { localStorage.setItem(THEME_KEY, next); } catch { /* ignore */ }
  commitTheme(next);
  return next;
}

let themeTimer = 0;
export function toggleTheme() {
  const next = getCurrentTheme() === "dark" ? "light" : "dark";
  try { localStorage.setItem(THEME_KEY, next); } catch { /* ignore */ }

  if (prefersReducedMotion()) {
    commitTheme(next);
    return next;
  }

  // A theme switch is a rare, deliberate act, so a pair of page snapshots is the
  // right price for a whole-page cross-fade from one palette to the other. This is
  // the only view transition on the site: the router never starts one, so tab
  // changes stay compositor-only. The palette is swapped inside the update
  // callback, so the incoming snapshot is painted with the new colours - the
  // charts recolour through their CSS variables with it, nothing is half-drawn.
  if (typeof document.startViewTransition === "function") {
    const vt = document.startViewTransition(() => commitTheme(next));
    // Toggling again mid-fade skips the first transition; that is not an error.
    vt.finished.catch(() => {});
    return next;
  }

  // No View Transitions: the colour cross-fade the site already had.
  const html = document.documentElement;
  clearTimeout(themeTimer);
  html.classList.add("theme-transition");
  themeTimer = window.setTimeout(() => html.classList.remove("theme-transition"), motionMs(1) + 40);
  commitTheme(next);
  return next;
}

if (!getSavedTheme()) {
  applyTheme(mediaQuery.matches ? "dark" : "light");
} else {
  syncFavicon(getCurrentTheme());
}
mediaQuery.addEventListener("change", (event) => {
  if (!getSavedTheme()) {
    const next = event.matches ? "dark" : "light";
    applyTheme(next);
    document.dispatchEvent(new CustomEvent("themechange", { detail: { theme: next } }));
  }
});

const ambientWash = document.createElement("div");
ambientWash.className = "ambient-wash";
ambientWash.setAttribute("aria-hidden", "true");
ambientWash.innerHTML = `<span class="ambient-orb ambient-orb--teal"></span><span class="ambient-orb ambient-orb--neutral"></span>`;
document.body.prepend(ambientWash);

const appRoot = document.getElementById("app");
const skipLink = document.createElement("a");
skipLink.className = "skip-link";
skipLink.href = "#main-content";
skipLink.textContent = "Skip to content";

const headerSlot = document.createElement("div");
headerSlot.className = "site-header-slot";
const mainEl = document.createElement("main");
mainEl.id = "main-content";
mainEl.className = "container page-main";
mainEl.tabIndex = -1;

const footerEl = document.createElement("footer");
footerEl.className = "site-footer";
footerEl.innerHTML = `<div class="container footer-inner"><span>An unofficial student archive. Not affiliated with USARD or its Training and Placement Cell.</span><span>Read-only archive</span></div>`;

appRoot.append(skipLink, headerSlot, mainEl, footerEl);

let headerCtrl = null;

function mountHeader(routeName) {
  if (routeName === "admin") {
    if (headerCtrl) { headerCtrl.destroy(); headerCtrl = null; }
    headerSlot.innerHTML = "";
    footerEl.hidden = true;
    return;
  }
  footerEl.hidden = false;
  if (headerCtrl) { headerCtrl.setActive(routeName); return; }
  headerCtrl = renderHeader(headerSlot, {
    activeRoute: routeName,
    getTheme: getCurrentTheme,
    onToggleTheme: () => { if (!isThemeFxActive()) toggleTheme(); },
    onPrint: (triggerEl) => printTab(triggerEl),
    onNavigate: (href) => router.navigate(href),
  });
}

// Every tab asks the API for its own data on the way in, so a switch waited on the
// network even for a tab opened a moment earlier. Once the page is idle, read the
// other tabs' default views into the cache so switching paints from memory.
const warmedFilters = new Set();

function warmTabData() {
  const state = readState(window.location.search);
  const key = `${state.batch}|${state.branch}`;
  if (warmedFilters.has(key)) return;
  warmedFilters.add(key);
  const run = () => {
    const { batch, branch } = state;
    prefetchGet("/api/meta");
    prefetchGet("/api/stats", { batch, branch });
    prefetchGet("/api/batches", { branch });
    prefetchGet("/api/breakdown", { batch, branch });
    prefetchGet("/api/students", { batch, sort: "post_date", dir: "desc", limit: 25, offset: 0 });
    prefetchGet("/api/companies", { batch, sort: "offers_count", dir: "desc", limit: 25, offset: 0 });
    prefetchGet("/api/timeline", { batch, branch });
  };
  // Let the page's own requests land first: on a slow connection they would
  // otherwise queue behind these.
  const later = () => {
    const go = () => {
      if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(run, { timeout: 2500 });
      else run();
    };
    window.setTimeout(go, 1200);
  };
  if (document.readyState === "complete") later();
  else window.addEventListener("load", later, { once: true });
}

const router = createRouter({
  async onRoute(route, renderFn) {
    mountHeader(route.name);
    mainEl.innerHTML = "";
    if (route.name === "admin") {
      return renderFn(mainEl, {
        ...route.params,
        getTheme: getCurrentTheme,
        onToggleTheme: toggleTheme,
      });
    }
    const cleanup = await renderFn(mainEl, route.params);
    warmTabData();
    return cleanup;
  },
});

installPrintHandlers();
attachSwipeNavigation({ mainEl, navigate: (href) => router.navigate(href) });
initThemeFx({
  selector: '.site-header [data-action="theme"]',
  setTheme,
});
