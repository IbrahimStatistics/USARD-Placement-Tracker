import { isProgressActive, motionMs, prefersReducedMotion } from "./motion.js";

export const SHEET_DISMISS_PX = 96;

export const SWIPE_DESTINATIONS = [
  { name: "overview", href: "/" },
  { name: "students", href: "/students" },
  { name: "companies", href: "/companies" },
  { name: "timeline", href: "/timeline" },
  { name: "about", href: "/about" },
];

export function evaluateSwipe(
  { x: startX, y: startY },
  { x: endX, y: endY },
  { currentIndex, viewportW, minDist = 60, ratio = 1.5, edgePx = 24 } = {}
) {
  if (!Number.isInteger(currentIndex) || currentIndex < 0 || currentIndex >= SWIPE_DESTINATIONS.length) {
    return { action: "ignore", reason: "unsupported-route" };
  }
  if (Number.isFinite(viewportW) && (startX < edgePx || startX > viewportW - edgePx)) {
    return { action: "ignore", reason: "edge" };
  }
  const dx = endX - startX;
  const dy = endY - startY;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < minDist) return { action: "ignore", reason: "short" };
  if (absX < absY * ratio) return { action: "ignore", reason: "vertical" };

  if (dx < 0) {
    if (currentIndex >= SWIPE_DESTINATIONS.length - 1) return { action: "ignore", reason: "end" };
    return { action: "navigate", direction: "next", targetIndex: currentIndex + 1, target: SWIPE_DESTINATIONS[currentIndex + 1] };
  }
  if (currentIndex <= 0) return { action: "ignore", reason: "start" };
  return { action: "navigate", direction: "prev", targetIndex: currentIndex - 1, target: SWIPE_DESTINATIONS[currentIndex - 1] };
}

/** A sheet drag is a mostly vertical pull downwards. Anything else is left to the page. */
export function evaluateSheetDrag(start, move, { ratio = 1.2 } = {}) {
  const dy = move.y - start.y;
  const dx = move.x - start.x;
  if (!Number.isFinite(dy) || dy <= 0) return { action: "ignore", reason: "up" };
  if (Math.abs(dx) > dy * ratio) return { action: "ignore", reason: "horizontal" };
  return { action: "drag", dy };
}

/** Past a quarter of the sheet, or a plain 96px, letting go dismisses it. */
export function shouldDismissSheet(dy, surfaceHeight, { minPx = SHEET_DISMISS_PX, fraction = 0.25 } = {}) {
  if (!Number.isFinite(dy) || dy <= 0) return false;
  const height = Number.isFinite(surfaceHeight) && surfaceHeight > 0 ? surfaceHeight : 0;
  return dy >= Math.max(minPx, height * fraction);
}

/** A drag that starts on a control is that control's, not the sheet's. */
export function isSheetControl(target) {
  return Boolean(target && target.closest && target.closest("a, button, input, select, textarea, label, [role='button']"));
}

/**
 * Follow the finger as a sheet is pulled down and dismiss it past the threshold, or let it
 * spring back. The body only starts a drag from its top, so a scroll is never stolen.
 */
export function attachSheetDrag(surfaceEl, { onDismiss, scrollEl = null } = {}) {
  let start = null;
  let dy = 0;

  function onStart(e) {
    start = null;
    if (!e.touches || e.touches.length !== 1) return;
    if (isSheetControl(e.target)) return;
    if (scrollEl && scrollEl.scrollTop > 0) return;
    const t = e.touches[0];
    start = { x: t.clientX, y: t.clientY };
    dy = 0;
  }

  function onMove(e) {
    if (!start || !e.touches || e.touches.length !== 1) return;
    const t = e.touches[0];
    const result = evaluateSheetDrag(start, { x: t.clientX, y: t.clientY });
    if (result.action !== "drag") return;
    dy = result.dy;
    surfaceEl.style.transition = "none";
    surfaceEl.style.transform = `translate3d(0, ${dy}px, 0)`;
    if (e.cancelable) e.preventDefault();
  }

  function onEnd() {
    if (!start) return;
    const dragged = dy;
    start = null;
    dy = 0;
    surfaceEl.style.transition = "";
    if (shouldDismissSheet(dragged, surfaceEl.getBoundingClientRect().height)) {
      surfaceEl.style.transform = "translate3d(0, 100%, 0)";
      surfaceEl.style.opacity = "0";
      if (typeof onDismiss === "function") onDismiss();
      return;
    }
    surfaceEl.style.transform = "";
  }

  surfaceEl.addEventListener("touchstart", onStart, { passive: true });
  surfaceEl.addEventListener("touchmove", onMove, { passive: false });
  surfaceEl.addEventListener("touchend", onEnd);
  surfaceEl.addEventListener("touchcancel", onEnd);

  return () => {
    surfaceEl.removeEventListener("touchstart", onStart);
    surfaceEl.removeEventListener("touchmove", onMove);
    surfaceEl.removeEventListener("touchend", onEnd);
    surfaceEl.removeEventListener("touchcancel", onEnd);
  };
}

