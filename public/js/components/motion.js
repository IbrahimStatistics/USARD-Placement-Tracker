const REDUCED_MQ = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia(REDUCED_MQ).matches;
}

// The one motion scale lives in css/tokens.css. Read it once so a JS-driven
// animation cannot drift away from the CSS transitions next to it.
const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
let durations = null;

function tokenMs(name, fallback) {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return fallback;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!raw) return fallback;
  const value = parseFloat(raw);
  if (!Number.isFinite(value)) return fallback;
  return raw.endsWith("ms") ? value : value * 1000;
}

/** A duration from the same scale, for callers that drive their own timers. */
export function motionMs(step = 2) {
  return scale()[`d${step}`] || scale().d2;
}

function scale() {
  if (!durations) {
    durations = {
      d1: tokenMs("--dur-1", 120),
      d2: tokenMs("--dur-2", 200),
      d3: tokenMs("--dur-3", 240),
    };
  }
  return durations;
}

// Every animation below is transform/opacity only, driven through the Web
// Animations API. That keeps them on the compositor and, just as importantly,
// means nothing has to be flushed with a forced reflow (reading offsetWidth)
// to restart an animation on an element that is already in the document.
function runOnce(el, keyframes, options) {
  if (!el || typeof el.animate !== "function") return null;
  const anim = el.animate(keyframes, { easing: EASE_OUT, fill: "both", ...options });
  anim.finished.then(() => anim.cancel()).catch(() => {});
  return anim;
}

/**
 * The page-change motion: the incoming page fades in from the side it came
 * from. "fade" is the same move without the sideways part.
 */
export function playPageEnter(el, dir) {
  if (!el || prefersReducedMotion()) return null;
  const dx = dir === "right" ? 12 : dir === "left" ? -12 : 0;
  const dy = dir === "fade" ? 4 : 0;
  return runOnce(el, [
    { opacity: 0, transform: `translate3d(${dx}px, ${dy}px, 0)` },
    { opacity: 1, transform: "translate3d(0, 0, 0)" },
  ], { duration: scale().d2 });
}

export function createCountAnimator() {
  const prevValues = new Map();
  const rafIds = new Map();
  const finishers = new Map();

  function cancelKey(key) {
    const id = rafIds.get(key);
    if (id) {
      cancelAnimationFrame(id);
      rafIds.delete(key);
    }
    finishers.delete(key);
  }

  function flushAll() {
    for (const [key, finish] of [...finishers.entries()]) {
      cancelKey(key);
      finish();
    }
  }

  const onVis = () => { if (typeof document !== "undefined" && document.hidden) flushAll(); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);

  function animate(el, key, target, formatFn, { duration = scale().d3 } = {}) {
    if (!el) return;
    cancelKey(key);
    if (target === null || target === undefined || !Number.isFinite(Number(target))) {
      el.textContent = "—";
      prevValues.delete(key);
      return;
    }
    const end = Number(target);
    const hasPrev = prevValues.has(key);
    const start = hasPrev ? prevValues.get(key) : 0;
    const fmt = (v) => {
      const out = formatFn(v);
      return out === null || out === undefined ? "—" : String(out);
    };

    if (prefersReducedMotion() || (typeof document !== "undefined" && document.hidden) || (hasPrev && start === end) || (start === 0 && end === 0)) {
      el.textContent = fmt(end);
      prevValues.set(key, end);
      return;
    }

    const isInt = Number.isInteger(end) && Number.isInteger(start);
    let written = null;
    const startTime = performance.now();
    prevValues.set(key, end);
    finishers.set(key, () => { el.textContent = fmt(end); });

    function tick(now) {
      if (typeof document !== "undefined" && document.hidden) {
        cancelKey(key);
        el.textContent = fmt(end);
        return;
      }
      const elapsed = now - startTime;
      const t = Math.min(1, Math.max(0, elapsed / duration));
      const eased = 1 - ((1 - t) ** 3);
      const val = start + (end - start) * eased;
      const next = fmt(t >= 1 ? end : (isInt ? Math.round(val) : Number(val.toFixed(2))));
      // A tick that would write the same string is a layout invalidation for
      // nothing: on a slow phone most of a count-up's frames are repeats.
      if (next !== written) {
        el.textContent = next;
        written = next;
      }
      if (t < 1) {
        rafIds.set(key, requestAnimationFrame(tick));
      } else {
        cancelKey(key);
      }
    }

    el.textContent = fmt(start);
    rafIds.set(key, requestAnimationFrame(tick));
  }

  function cancelAll() {
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
    for (const id of rafIds.values()) cancelAnimationFrame(id);
    rafIds.clear();
    finishers.clear();
  }

  return { animate, cancelAll };
}

