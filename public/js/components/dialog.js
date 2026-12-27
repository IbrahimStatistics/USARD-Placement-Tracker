import { getJson } from "../api.js";
import { escapeHtml, formatDash, formatDate } from "../format.js";
import { companyLogoHtml, loadLogoManifest } from "./logos.js";
import { motionMs, prefersReducedMotion } from "./motion.js";
import { attachSheetDrag } from "./swipe.js";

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

  // While a sheet is open the page behind it must not move. A touch that starts
  // inside the sheet's scroller belongs to that scroller (which contains its own
  // overscroll), and any other touch - the header, the gaps, the backdrop itself -
  // is swallowed here instead of reaching the document. The page position is
  // recorded now and put back on close, so closing never jumps.
  const openedAt = `${window.location.pathname}${window.location.search}`;
  const openedScrollY = window.scrollY;
  let scrollHost = null;

  function scrollableAncestor(el) {
    let node = el;
    while (node && node !== backdrop) {
      if (node.nodeType === 1) {
        const style = getComputedStyle(node);
        if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1) return node;
      }
      node = node.parentElement;
    }
    return null;
  }

  const onLockStart = (e) => { scrollHost = scrollableAncestor(e.target); };
  const onLockMove = (e) => {
    if (!scrollHost && e.cancelable) e.preventDefault();
  };
  backdrop.addEventListener("touchstart", onLockStart, { passive: true });
  backdrop.addEventListener("touchmove", onLockMove, { passive: false });

  // The hint that this sheet can be pulled down. Every sheet on the site opens
  // through here, so the student popup, the company popup, the Filters sheet and
  // the confirm dialog all get it from this one element. It is decorative: the
  // drag itself is attached to the surface below, and the pill ignores pointers
  // so a pull that starts on it still drags the sheet.
  const grabber = document.createElement("div");
  grabber.className = "dialog-grabber";
  grabber.setAttribute("aria-hidden", "true");

  surface.appendChild(grabber);
  surface.appendChild(head);
  if (subHeaderEl) {
    subHeaderEl.classList.add("dialog-subheader");
    surface.appendChild(subHeaderEl);
  }
  surface.appendChild(bodyWrap);
  backdrop.appendChild(surface);

  dialogStack.push({ surface, close });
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

  let detachDrag = null;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    const idx = dialogStack.findIndex((entry) => entry.surface === surface);
    if (idx !== -1) dialogStack.splice(idx, 1);
    document.removeEventListener("keydown", onKeyDown);
    if (typeof detachDrag === "function") detachDrag();
    if (typeof onClose === "function") onClose();
    backdrop.removeEventListener("touchstart", onLockStart);
    backdrop.removeEventListener("touchmove", onLockMove);
    const finish = () => {
      backdrop.remove();
      // Same page, same place: a sheet opening and closing must never move the
      // page underneath it. A close that is part of a navigation leaves it alone.
      if (`${window.location.pathname}${window.location.search}` === openedAt && Math.abs(window.scrollY - openedScrollY) > 1) {
        window.scrollTo(0, openedScrollY);
      }
      if (previousFocus && typeof previousFocus.focus === "function" && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
    if (prefersReducedMotion()) {
      finish();
    } else {
      backdrop.classList.remove("is-open");
      backdrop.classList.add("is-closing");
      // Matches the closing transition in components.css (--dur-2). At 160ms the
      // sheet was torn out 40ms before its own fade finished.
      window.setTimeout(finish, motionMs(2));
    }
  }

  function onKeyDown(e) {
    const top = dialogStack[dialogStack.length - 1];
    if (!top || top.surface !== surface) return;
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
  // Every sheet on the site can be pulled down to dismiss it. A drag that starts on a
  // control, or while the body is already scrolled, belongs to that control or that scroll.
  detachDrag = attachSheetDrag(surface, { scrollEl: bodyWrap, onDismiss: close });
  document.addEventListener("keydown", onKeyDown);
  window.setTimeout(() => {
    if (!closed) closeBtn.focus();
  }, 0);

  return { close, surface, setTitle: (t) => { surface.querySelector(`#${titleId}`).textContent = t; } };
}

/** Close every open sheet, topmost first. Following a company out of a student's popup
 *  has to take the student, and any company sheet underneath it, with it. */
export function closeAllDialogs() {
  for (const entry of [...dialogStack].reverse()) {
    try {
      entry.close();
    } catch {
      /* one sheet failing to close must not strand the rest */
    }
  }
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

  // The logo map is one small cached request; asking for it alongside the student keeps the
  // popup from painting initials first and swapping them for a logo a moment later.
  Promise.all([getJson("/api/student", { key: studentKey }), loadLogoManifest()])
    .then(([data, logoManifest]) => {
      dlg.setTitle(data.name);
      const offersHtml = data.offers.map((o) => {
        const dt = formatDate(o.post_date, o.date_is_approximate);
        const typeBadge = o.offer_type ? `<span class="badge">${escapeHtml(o.offer_type)}</span>` : "";
        const periodText = o.comp_period && o.comp_period !== "unknown" ? `<span>Period: ${escapeHtml(o.comp_period)}</span>` : "";
        const companyHref = `/companies?company=${encodeURIComponent(o.company)}`;
        return `<article class="offer-item">
          <div class="record-card-top">
            <a class="company-name-row company-link" href="${escapeHtml(companyHref)}">${companyLogoHtml(o.company, logoManifest)}<strong class="company-link-text">${escapeHtml(o.company)}</strong></a>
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
      // Following a company closes the student first, so the page that opens is not left
      // sitting behind a popup about a different record.
      for (const link of body.querySelectorAll(".company-link")) {
        link.addEventListener("click", () => closeAllDialogs());
      }
    })
    .catch((err) => {
      dlg.setTitle("Could not load student");
      body.innerHTML = `<p class="muted">${escapeHtml(err.detail || "Unable to fetch student details.")}</p>`;
    });
}
