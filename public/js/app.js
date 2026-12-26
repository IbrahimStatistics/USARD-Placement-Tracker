import { createRouter } from "./router.js";
import { renderHeader } from "./components/header.js";
import { attachSwipeNavigation } from "./components/swipe.js";
import { prefersReducedMotion } from "./components/motion.js";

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

let themeTimer = 0;
export function toggleTheme() {
  const next = getCurrentTheme() === "dark" ? "light" : "dark";
  try { localStorage.setItem(THEME_KEY, next); } catch { /* ignore */ }
  const html = document.documentElement;
  if (!prefersReducedMotion()) {
    clearTimeout(themeTimer);
    html.classList.add("theme-transition");
    themeTimer = window.setTimeout(() => html.classList.remove("theme-transition"), 160);
  }
  applyTheme(next);
  document.dispatchEvent(new CustomEvent("themechange", { detail: { theme: next } }));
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
    onToggleTheme: toggleTheme,
    onPrint: () => window.print(),
  });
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
    return renderFn(mainEl, route.params);
  },
});

attachSwipeNavigation({ mainEl, navigate: (href) => router.navigate(href) });
