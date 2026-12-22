import { escapeHtml } from "../format.js";

const CHEVRON = `<svg class="combo-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`;
let comboSeq = 0;
let suppressOpenUntil = 0;

function isPhoneViewport() {
  return window.innerWidth < 640;
}

export function mountCompanyCombobox(container, {
  label = "Company",
  allLabel = "All companies",
  companies = [],
  counts = {},
  selected = "",
  onSelect,
}) {
  const idBase = `combo-${++comboSeq}`;
  const listId = `${idBase}-list`;
  const statusId = `${idBase}-status`;
  const labelId = `${idBase}-lbl`;
  let currentValue = selected || "";
  let isOpen = false;
  let activeIndex = -1;
  let filteredRows = [];
  let panelEl = null;
  let backdropEl = null;
  let searchEl = null;
  let listEl = null;
  let liveEl = null;
  let mountedMobile = false;

  const normalized = (companies || []).map((name) => ({
    name,
    count: counts && Object.prototype.hasOwnProperty.call(counts, name) ? counts[name] : null,
  }));

  container.classList.add("combo");
  container.innerHTML = `
    <span class="field-label" id="${labelId}">${escapeHtml(label)}</span>
    <button type="button" class="combo-trigger" id="${idBase}-btn" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="${listId}" aria-labelledby="${labelId} ${idBase}-val">
      <span class="combo-value" id="${idBase}-val">${escapeHtml(currentValue || allLabel)}</span>
      ${CHEVRON}
    </button>
    <span class="sr-only" id="${statusId}" role="status" aria-live="polite" aria-atomic="true"></span>
  `;

  const triggerBtn = container.querySelector(".combo-trigger");
  const valueSpan = container.querySelector(`#${idBase}-val`);
  const triggerLive = container.querySelector(`#${statusId}`);

  function positionPopover() {
    if (!panelEl || mountedMobile) return;
    const rect = triggerBtn.getBoundingClientRect();
    const minW = Math.max(rect.width, 280);
    const width = Math.min(minW, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    panelEl.style.width = `${Math.round(width)}px`;
    panelEl.style.left = `${Math.round(left)}px`;
    panelEl.style.top = `${Math.round(rect.bottom + 4)}px`;
  }

  function announce(msg) {
    triggerLive.textContent = msg;
    if (liveEl) liveEl.textContent = msg;
  }

  function computeRows(query) {
    const q = query.trim().toLowerCase();
    if (!q) return [{ value: "", label: allLabel, count: null, isAll: true }, ...normalized.map((c) => ({ value: c.name, label: c.name, count: c.count, isAll: false }))];
    return normalized
      .filter((c) => c.name.toLowerCase().includes(q))
      .map((c) => ({ value: c.name, label: c.name, count: c.count, isAll: false }));
  }

  function setActive(idx) {
    if (!listEl) return;
    if (filteredRows.length === 0) {
      activeIndex = -1;
      searchEl?.removeAttribute("aria-activedescendant");
      return;
    }
    const clamped = Math.max(0, Math.min(filteredRows.length - 1, idx));
    activeIndex = clamped;
    const opts = listEl.querySelectorAll('[role="option"]');
    opts.forEach((el, i) => {
      const isAct = i === activeIndex;
      el.classList.toggle("is-active", isAct);
      if (isAct) {
        searchEl?.setAttribute("aria-activedescendant", el.id);
        el.scrollIntoView({ block: "nearest" });
      }
    });
  }

  function renderList() {
    if (!listEl || !searchEl) return;
    const q = searchEl.value;
    filteredRows = computeRows(q);
    if (filteredRows.length === 0) {
      listEl.innerHTML = `<div class="combo-empty">
        <p class="muted">No company matches "${escapeHtml(q.trim())}"</p>
        <button type="button" class="btn btn-sm" data-combo-clear>Clear search</button>
      </div>`;
      listEl.querySelector("[data-combo-clear]")?.addEventListener("click", () => {
        searchEl.value = "";
        renderList();
        searchEl.focus();
      });
      setActive(-1);
      announce(`No company matches ${q.trim()}`);
      return;
    }

    listEl.innerHTML = filteredRows.map((row, idx) => {
      const optId = `${idBase}-opt-${idx}`;
      const isSel = row.value === currentValue;
      const countHtml = row.count !== null ? `<span class="combo-count num">${row.count}</span>` : "";
      return `<li role="option" id="${optId}" class="combo-option" data-combo-idx="${idx}" aria-selected="${isSel ? "true" : "false"}">
        <span class="combo-option-name">${escapeHtml(row.label)}</span>
        ${countHtml}
      </li>`;
    }).join("");

    const selIdx = filteredRows.findIndex((r) => r.value === currentValue);
    setActive(selIdx >= 0 ? selIdx : 0);
    const countShown = q.trim() ? filteredRows.length : filteredRows.length - 1;
    const msg = q.trim()
      ? `${countShown} compan${countShown === 1 ? "y" : "ies"} match "${q.trim()}"`
      : `${countShown} compan${countShown === 1 ? "y" : "ies"} available. Current: ${currentValue || allLabel}`;
    announce(msg);
  }

  function close({ restoreFocus = true } = {}) {
    if (!isOpen) return;
    isOpen = false;
    triggerBtn.setAttribute("aria-expanded", "false");
    document.removeEventListener("mousedown", onOutsideClick, true);
    document.removeEventListener("focusin", onOutsideFocus, true);
    window.removeEventListener("scroll", positionPopover, true);
    window.removeEventListener("resize", positionPopover);
    if (backdropEl) { backdropEl.remove(); backdropEl = null; }
    if (panelEl) { panelEl.remove(); panelEl = null; }
    searchEl = null; listEl = null; liveEl = null;
    if (restoreFocus) triggerBtn.focus();
  }

  function selectIndex(idx, fromKeyboard = false) {
    const row = filteredRows[idx];
    if (!row) return;
    if (fromKeyboard) suppressOpenUntil = Date.now() + 250;
    currentValue = row.value;
    valueSpan.textContent = currentValue || allLabel;
    close({ restoreFocus: true });
    announce(`Selected ${currentValue || allLabel}`);
    if (typeof onSelect === "function") onSelect(currentValue);
  }

  function onOutsideClick(e) {
    if (panelEl?.contains(e.target) || triggerBtn.contains(e.target)) return;
    close({ restoreFocus: false });
  }

  function onOutsideFocus(e) {
    if (panelEl?.contains(e.target) || triggerBtn.contains(e.target)) return;
    close({ restoreFocus: false });
  }

  function open() {
    if (isOpen) return;
    isOpen = true;
    mountedMobile = isPhoneViewport();
    triggerBtn.setAttribute("aria-expanded", "true");

    panelEl = document.createElement("div");
    panelEl.className = mountedMobile ? "combo-panel combo-panel--sheet" : "combo-panel combo-panel--popover";
    panelEl.innerHTML = `
      <div class="combo-search-wrap">
        <input type="search" class="input combo-search" role="combobox" aria-expanded="true" aria-controls="${listId}" aria-autocomplete="list" aria-label="Search companies" placeholder="Search companies…">
        ${mountedMobile ? `<button type="button" class="btn btn-sm" data-combo-close>Close</button>` : ""}
      </div>
      <span class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-combo-live></span>
      <ul class="combo-list" id="${listId}" role="listbox" aria-label="${escapeHtml(label)}"></ul>
    `;

    if (mountedMobile) {
      backdropEl = document.createElement("div");
      backdropEl.className = "combo-backdrop";
      backdropEl.addEventListener("click", () => close({ restoreFocus: true }));
      document.body.append(backdropEl, panelEl);
      panelEl.querySelector("[data-combo-close]")?.addEventListener("click", () => close({ restoreFocus: true }));
    } else {
      document.body.appendChild(panelEl);
      positionPopover();
      window.addEventListener("scroll", positionPopover, true);
      window.addEventListener("resize", positionPopover);
    }

    searchEl = panelEl.querySelector(".combo-search");
    listEl = panelEl.querySelector(".combo-list");
    liveEl = panelEl.querySelector("[data-combo-live]");

    searchEl.addEventListener("input", renderList);
    searchEl.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); setActive(activeIndex + 1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setActive(activeIndex - 1); }
      else if (e.key === "Enter") { e.preventDefault(); selectIndex(activeIndex, true); }
      else if (e.key === "Escape") { e.preventDefault(); close({ restoreFocus: true }); }
      else if (e.key === "Tab") { close({ restoreFocus: false }); }
    });

    listEl.addEventListener("mousedown", (e) => {
      const opt = e.target.closest("[data-combo-idx]");
      if (opt) { e.preventDefault(); selectIndex(Number(opt.getAttribute("data-combo-idx"))); }
    });
    listEl.addEventListener("mousemove", (e) => {
      const opt = e.target.closest("[data-combo-idx]");
      if (opt) setActive(Number(opt.getAttribute("data-combo-idx")));
    });

    renderList();
    searchEl.focus();
    document.addEventListener("mousedown", onOutsideClick, true);
    document.addEventListener("focusin", onOutsideFocus, true);
  }

  const onTriggerClick = () => {
    if (Date.now() < suppressOpenUntil) return;
    if (isOpen) close({ restoreFocus: true });
    else open();
  };
  const onTriggerKey = (e) => {
    if (Date.now() < suppressOpenUntil) { e.preventDefault(); return; }
    if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
      e.preventDefault();
      open();
    } else if (e.key === "Escape" && isOpen) {
      e.preventDefault();
      close({ restoreFocus: true });
    }
  };
  triggerBtn.addEventListener("click", onTriggerClick);
  triggerBtn.addEventListener("keydown", onTriggerKey);

  return {
    setValue(next) {
      currentValue = next || "";
      valueSpan.textContent = currentValue || allLabel;
    },
    destroy() {
      close({ restoreFocus: false });
      triggerBtn.removeEventListener("click", onTriggerClick);
      triggerBtn.removeEventListener("keydown", onTriggerKey);
    },
  };
}
