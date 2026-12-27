import { escapeHtml } from "../format.js";
import { prefersReducedMotion } from "./motion.js";
import { hrefWith, readState } from "../state.js";
import { mountSiteSearch } from "./sitesearch.js";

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

export function renderHeader(slot, { activeRoute, getTheme, onToggleTheme, onPrint, onNavigate }) {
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
        <div class="header-nav-row">
          <nav class="header-nav" aria-label="Primary"><span class="nav-indicator" aria-hidden="true"></span>${linksHtml}</nav>
        </div>
        <div class="header-controls">
          <button type="button" class="btn btn-icon" data-action="theme" aria-label="Switch to ${theme === "dark" ? "light" : "dark"} theme" title="Toggle theme">${themeIconMarkup(theme)}</button>
          <button type="button" class="btn btn-icon" data-action="print" aria-label="Print this page" title="Print">${PRINT_ICON}</button>
        </div>
      </div>
      <div class="progress-rail" aria-hidden="true"><div class="progress-bar" id="top-progress-bar"></div></div>
    </header>
  `;

  // The universal search lives in the tab strip, which is the one part of the
  // header that stays on screen when it tucks on a phone.
  const navRow = slot.querySelector(".header-nav-row");
  const headerElRef = slot.querySelector(".site-header");
  const siteSearch = mountSiteSearch({
    row: navRow,
    headerEl: headerElRef,
    onNavigate: (href) => { if (typeof onNavigate === "function") onNavigate(href); },
  });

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

  // Breathing room kept at both ends of the strip, so the tab you land on is never
  // flush against the edge or tucked under the search button that sits next to it.
  const REVEAL_PAD = 12;

  /**
   * Scroll the tab strip itself, never the page, until the active tab is wholly
   * inside it. Does nothing when the tab is already fully visible, so tapping the
   * tab you are on does not nudge the strip. The indicator is positioned in the
   * strip's own coordinate space, so it stays glued to its tab while the strip
   * scrolls and they finish together.
   */
  function revealActiveTab({ smooth = true } = {}) {
    const cur = nav?.querySelector('[aria-current="page"]');
    if (!cur || !nav) return;
    if (nav.scrollWidth <= nav.clientWidth + 1) return;
    const box = nav.getBoundingClientRect();
    const tab = cur.getBoundingClientRect();
    const leftLimit = box.left + REVEAL_PAD;
    const rightLimit = box.right - REVEAL_PAD;
    let delta = 0;
    if (tab.left < leftLimit) delta = tab.left - leftLimit;
    else if (tab.right > rightLimit) delta = tab.right - rightLimit;
    if (Math.abs(delta) < 1) return;
    const max = nav.scrollWidth - nav.clientWidth;
    const target = Math.max(0, Math.min(max, nav.scrollLeft + delta));
    if (Math.abs(target - nav.scrollLeft) < 1) return;
    nav.scrollTo({ left: target, behavior: smooth && !prefersReducedMotion() ? "smooth" : "auto" });
  }

  function setActive(name) {
    for (const a of slot.querySelectorAll("[data-nav-name]")) {
      if (a.getAttribute("data-nav-name") === name) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    // One frame, one layout pass: reveal the tab and place the pill on it in the
    // same tick, so the highlight and the strip never disagree about which tab
    // is current.
    requestAnimationFrame(() => {
      revealActiveTab();
      moveIndicator();
    });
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
  printBtn.addEventListener("click", () => onPrint(printBtn));
  document.addEventListener("themechange", syncThemeButton);
  document.addEventListener("filterschange", syncNavLinks);
  // A resize can leave the active tab clipped: put it back in view without a
  // glide, since the user did not navigate.
  window.addEventListener("resize", () => { revealActiveTab({ smooth: false }); moveIndicator(); });
  requestAnimationFrame(() => { revealActiveTab({ smooth: false }); moveIndicator(); });

  // On a phone the tab strip stays pinned while the title and the two buttons tuck
  // above the top edge once you scroll down, and come back when you scroll up. The
  // header keeps its height the whole time, so nothing below it moves.
  const headerEl = slot.querySelector(".site-header");
  const navEl = slot.querySelector(".header-nav");
  const COMPACT_AT = 64;

  // How far the header has to slide up to leave only the tab strip showing. Read
  // from the layout instead of guessing, so a wrapped row at a narrow width still
  // lines the tabs up with the top edge.
  function measureShift() {
    if (!headerEl || !navEl) return;
    // Leave a few pixels of the gap above the tabs so the strip does not sit flush
    // against the top edge of the screen.
    const shift = Math.round(navEl.getBoundingClientRect().top - headerEl.getBoundingClientRect().top) - 6;
    headerEl.style.setProperty("--compact-shift", `${shift}px`);
  }

  const FLIP_AT = 24;
  let compact = false;
  let lastY = window.scrollY;
  let acc = 0;
  let ticking = false;

  function setCompact(next) {
    if (next === compact || !headerEl) return;
    compact = next;
    headerEl.dataset.compact = next ? "true" : "false";
  }

  function readScroll() {
    ticking = false;
    // While the search field is open the header stays where it is, so the field
    // and the results under it do not move while someone is typing.
    if (navRow && navRow.classList.contains("is-search-open")) { acc = 0; return; }
    const y = window.scrollY;
    const dy = y - lastY;
    if (dy === 0) return;
    lastY = y;
    if (y <= COMPACT_AT) { acc = 0; setCompact(false); return; }
    // Ignore the bounce past the end of the page.
    if (y + window.innerHeight >= document.documentElement.scrollHeight - 2) { acc = 0; return; }
    // Travel in one direction has to add up before the header moves, so a wobble
    // in the middle of a fling cannot flip it back and forth.
    acc = (acc === 0 || Math.sign(dy) === Math.sign(acc)) ? acc + dy : dy;
    if (acc > FLIP_AT) { acc = 0; setCompact(true); }
    else if (acc < -FLIP_AT) { acc = 0; setCompact(false); }
  }

  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(readScroll);
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", measureShift);
  requestAnimationFrame(measureShift);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measureShift).catch(() => {});

  return {
    setActive,
    destroy() {
      siteSearch.destroy();
      document.removeEventListener("themechange", syncThemeButton);
      document.removeEventListener("filterschange", syncNavLinks);
      window.removeEventListener("resize", moveIndicator);
      window.removeEventListener("resize", measureShift);
      window.removeEventListener("scroll", onScroll);
    },
  };
}
