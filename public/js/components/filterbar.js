import { countActiveFilters, escapeHtml } from "../format.js";
import { openDialog } from "./dialog.js";
import { pillGroupHtml, wirePillGroups } from "./pills.js";
import { mountCompanyCombobox } from "./combobox.js";

let pendingFocusSelector = null;

function buildFieldsHtml({ state, meta, fields }) {
  const parts = [];
  if (fields.search) {
    const ph = fields.searchPlaceholder || "Name, enrollment, company, role";
    parts.push(`<div class="field field-search">
      <label class="field-label" for="flt-q">Search</label>
      <input class="input" id="flt-q" name="q" type="search" maxlength="120" placeholder="${escapeHtml(ph)}" value="${escapeHtml(state.q)}">
    </div>`);
  }
  if (fields.company) {
    parts.push(`<div class="combo-slot" data-company-slot></div>`);
  }
  if (fields.batch) {
    parts.push(pillGroupHtml({
      name: "batch",
      label: "Batch",
      allLabel: "All batches",
      items: meta.batches || [],
      selected: state.batch,
    }));
  }
  if (fields.branch) {
    parts.push(pillGroupHtml({
      name: "branch",
      label: "Branch",
      allLabel: "All branches",
      items: meta.branches || [],
      selected: state.branch,
    }));
  }
  if (fields.offerType) {
    parts.push(pillGroupHtml({
      name: "offer_type",
      label: "Offer type",
      allLabel: "All offer types",
      items: meta.offer_types || [],
      selected: state.offer_type,
    }));
  }
  return parts.join("");
}

export function renderFilterBar(container, { state, meta, fields, actionsHtml = "", onChange, onClear, mobileSheet = true, defaults = {} }) {
  const activeCount = countActiveFilters(state, defaults);
  const multiToggleHtml = fields.multiOnly
    ? `<button type="button" class="chip-btn" data-action="multi-only" aria-pressed="${state.multi_only ? "true" : "false"}">Multiple offers</button>`
    : "";
  const clearHtml = activeCount > 0
    ? `<button type="button" class="btn btn-sm" data-action="clear">Clear filters</button>`
    : "";

  const barClass = mobileSheet ? "filter-bar filter-bar-desktop" : "filter-bar";
  container.innerHTML = `
    <div class="${barClass}" role="region" aria-label="Filters">
      <div class="filter-grid">${buildFieldsHtml({ state, meta, fields })}</div>
      <div class="filter-actions">
        ${multiToggleHtml}
        ${clearHtml}
        ${actionsHtml}
      </div>
    </div>
    ${mobileSheet ? `<button type="button" class="mobile-filter-fab no-print" data-action="open-filters" aria-label="Open filters${activeCount ? `, ${activeCount} active` : ""}">Filters${activeCount ? ` (${activeCount})` : ""}</button>` : ""}
  `;

  let debounceTimer = null;
  const cleanups = [];

  function wireControls(rootEl, emit, currentState, isDesktopBar = false) {
    const qInput = rootEl.querySelector('[name="q"]');
    if (qInput) {
      qInput.addEventListener("input", () => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => emit({ q: qInput.value.trim() }), 300);
      });
    }
    const pillOff = wirePillGroups(rootEl, (name, val) => emit({ [name]: val }));
    cleanups.push(pillOff);

    const companySlot = rootEl.querySelector("[data-company-slot]");
    if (companySlot && fields.company) {
      const combo = mountCompanyCombobox(companySlot, {
        label: "Company",
        allLabel: "All companies",
        companies: meta.companies || [],
        counts: meta.company_counts || {},
        selected: currentState.company,
        onSelect: (val) => {
          if (isDesktopBar) pendingFocusSelector = "[data-company-slot] .combo-trigger";
          emit({ company: val });
        },
      });
      cleanups.push(() => combo.destroy());
    }

    const multiBtn = rootEl.querySelector('[data-action="multi-only"]');
    if (multiBtn) {
      multiBtn.addEventListener("click", () => {
        const next = multiBtn.getAttribute("aria-pressed") !== "true";
        multiBtn.setAttribute("aria-pressed", next ? "true" : "false");
        emit({ multi_only: next });
      });
    }
    const clearBtn = rootEl.querySelector('[data-action="clear"]');
    if (clearBtn) clearBtn.addEventListener("click", () => onClear());
  }

  wireControls(container.querySelector(".filter-bar"), onChange, state, true);

  if (pendingFocusSelector) {
    const sel = pendingFocusSelector;
    pendingFocusSelector = null;
    container.querySelector(sel)?.focus();
  }

  const fab = container.querySelector('[data-action="open-filters"]');
  if (fab) {
    fab.addEventListener("click", () => {
      const sheetBody = document.createElement("div");
      sheetBody.innerHTML = `
        <div class="filter-grid">${buildFieldsHtml({ state, meta, fields })}</div>
        <div class="filter-actions" style="margin-top: var(--space-3)">
          ${multiToggleHtml}
          ${clearHtml}
          ${actionsHtml}
        </div>
        <div class="filter-actions" style="margin-top: var(--space-4)">
          <button type="button" class="btn btn-primary" data-action="apply-sheet">Done</button>
        </div>
      `;
      const pending = {};
      const sheetCleanupsStart = cleanups.length;
      const { close } = openDialog({
        title: "Filters",
        contentEl: sheetBody,
        triggerEl: fab,
        onClose: () => {
          while (cleanups.length > sheetCleanupsStart) {
            try { cleanups.pop()(); } catch { /* ignore */ }
          }
        },
      });
      wireControls(sheetBody, (patch) => Object.assign(pending, patch), state);
      sheetBody.querySelector('[data-action="apply-sheet"]').addEventListener("click", () => {
        close();
        if (Object.keys(pending).length > 0) onChange(pending);
      });
      const clearInSheet = sheetBody.querySelector('[data-action="clear"]');
      if (clearInSheet) clearInSheet.addEventListener("click", () => { close(); onClear(); });
    });
  }

  return () => {
    clearTimeout(debounceTimer);
    while (cleanups.length > 0) {
      try { cleanups.pop()(); } catch { /* ignore */ }
    }
  };
}
