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

/**
 * One distance for every sheet. The pull used to be a quarter of the sheet's
 * height, so a company popup full of students needed a much longer pull than a
 * short one; now 96px is 96px whether the sheet holds three rows or thirty.
 * `surfaceHeight` stays in the signature for callers that pass it, and only
 * scales the threshold when a caller asks for a fraction explicitly.
 */
export function shouldDismissSheet(dy, surfaceHeight, { minPx = SHEET_DISMISS_PX, fraction = 0 } = {}) {
  if (!Number.isFinite(dy) || dy <= 0) return false;
  const height = Number.isFinite(surfaceHeight) && surfaceHeight > 0 ? surfaceHeight : 0;
  return dy >= Math.max(minPx, height * fraction);
}

/** A short pull still dismisses if it was fast enough to read as a flick. */
export const SHEET_FLICK_VELOCITY = 0.6; // px per millisecond, downward
export const SHEET_FLICK_MIN_PX = 24;

export function isSheetFlick(samples, dy, { velocity = SHEET_FLICK_VELOCITY, minPx = SHEET_FLICK_MIN_PX } = {}) {
  if (!Array.isArray(samples) || samples.length < 2) return false;
  if (!Number.isFinite(dy) || dy < minPx) return false;
  const last = samples[samples.length - 1];
  let first = samples[0];
  for (let i = samples.length - 1; i >= 0; i--) {
    first = samples[i];
    if (last.t - samples[i].t >= 100) break;
  }
  const dt = last.t - first.t;
  if (!(dt > 0)) return false;
  return (last.y - first.y) / dt >= velocity;
}

/**
 * Fields keep their own gestures: a press-and-drag inside a text input is placing
 * a caret, not pulling the sheet. Everything else - buttons, links, list rows -
 * is left to the drag, which only claims the gesture once the finger has actually
 * moved, so a tap on a row still opens that row and a pull from a row dismisses
 * the sheet.
 */
export function isSheetControl(target) {
  return Boolean(target && target.closest && target.closest("input, textarea, select, [contenteditable='true']"));
}

/**
 * Follow the finger as a sheet is pulled down and dismiss it past the threshold,
 * or let it spring back.
 *
 * The gesture is attached to the whole surface, scroller included, so a pull that
 * starts anywhere - including on the list of students inside a company popup -
 * can dismiss the sheet. The scroller keeps the gesture while it has somewhere to
 * scroll; the sheet takes over the moment the pull is downward and the scroller
 * is at its top, including mid-gesture when the pull reaches the top, and from
 * that point the sheet follows the finger without a jump.
 *
 * Every touchmove is answered without reading layout and without writing style:
 * the scroller's at-top state comes from its own scroll events, and the transform
 * is written once per animation frame, on the compositor.
 */
export const SHEET_SLOP_PX = 6;

export function attachSheetDrag(surfaceEl, { onDismiss, scrollEl = null } = {}) {
  let start = null;
  let dy = 0;
  let dragging = false;
  let frame = 0;
  let scrollerAtTop = true;
  let samples = [];

  const readAtTop = () => {
    if (!scrollEl) return true;
    return scrollEl.scrollTop <= 0;
  };

  const onScroll = () => { scrollerAtTop = readAtTop(); };

  function paint() {
    frame = 0;
    if (!dragging) return;
    surfaceEl.style.transform = `translate3d(0, ${dy}px, 0)`;
  }

  function beginDrag(y) {
    dragging = true;
    surfaceEl.style.transition = "none";
    surfaceEl.style.willChange = "transform";
    // Continue from where the sheet is, not from where the gesture began, so a
    // takeover mid-pull does not jump by the distance already travelled.
    start.y = y - dy;
  }

  function release({ dismiss }) {
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    dragging = false;
    surfaceEl.style.transition = "";
    if (dismiss) {
      surfaceEl.style.transform = "translate3d(0, 100%, 0)";
      surfaceEl.style.opacity = "0";
    } else {
      surfaceEl.style.transform = "";
      surfaceEl.style.opacity = "";
    }
    dy = 0;
    // The layer is only worth holding while something is moving.
    const el = surfaceEl;
    window.setTimeout(() => { el.style.willChange = ""; }, motionMs(2));
  }

  function onStart(e) {
    if (!e.touches || e.touches.length !== 1) { start = null; return; }
    if (isSheetControl(e.target)) { start = null; return; }
    const t = e.touches[0];
    scrollerAtTop = readAtTop();
    start = { x: t.clientX, y: t.clientY, height: surfaceEl.getBoundingClientRect().height };
    dy = 0;
    dragging = false;
    samples = [{ t: e.timeStamp || performance.now(), y: t.clientY }];
  }

  function onMove(e) {
    if (!start) return;
    // A second finger is not part of this gesture: hand the sheet back untouched.
    if (!e.touches || e.touches.length !== 1) {
      const wasDragging = dragging;
      start = null;
      if (wasDragging) release({ dismiss: false });
      return;
    }
    const t = e.touches[0];
    samples.push({ t: e.timeStamp || performance.now(), y: t.clientY });
    if (samples.length > 24) samples.shift();
    if (!dragging) {
      const result = evaluateSheetDrag(start, { x: t.clientX, y: t.clientY });
      if (result.action !== "drag") return;          // upward or sideways: leave it alone
      if (result.dy < SHEET_SLOP_PX) return;         // a tap or a wobble
      if (!scrollerAtTop) return;                    // the list has somewhere to scroll
      beginDrag(t.clientY);
    }
    dy = Math.max(0, t.clientY - start.y);
    if (e.cancelable) e.preventDefault();
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function onEnd() {
    if (!start) return;
    const dragged = dy;
    const height = start.height;
    const wasDragging = dragging;
    start = null;
    if (!wasDragging) return;
    const dismiss = shouldDismissSheet(dragged, height) || isSheetFlick(samples, dragged);
    release({ dismiss });
    if (dismiss && typeof onDismiss === "function") onDismiss();
    samples = [];
  }

  surfaceEl.addEventListener("touchstart", onStart, { passive: true });
  surfaceEl.addEventListener("touchmove", onMove, { passive: false });
  surfaceEl.addEventListener("touchend", onEnd);
  surfaceEl.addEventListener("touchcancel", onEnd);
  if (scrollEl) scrollEl.addEventListener("scroll", onScroll, { passive: true });

  return () => {
    if (frame) cancelAnimationFrame(frame);
    surfaceEl.removeEventListener("touchstart", onStart);
    surfaceEl.removeEventListener("touchmove", onMove);
    surfaceEl.removeEventListener("touchend", onEnd);
    surfaceEl.removeEventListener("touchcancel", onEnd);
    if (scrollEl) scrollEl.removeEventListener("scroll", onScroll);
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
