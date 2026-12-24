import { prefersReducedMotion } from "../components/motion.js";

function prepChartDrawIn(svg) {
  const bars = [...svg.querySelectorAll(".chart-bar-accent, .chart-bar-muted")];
  const lines = [...svg.querySelectorAll(".chart-line")];
  if (bars.length === 0 && lines.length === 0) return;
  if (prefersReducedMotion() || typeof IntersectionObserver === "undefined") {
    return;
  }
  bars.forEach((b, i) => {
    b.classList.add("chart-bar-draw");
    b.style.transitionDelay = i < 12 ? `${i * 30}ms` : "0ms";
  });
  for (const line of lines) {
    try {
      const len = line.getTotalLength();
      line.style.strokeDasharray = `${len}`;
      line.style.strokeDashoffset = `${len}`;
      line.classList.add("chart-line-draw");
    } catch { /* ignore */ }
  }
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      requestAnimationFrame(() => {
        for (const b of bars) b.classList.add("is-drawn");
        for (const line of lines) line.style.strokeDashoffset = "0";
      });
      io.unobserve(svg);
      io.disconnect();
    }
  }, { threshold: 0.15 });
  io.observe(svg);
}

export function wireChartInteractions(container, { onFilter } = {}) {
  const wraps = container.querySelectorAll(".chart-svg-wrap");

  for (const wrap of wraps) {
    const svg = wrap.querySelector("svg.chart-svg");
    const marks = [...wrap.querySelectorAll("[data-chart-mark]")];
    if (!svg || marks.length === 0) continue;

    let tooltip = wrap.querySelector(".chart-tooltip");
    if (!tooltip) {
      tooltip = document.createElement("div");
      tooltip.className = "chart-tooltip";
      tooltip.setAttribute("role", "tooltip");
      tooltip.hidden = true;
      wrap.appendChild(tooltip);
    }

    const crosshair = svg.querySelector(".chart-crosshair");
    marks.forEach((m, idx) => m.setAttribute("tabindex", idx === 0 ? "0" : "-1"));
    prepChartDrawIn(svg);

    function hideTooltip() {
      tooltip.hidden = true;
      tooltip.classList.remove("is-visible");
      if (crosshair) crosshair.setAttribute("visibility", "hidden");
    }

    function positionTooltip(mark) {
      const wrapRect = wrap.getBoundingClientRect();
      const markRect = mark.getBoundingClientRect();
      const label = mark.getAttribute("data-mark-label") || "";
      const val = mark.getAttribute("data-mark-value") || "";
      tooltip.textContent = val ? `${label}: ${val}` : label;
      tooltip.hidden = false;
      tooltip.classList.add("is-visible");

      const tw = tooltip.offsetWidth || 120;
      const th = tooltip.offsetHeight || 30;
      const cx = (markRect.left + markRect.width / 2) - wrapRect.left + wrap.scrollLeft;
      const cy = markRect.top - wrapRect.top;

      let left = cx - tw / 2;
      const maxLeft = Math.max(4, wrap.clientWidth - tw - 4);
      left = Math.max(4, Math.min(maxLeft, left));

      let top = cy - th - 8;
      if (top < 4) top = Math.min(Math.max(4, wrap.clientHeight - th - 4), (markRect.bottom - wrapRect.top) + 8);
      tooltip.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;

      if (crosshair) {
        const mx = mark.getAttribute("data-mark-x");
        if (mx !== null) {
          crosshair.setAttribute("x1", mx);
          crosshair.setAttribute("x2", mx);
          crosshair.setAttribute("visibility", "visible");
        }
      }
    }

    function activate(mark) {
      const fType = mark.getAttribute("data-mark-filter-type") || "";
      const fVal = mark.getAttribute("data-mark-filter-val") || "";
      hideTooltip();
      if (fType && fVal && typeof onFilter === "function") {
        onFilter(fType, fVal);
      }
    }

    function setRovingFocus(idx) {
      const nextIdx = (idx + marks.length) % marks.length;
      marks.forEach((m, i) => m.setAttribute("tabindex", i === nextIdx ? "0" : "-1"));
      marks[nextIdx].focus();
    }

    marks.forEach((mark, idx) => {
      mark.addEventListener("pointerenter", () => positionTooltip(mark));
      mark.addEventListener("pointermove", () => positionTooltip(mark));
      mark.addEventListener("pointerleave", hideTooltip);
      mark.addEventListener("focus", () => {
        marks.forEach((m, i) => m.setAttribute("tabindex", i === idx ? "0" : "-1"));
        positionTooltip(mark);
      });
      mark.addEventListener("blur", hideTooltip);
      mark.addEventListener("click", (e) => {
        e.preventDefault();
        activate(mark);
      });
      mark.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowDown") {
          e.preventDefault();
          setRovingFocus(idx + 1);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
          e.preventDefault();
          setRovingFocus(idx - 1);
        } else if (e.key === "Escape") {
          hideTooltip();
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate(mark);
        }
      });
    });

    const card = wrap.closest("[data-chart-card]");
    const toggleBtn = card?.querySelector("[data-chart-toggle]");
    if (toggleBtn) toggleBtn.addEventListener("click", hideTooltip);
  }
}
