const REDUCED_MQ = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia(REDUCED_MQ).matches;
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

  function animate(el, key, target, formatFn, { duration = 400 } = {}) {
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
      el.textContent = fmt(t >= 1 ? end : (isInt ? Math.round(val) : Number(val.toFixed(2))));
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
  }, 180);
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

export function fadeOut(el, ms = 100) {
  if (!el || prefersReducedMotion()) return Promise.resolve();
  el.classList.remove("is-fading-in");
  el.classList.add("is-fading-out");
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function fadeIn(el) {
  if (!el) return;
  el.classList.remove("is-fading-out");
  if (prefersReducedMotion()) {
    el.classList.remove("is-fading-in");
    return;
  }
  el.classList.remove("is-fading-in");
  void el.offsetWidth;
  el.classList.add("is-fading-in");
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
