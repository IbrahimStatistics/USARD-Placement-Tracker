import { escapeHtml } from "../format.js";

let groupSeq = 0;

function normalizeItems(items) {
  return (items || []).map((item) =>
    typeof item === "string"
      ? { value: item, label: item }
      : { value: String(item.value ?? ""), label: String(item.label ?? item.value ?? "") }
  );
}

export function pillGroupHtml({
  name,
  label,
  allLabel = "All",
  items = [],
  selected = "",
  hideAll = false,
  allowDeselect = true,
}) {
  const gid = `pg-${++groupSeq}`;
  const sel = selected === null || selected === undefined ? "" : String(selected);
  const options = [];
  if (!hideAll) options.push({ value: "", label: allLabel });
  options.push(...normalizeItems(items));

  const chips = options.map((opt) => {
    const active = opt.value === sel;
    return `<button type="button" class="chip-btn" data-pill-value="${escapeHtml(opt.value)}" aria-pressed="${active ? "true" : "false"}">${escapeHtml(opt.label)}</button>`;
  }).join("");

  return `<div class="pill-group" data-pill-group="${escapeHtml(name)}" data-allow-deselect="${allowDeselect ? "1" : "0"}">
    <span class="pill-group-label" id="${gid}">${escapeHtml(label)}</span>
    <div class="pill-group-scroll">
      <div class="pill-group-row" role="group" aria-labelledby="${gid}">${chips}</div>
    </div>
  </div>`;
}

export function syncPillGroupSelection(groupEl, selectedValue) {
  if (!groupEl) return;
  const sel = selectedValue === null || selectedValue === undefined ? "" : String(selectedValue);
  for (const btn of groupEl.querySelectorAll("[data-pill-value]")) {
    const active = btn.getAttribute("data-pill-value") === sel;
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  }
}

export function wirePillGroups(rootEl, onSelect) {
  const handlers = [];
  for (const group of rootEl.querySelectorAll("[data-pill-group]")) {
    const name = group.getAttribute("data-pill-group");
    const allowDeselect = group.getAttribute("data-allow-deselect") === "1";
    const handler = (e) => {
      const btn = e.target.closest("[data-pill-value]");
      if (!btn || !group.contains(btn)) return;
      const val = btn.getAttribute("data-pill-value");
      const wasActive = btn.getAttribute("aria-pressed") === "true";
      const next = wasActive && allowDeselect && val !== "" ? "" : val;
      if (wasActive && !allowDeselect) return;
      syncPillGroupSelection(group, next);
      onSelect(name, next, group);
    };
    group.addEventListener("click", handler);
    handlers.push([group, handler]);
  }
  return () => {
    for (const [el, h] of handlers) el.removeEventListener("click", h);
  };
}
