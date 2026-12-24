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

export function staggerList(container, selector, { max = 12, stepMs = 18 } = {}) {
  if (!container || prefersReducedMotion()) return;
  const nodes = [...container.querySelectorAll(selector)];
  if (nodes.length === 0 || nodes.length > 100) return;
  const limit = Math.min(nodes.length, max);
  for (let i = 0; i < limit; i++) {
    nodes[i].style.setProperty("--stagger-delay", `${i * stepMs}ms`);
    nodes[i].classList.remove("is-stagger-in");
  }
  void container.offsetWidth;
  for (let i = 0; i < limit; i++) {
    nodes[i].classList.add("is-stagger-in");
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
  const moved = [];
  for (const el of root.querySelectorAll(sel)) {
    const k = keyAttr ? el.getAttribute(keyAttr) : el.dataset.flipKey || el.textContent;
    const old = prev.get(k);
    if (!old) continue;
    const cur = el.getBoundingClientRect();
    const dx = old.left - cur.left;
    const dy = old.top - cur.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    el.style.transition = "none";
    el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    moved.push(el);
  }
  if (!moved.length) return;
  void root.offsetWidth;
  for (const el of moved) {
    el.style.transition = "transform var(--dur-2) var(--ease-out)";
    el.style.transform = "";
  }
}
