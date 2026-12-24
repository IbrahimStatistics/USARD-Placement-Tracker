import { getJson } from "../api.js";
import { escapeHtml, formatDash, formatDate } from "../format.js";
import { prefersReducedMotion } from "./motion.js";

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
const dialogStack = [];
let dialogSeq = 0;

export function openDialog({ title, contentEl, triggerEl = null, onClose = null, subHeaderEl = null, titleLeadHtml = "" }) {
  const previousFocus = triggerEl || document.activeElement;
  const backdrop = document.createElement("div");
  backdrop.className = "dialog-backdrop";
  const surface = document.createElement("div");
  surface.className = "dialog-surface";
  surface.setAttribute("role", "dialog");
  surface.setAttribute("aria-modal", "true");
  const titleId = `dlg-title-${++dialogSeq}`;
  surface.setAttribute("aria-labelledby", titleId);

  const head = document.createElement("div");
  head.className = "dialog-head";
  head.innerHTML = `<h2 id="${titleId}" class="section-title">${titleLeadHtml || ""}<span class="dialog-title-text">${escapeHtml(title)}</span></h2>
    <button type="button" class="btn btn-icon" data-dialog-close aria-label="Close dialog">Close</button>`;

  const bodyWrap = document.createElement("div");
  bodyWrap.className = "dialog-body";
  bodyWrap.appendChild(contentEl);

  surface.appendChild(head);
  if (subHeaderEl) {
    subHeaderEl.classList.add("dialog-subheader");
    surface.appendChild(subHeaderEl);
  }
  surface.appendChild(bodyWrap);
  backdrop.appendChild(surface);

  dialogStack.push(surface);
  backdrop.style.zIndex = String(60 + dialogStack.length * 2);
  document.body.appendChild(backdrop);
  if (!prefersReducedMotion()) {
    const src = triggerEl?.getBoundingClientRect?.();
    if (src && src.width > 0) {
      const dst = surface.getBoundingClientRect();
      const dx = (src.left + src.width / 2) - (dst.left + dst.width / 2);
      const dy = (src.top + src.height / 2) - (dst.top + dst.height / 2);
      const sx = Math.max(0.25, Math.min(1, src.width / Math.max(1, dst.width)));
      const sy = Math.max(0.15, Math.min(1, src.height / Math.max(1, dst.height)));
      surface.style.transition = "none";
      surface.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;
      void surface.offsetWidth;
      surface.style.transition = "";
      surface.style.transform = "";
    }
    requestAnimationFrame(() => backdrop.classList.add("is-open"));
  } else {
    backdrop.classList.add("is-open");
  }

  const closeBtn = head.querySelector("[data-dialog-close]");

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    const idx = dialogStack.indexOf(surface);
    if (idx !== -1) dialogStack.splice(idx, 1);
    document.removeEventListener("keydown", onKeyDown);
    if (typeof onClose === "function") onClose();
    const finish = () => {
      backdrop.remove();
      if (previousFocus && typeof previousFocus.focus === "function" && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
    if (prefersReducedMotion()) {
      finish();
    } else {
      backdrop.classList.remove("is-open");
      backdrop.classList.add("is-closing");
      window.setTimeout(finish, 160);
    }
  }

  function onKeyDown(e) {
    if (dialogStack[dialogStack.length - 1] !== surface) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === "Tab") {
      const items = [...surface.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  closeBtn.addEventListener("click", close);
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
  document.addEventListener("keydown", onKeyDown);
  window.setTimeout(() => {
    if (!closed) closeBtn.focus();
  }, 0);

  return { close, surface, setTitle: (t) => { surface.querySelector(`#${titleId}`).textContent = t; } };
}

export function openConfirmDialog({ title, message, confirmLabel = "Confirm", triggerEl = null }) {
  return new Promise((resolve) => {
    let decided = false;
    const body = document.createElement("div");
    body.innerHTML = `<p class="text-2">${escapeHtml(message)}</p>
      <div class="form-actions" style="margin-top: var(--space-4)">
        <button type="button" class="btn btn-primary" data-confirm-yes>${escapeHtml(confirmLabel)}</button>
        <button type="button" class="btn" data-confirm-no>Cancel</button>
      </div>`;
    const { close } = openDialog({
      title,
      contentEl: body,
      triggerEl,
      onClose: () => { if (!decided) resolve(false); },
    });
    body.querySelector("[data-confirm-yes]").addEventListener("click", () => { decided = true; close(); resolve(true); });
    body.querySelector("[data-confirm-no]").addEventListener("click", () => { decided = true; close(); resolve(false); });
  });
}

export function openStudentDialog(studentKey, triggerEl = null) {
  const body = document.createElement("div");
  body.innerHTML = `<div class="skeleton-card" aria-hidden="true"></div>`;
  const dlg = openDialog({ title: "Loading student…", contentEl: body, triggerEl });

  getJson("/api/student", { key: studentKey })
    .then((data) => {
      dlg.setTitle(data.name);
      const offersHtml = data.offers.map((o) => {
        const dt = formatDate(o.post_date, o.date_is_approximate);
        const typeBadge = o.offer_type ? `<span class="badge">${escapeHtml(o.offer_type)}</span>` : "";
        const periodText = o.comp_period && o.comp_period !== "unknown" ? `<span>Period: ${escapeHtml(o.comp_period)}</span>` : "";
        return `<article class="offer-item">
          <div class="record-card-top">
            <strong>${escapeHtml(o.company)}</strong>
            ${typeBadge}
          </div>
          <div class="offer-meta">
            <span>Role: ${formatDash(o.role)}</span>
            <span>Comp. (est.): ${formatDash(o.compensation_raw)}</span>
            ${periodText}
            <span>Confidence: ${formatDash(o.confidence)}</span>
            <span>Date: ${formatDash(dt)}</span>
          </div>
        </article>`;
      }).join("");
      body.innerHTML = `
        <div class="offer-meta">
          <span>Enrollment: ${formatDash(data.enrollment_no)}</span>
          <span>Branch: ${formatDash(data.branch)}</span>
          <span>Batch: ${formatDash(data.batch)}</span>
          <span>Total offers: <strong>${data.total_offers}</strong></span>
        </div>
        <div class="card-list" style="margin-top: var(--space-3)">${offersHtml}</div>
      `;
    })
    .catch((err) => {
      dlg.setTitle("Could not load student");
      body.innerHTML = `<p class="muted">${escapeHtml(err.detail || "Unable to fetch student details.")}</p>`;
    });
}
