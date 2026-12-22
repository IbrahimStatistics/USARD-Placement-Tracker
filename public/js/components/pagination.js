import { pillGroupHtml, wirePillGroups } from "./pills.js";

export function renderPagination(container, { total, page, limit, onPage, onLimit }) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = total === 0 ? 0 : (safePage - 1) * limit + 1;
  const end = Math.min(total, safePage * limit);

  const pageNums = [];
  const windowStart = Math.max(1, safePage - 2);
  const windowEnd = Math.min(totalPages, safePage + 2);
  if (windowStart > 1) pageNums.push(1);
  if (windowStart > 2) pageNums.push("…");
  for (let p = windowStart; p <= windowEnd; p++) pageNums.push(p);
  if (windowEnd < totalPages - 1) pageNums.push("…");
  if (windowEnd < totalPages) pageNums.push(totalPages);

  const buttons = pageNums.map((p) => {
    if (p === "…") return `<span class="muted" aria-hidden="true" style="padding:0 6px">…</span>`;
    const cur = p === safePage ? ` aria-current="page"` : "";
    return `<button type="button" class="page-btn num" data-page="${p}"${cur}>${p}</button>`;
  }).join("");

  const sizePills = onLimit
    ? pillGroupHtml({
        name: "limit",
        label: "Rows",
        items: ["25", "50", "100"],
        selected: String(limit),
        hideAll: true,
        allowDeselect: false,
      })
    : "";

  container.innerHTML = `
    <nav class="pagination" aria-label="Pagination">
      <div class="muted num" style="font-size:var(--text-sm)">${start}–${end} of ${total}</div>
      <div class="pagination-pages">
        ${sizePills}
        <button type="button" class="page-btn" data-page="${safePage - 1}"${safePage <= 1 ? " disabled" : ""}>Prev</button>
        ${buttons}
        <button type="button" class="page-btn" data-page="${safePage + 1}"${safePage >= totalPages ? " disabled" : ""}>Next</button>
      </div>
    </nav>
  `;

  for (const btn of container.querySelectorAll("[data-page]")) {
    btn.addEventListener("click", () => {
      const next = Number(btn.getAttribute("data-page"));
      if (next >= 1 && next <= totalPages && next !== safePage) onPage(next);
    });
  }
  if (onLimit) {
    wirePillGroups(container, (_name, val) => {
      const n = Number(val);
      if (n !== limit) onLimit(n);
    });
  }
}