export function isInsideHorizontalScroller(target, stopEl) {
  let el = target && target.nodeType === 1 ? target : target?.parentElement || null;
  while (el && el !== stopEl && el !== document.body && el !== document.documentElement) {
    if (el.scrollWidth > el.clientWidth + 4) return true;
    el = el.parentElement;
  }
  return false;
}

export function isSwipeBlocked(mainEl) {
  if (document.querySelector('[role="dialog"], .dialog-backdrop, .combo-panel--sheet')) return true;
  if (isProgressActive()) return true;
  if (mainEl && mainEl.querySelector('.skeleton-card, .skeleton-row, .students-skeleton-row, [aria-busy="true"]')) {
    return true;
  }
  return false;
}

export function focusMainHeading(mainEl) {
  const h1 = mainEl?.querySelector("h1");
  if (!h1) return;
  if (!h1.hasAttribute("tabindex")) h1.setAttribute("tabindex", "-1");
  h1.focus({ preventScroll: true });
}

function getCurrentIndex(pathname) {
  const clean = (pathname || "/").replace(/\/+$/, "") || "/";
  return SWIPE_DESTINATIONS.findIndex((d) => d.href === clean);
}

function syncActiveTab(targetHref) {
  for (const link of document.querySelectorAll(".header-nav .nav-link")) {
    if (link.getAttribute("href") === targetHref) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

export function attachSwipeNavigation({ mainEl, navigate }) {
  let start = null;
  let animating = false;
  let outTimer = 0;
  let inTimer = 0;

  function isFinePointer() {
    return typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
  }

  function clearTimers() {
    clearTimeout(outTimer);
    clearTimeout(inTimer);
  }

  function onTouchStart(e) {
    start = null;
    if (animating || isFinePointer()) return;
    if (!e.touches || e.touches.length !== 1) return;
    const idx = getCurrentIndex(window.location.pathname);
    if (idx === -1) return;
    if (isSwipeBlocked(mainEl)) return;
    const t = e.touches[0];
    if (t.clientX < 24 || t.clientX > window.innerWidth - 24) return;
    if (isInsideHorizontalScroller(e.target, mainEl)) return;
    start = { x: t.clientX, y: t.clientY, idx };
  }

  function onTouchCancel() {
    start = null;
  }

  function onTouchEnd(e) {
    if (!start || animating || isFinePointer()) { start = null; return; }
    if (!e.changedTouches || e.changedTouches.length !== 1) { start = null; return; }
    const origin = start;
    start = null;
    if (isSwipeBlocked(mainEl)) return;
    const t = e.changedTouches[0];
    const result = evaluateSwipe(
      origin,
      { x: t.clientX, y: t.clientY },
      { currentIndex: origin.idx, viewportW: window.innerWidth }
    );
    if (result.action !== "navigate") return;

    const outCls = result.direction === "next" ? "swipe-out-left" : "swipe-out-right";
    const inCls = result.direction === "next" ? "swipe-in-from-right" : "swipe-in-from-left";

    if (prefersReducedMotion()) {
      Promise.resolve(navigate(result.target.href)).then(() => focusMainHeading(mainEl));
      return;
    }

    animating = true;
    syncActiveTab(result.target.href);
    mainEl.classList.remove("swipe-out-left", "swipe-out-right", "swipe-in-from-right", "swipe-in-from-left");
    mainEl.classList.add(outCls);
    clearTimers();
    const step = motionMs(2);
    outTimer = window.setTimeout(async () => {
      mainEl.classList.remove(outCls);
      // The swipe plays its own out and in, so the router must not add a
      // second, different transition in between them.
      await navigate(result.target.href, { motion: false });
      mainEl.classList.add(inCls);
      focusMainHeading(mainEl);
      inTimer = window.setTimeout(() => {
        mainEl.classList.remove(inCls);
        animating = false;
      }, step);
    }, step);
  }

  document.addEventListener("touchstart", onTouchStart, { passive: true });
  document.addEventListener("touchend", onTouchEnd, { passive: true });
  document.addEventListener("touchcancel", onTouchCancel, { passive: true });

  return () => {
    clearTimers();
    document.removeEventListener("touchstart", onTouchStart);
    document.removeEventListener("touchend", onTouchEnd);
    document.removeEventListener("touchcancel", onTouchCancel);
  };
}