let inFlight = 0;
let hideTimer = 0;

function getBar() {
  return typeof document === "undefined" ? null : document.getElementById("top-progress-bar");
}

export function beginProgress() {
  if (prefersReducedMotion()) return;
  inFlight += 1;
  clearTimeout(hideTimer);
  const bar = getBar();
  if (!bar) return;
  bar.classList.remove("is-done");
  bar.classList.add("is-active");
}

export function finishProgress() {
  if (inFlight > 0) inFlight -= 1;
  if (inFlight > 0) return;
  const bar = getBar();
  if (!bar) return;
  if (prefersReducedMotion()) {
    bar.classList.remove("is-active", "is-done");
    return;
  }
  bar.classList.add("is-done");
  clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    bar.classList.remove("is-active", "is-done");
  }, scale().d2);
}

export function isProgressActive() {
  return inFlight > 0;
}

export function resetProgress() {
  inFlight = 0;
  clearTimeout(hideTimer);
  const bar = getBar();
  if (bar) bar.classList.remove("is-active", "is-done");
}

export function fadeOut(el, ms = scale().d1) {
  if (!el || prefersReducedMotion()) return Promise.resolve();
  el.classList.remove("is-fading-in");
  el.classList.add("is-fading-out");
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function fadeIn(el) {
  if (!el) return;
  el.classList.remove("is-fading-out", "is-fading-in");
  if (prefersReducedMotion()) return;
  if (el.__fadeInAnim) el.__fadeInAnim.cancel();
  const anim = runOnce(el, [{ opacity: 0 }, { opacity: 1 }], { duration: scale().d1 });
  el.__fadeInAnim = anim;
}

export function kpiItemHtml({ key, label, finalText, note, accent = false, title = "" }) {
  const safeTitle = title ? ` title="${title}"` : "";
  const valCls = accent ? "kpi-value kpi-value--accent num" : "kpi-value num";
  return `<div class="kpi-item">
    <span class="kpi-label">${label}</span>
    <span class="sr-only">${finalText}</span>
    <span class="${valCls}" aria-hidden="true" data-count-key="${key}"${safeTitle}>${finalText}</span>
    <span class="kpi-note">${note}</span>
  </div>`;
}

export function staggerList(container, selector, { max = 12, stepMs = 18 } = {}) {
  if (!container || prefersReducedMotion()) return;
  const nodes = [...container.querySelectorAll(selector)];
  if (nodes.length === 0 || nodes.length > 100) return;
  const limit = Math.min(nodes.length, max);
  const duration = scale().d2;
  for (let i = 0; i < limit; i++) {
    runOnce(nodes[i], [
      { opacity: 0, transform: "translate3d(0, 6px, 0)" },
      { opacity: 1, transform: "translate3d(0, 0, 0)" },
    ], { duration, delay: i * stepMs });
  }
}

export function observeReveal(container, selector, { max = 12, stepMs = 18 } = {}) {
  if (!container) return () => {};
  const nodes = [...container.querySelectorAll(selector)].slice(0, max);
  if (nodes.length === 0) return () => {};
  if (prefersReducedMotion() || typeof IntersectionObserver === "undefined") {
    for (const el of nodes) el.classList.add("is-revealed");
    return () => {};
  }
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add("is-revealed");
      io.unobserve(entry.target);
    }
  }, { threshold: 0.08 });
  nodes.forEach((el, idx) => {
    el.classList.add("reveal-item");
    el.style.setProperty("--stagger-delay", `${idx * stepMs}ms`);
    io.observe(el);
  });
  return () => io.disconnect();
}

export function captureRects(root, sel, keyAttr) {
  const m = new Map();
  if (!root || prefersReducedMotion()) return m;
  const els = root.querySelectorAll(sel);
  if (els.length > 100) return m;
  for (const el of els) m.set(keyAttr ? el.getAttribute(keyAttr) : el.dataset.flipKey || el.textContent, el.getBoundingClientRect());
  return m;
}

export function playFlip(root, sel, prev, keyAttr) {
  if (!root || !prev.size || prefersReducedMotion()) return;
  const duration = scale().d2;
  for (const el of root.querySelectorAll(sel)) {
    const k = keyAttr ? el.getAttribute(keyAttr) : el.dataset.flipKey || el.textContent;
    const old = prev.get(k);
    if (!old) continue;
    const cur = el.getBoundingClientRect();
    const dx = old.left - cur.left;
    const dy = old.top - cur.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    runOnce(el, [
      { transform: `translate3d(${dx}px, ${dy}px, 0)` },
      { transform: "translate3d(0, 0, 0)" },
    ], { duration });
  }
}
