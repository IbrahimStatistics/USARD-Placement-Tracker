import { escapeHtml } from "../format.js";
import { hrefWith, readState } from "../state.js";

const NAV_ITEMS = [
  { name: "overview", label: "Overview", path: "/" },
  { name: "students", label: "Students", path: "/students" },
  { name: "companies", label: "Companies", path: "/companies" },
  { name: "timeline", label: "Timeline", path: "/timeline" },
  { name: "about", label: "About this data", path: "/about" },
];

const SUN_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>`;
const MOON_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>`;
const PRINT_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>`;

export function themeIconMarkup(theme) {
  return theme === "dark" ? SUN_ICON : MOON_ICON;
}

export function renderHeader(slot, { activeRoute, getTheme, onToggleTheme, onPrint }) {
  const initialState = readState(window.location.search);
  const linksHtml = NAV_ITEMS.map((item) => {
    const current = item.name === activeRoute ? ` aria-current="page"` : "";
    return `<a class="nav-link" data-nav-name="${item.name}" data-nav-path="${item.path}" href="${escapeHtml(hrefWith(item.path, initialState))}"${current}>${item.label}</a>`;
  }).join("");

  const theme = getTheme();
  slot.innerHTML = `
    <header class="site-header">
      <div class="container header-inner">
        <a class="brand" data-nav-path="/" href="${escapeHtml(hrefWith("/", initialState))}">USARD Placement Tracker</a>
        <nav class="header-nav" aria-label="Primary"><span class="nav-indicator" aria-hidden="true"></span>${linksHtml}</nav>
        <div class="header-controls">
          <button type="button" class="btn btn-icon" data-action="theme" aria-label="Switch to ${theme === "dark" ? "light" : "dark"} theme" title="Toggle theme">${themeIconMarkup(theme)}</button>
          <button type="button" class="btn btn-icon" data-action="print" aria-label="Print this page" title="Print">${PRINT_ICON}</button>
        </div>
      </div>
      <div class="progress-rail" aria-hidden="true"><div class="progress-bar" id="top-progress-bar"></div></div>
    </header>
  `;

  const themeBtn = slot.querySelector('[data-action="theme"]');
  const printBtn = slot.querySelector('[data-action="print"]');
  const nav = slot.querySelector(".header-nav");
  const ind = slot.querySelector(".nav-indicator");

  function moveIndicator() {
    const cur = nav?.querySelector('[aria-current="page"]');
    if (!cur || !ind) { if (ind) ind.style.opacity = "0"; return; }
    ind.style.opacity = "1";
    ind.style.width = `${cur.offsetWidth}px`;
    ind.style.transform = `translate3d(${cur.offsetLeft}px, ${cur.offsetTop}px, 0)`;
  }

  function setActive(name) {
    for (const a of slot.querySelectorAll("[data-nav-name]")) {
      if (a.getAttribute("data-nav-name") === name) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    requestAnimationFrame(moveIndicator);
  }

  function syncThemeButton() {
    const t = getTheme();
    themeBtn.innerHTML = themeIconMarkup(t);
    themeBtn.setAttribute("aria-label", `Switch to ${t === "dark" ? "light" : "dark"} theme`);
  }

  function syncNavLinks(event) {
    const nextState = event?.detail || readState(window.location.search);
    for (const a of slot.querySelectorAll("[data-nav-path]")) {
      a.setAttribute("href", hrefWith(a.getAttribute("data-nav-path"), nextState));
    }
  }

  themeBtn.addEventListener("click", () => { onToggleTheme(); syncThemeButton(); });
  printBtn.addEventListener("click", () => onPrint());
  document.addEventListener("themechange", syncThemeButton);
  document.addEventListener("filterschange", syncNavLinks);
  window.addEventListener("resize", moveIndicator);
  requestAnimationFrame(moveIndicator);

  return {
    setActive,
    destroy() {
      document.removeEventListener("themechange", syncThemeButton);
      document.removeEventListener("filterschange", syncNavLinks);
      window.removeEventListener("resize", moveIndicator);
    },
  };
}
