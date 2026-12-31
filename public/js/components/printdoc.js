import { getJson, peekGet, prefetchGet } from "../api.js";
import {
  escapeHtml,
  formatActiveFilters,
  formatDash,
  formatDate,
  formatDateTimeAsDate,
  formatLpa,
  formatNumber,
  formatPercent,
  formatScopeLine,
} from "../format.js";
import { readState } from "../state.js";
import { openDialog } from "./dialog.js";
import { companyLogoHtml, getLogoManifestSync, loadLogoManifest } from "./logos.js";
import { batchesTableHtml, recentOffersTableHtml, renderMatrixTable } from "./table.js";
import {
  renderBranchMixChart,
  renderOverTimeChart,
  renderPayChart,
  renderRepeatRecruitersChart,
  renderRolesChart,
} from "../charts/charts.js";
import { officialAveragePackage } from "../official-report.js";

/**
 * One print document for the whole site.
 *
 * Every printable view becomes A4 pages with a document header naming the view
 * and the range in force, a repeated column header on multi-page tables, a
 * running title and "Page N of M" in the footer, black and grey only, and no
 * interactive chrome.
 */

const PX_PER_MM = 96 / 25.4;
const BLOCK_GAP = 13;
export const PAGE_PX = 267 * PX_PER_MM;
export const CLEAR_FALLBACK_MS = 250;

const DOC_SUB = "Unofficial student archive · not affiliated with USARD or its Training &amp; Placement Cell";
const DOC_NOTE = "Expected compensation is a company- and role-level estimate, not a confirmed individual salary offer.";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const CHROME = [
  "input", "select", "textarea", ".no-print", ".btn", ".pill-btn", ".chip-btn",
  ".filter-bar", ".filter-bar-desktop", ".page-actions", ".pagination",
  ".mobile-filter-fab", ".sort-indicator", ".sort-btn", ".segmented", ".skip-link",
  ".chart-svg-wrap", ".company-tile-bar", ".dialog-grabber", "[data-dialog-close]",
  "script", "style", "[data-print-hide]",
].join(",");

/* --- Shared document pieces ------------------------------------------------ */

export function printHeaderHtml({ title, facts = [], note = DOC_NOTE }) {
  const factHtml = facts
    .filter((f) => f && f.value !== "" && f.value != null)
    .map((f) => `<p class="print-doc-fact"><span>${escapeHtml(f.label)}</span><b>${escapeHtml(String(f.value))}</b></p>`)
    .join("");
  return `<header class="print-doc-head">
      <div class="print-doc-title">
        <img class="print-mark" src="/favicon.svg" alt="" width="26" height="26">
        <div>
          <h1 class="print-doc-h1">${escapeHtml(title)}</h1>
          <p class="print-doc-sub">${DOC_SUB}</p>
        </div>
      </div>
      <div class="print-doc-meta">${factHtml}</div>
      ${note ? `<p class="print-doc-note">${escapeHtml(note)}</p>` : ""}
    </header>`;
}

export function printFootHtml(runningTitle, index, pages) {
  return `<footer class="print-page-foot"><span class="print-foot-title">${escapeHtml(runningTitle)}</span><span class="print-foot-page">Page ${index + 1} of ${pages}</span></footer>`;
}

export function printContHeadHtml(runningTitle) {
  return `<div class="print-cont-head">${escapeHtml(runningTitle)}</div>`;
}

export function printPageHtml({ head, body, runningTitle, index, total, pageClass = "" }) {
  const cls = pageClass ? `print-page ${pageClass}` : "print-page";
  return `<section class="${cls}" aria-label="Page ${index + 1} of ${total}"><div class="print-page-body">${head}${body}</div>${printFootHtml(runningTitle, index, total)}</section>`;
}

export function createPrintProbe() {
  const probe = document.createElement("div");
  probe.className = "print-measure";
  probe.setAttribute("aria-hidden", "true");
  return probe;
}

export function measureHtml(probe, html) {
  probe.innerHTML = `<section class="print-page"><div class="print-page-body">${html}</div></section>`;
  return probe.firstElementChild.firstElementChild;
}

function measureBlock(probe, html) {
  const body = measureHtml(probe, `<div class="print-block">${html}</div>`);
  return body.firstElementChild.getBoundingClientRect().height;
}

function stripLoading(html) {
  return String(html || "").replace(/\s+loading="lazy"/g, "").replace(/\s+decoding="async"/g, "");
}

function printRangeLabel({ batch = "", branch = "" } = {}) {
  return formatScopeLine({ batch, branch });
}

/* --- Turning a DOM view into printable flow items -------------------------- */

function headingText(el) {
  const h = el.matches("h1, h2, h3, h4") ? el : el.querySelector("h1, h2, h3, h4, .section-title, .chart-title");
  return h ? h.textContent.replace(/\s+/g, " ").trim() : "";
}

function isPureHeading(el) {
  if (el.matches("h1, h2, h3, h4")) return true;
  if (el.matches(".tl-node--year, .tl-node--month")) return true;
  return el.matches(".panel-head, .chart-head, .section-head") && !el.querySelector("table, p:not(.muted)");
}

function tableItem(el, table, caption) {
  const thead = table.querySelector("thead");
  const body = table.querySelector("tbody") || table;
  const tfoot = table.querySelector("tfoot");
  const rows = [...body.rows].map((r) => r.outerHTML);
  return {
    kind: "table",
    caption,
    theadHtml: thead ? thead.outerHTML : "",
    tfootHtml: tfoot ? tfoot.outerHTML : "",
    rows,
    text: caption,
  };
}

function flowItems(container, caption = "", depth = 0) {
  const out = [];
  for (const child of [...container.children]) {
    const table = child.tagName === "TABLE" ? child : child.querySelector("table");
    const head = headingText(child);
    const cap = head || caption;
    if (!table) {
      const text = (child.textContent || "").replace(/\s+/g, " ").trim();
      if (!text && !child.querySelector("img, figure, svg, hr")) continue;
      out.push({
        kind: "block",
        html: child.outerHTML,
        text,
        heading: head,
        pureHeading: isPureHeading(child),
        keepWithNext: isPureHeading(child),
        groupCaption: cap,
      });
      continue;
    }
    if (child.tagName === "TABLE" || depth >= 3) {
      out.push(tableItem(child, table, cap));
      continue;
    }
    const sub = flowItems(child, cap, depth + 1);
    for (const item of sub) {
      if (item.pureHeading && cap && (item.heading === cap || (item.text || "").startsWith(cap))) continue;
      out.push(item);
    }
  }
  return out;
}

function stripChrome(root) {
  root.querySelectorAll(CHROME).forEach((n) => n.remove());
  // Inline student name buttons stay inline spans so Timeline names flow in a sentence.
  root.querySelectorAll("button").forEach((b) => {
    const isInline = b.classList.contains("name-btn") || b.classList.contains("link-btn") || Boolean(b.closest("p, .timeline-drive-names"));
    const rep = document.createElement(isInline ? "span" : "div");
    rep.className = b.className;
    rep.innerHTML = b.innerHTML;
    b.replaceWith(rep);
  });
  root.querySelectorAll(".chart-card").forEach((card) => {
    const table = card.querySelector('[data-chart-view="table"]');
    if (table) table.hidden = false;
  });
  root.querySelectorAll("table").forEach((t) => {
    t.hidden = false;
    t.removeAttribute("hidden");
    t.classList.add("print-table");
  });
  root.querySelectorAll("[hidden]").forEach((n) => { n.hidden = false; });
  root.querySelectorAll(".page-header h1, .page-header .page-title").forEach((n) => n.remove());
  root.querySelectorAll("a[href]").forEach((a) => {
    a.removeAttribute("href");
    a.removeAttribute("target");
    a.removeAttribute("rel");
  });
  root.querySelectorAll("img").forEach((img) => {
    if (!img.getAttribute("alt")) img.setAttribute("alt", "");
    img.removeAttribute("loading");
    img.removeAttribute("decoding");
  });
  root.querySelectorAll("[contenteditable], [tabindex]").forEach((n) => { n.removeAttribute("tabindex"); });
}

function dedupeHeadings(items) {
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const next = items[i + 1];
    if (it.kind === "block" && it.pureHeading && next && next.kind === "table" && next.caption
      && (it.heading === next.caption || (it.text || "").startsWith(next.caption))) continue;
    out.push(it);
  }
  return out;
}

function sectionsFrom(clone) {
  const out = [];
  const seen = new Map();
  [...clone.children].forEach((el, index) => {
    if (el.matches(".page-header")) return;
    const text = (el.textContent || "").replace(/\s+/g, " ").trim();
    if (!text && !el.querySelector("table, img, figure")) return;
    let label = headingText(el);
    if (!label) {
      if (el.querySelector(".kpi-grid")) label = "Key figures";
      else if (el.querySelector(".pkg-grid")) label = "Packages";
      else if (el.querySelector(".newest-list")) label = "Newest offers";
      else if (el.querySelector(".chart-card, .charts-grid")) label = "Charts";
      else if (el.querySelector("table")) label = "Table";
      else if (el.matches(".prose") || el.querySelector(".prose")) label = "Text";
      else label = "Section";
    }
    const n = (seen.get(label) || 0) + 1;
    seen.set(label, n);
    out.push({ id: `s${index}`, label: n > 1 ? `${label} (${n})` : label, el });
  });
  return out;
}

/* --- Pagination with heading keep-with-next -------------------------------- */

function paginate(items, probe, headerHtml, runningTitle, { blockGap = BLOCK_GAP, tableClass = "print-table" } = {}) {
  measureHtml(probe, printHeaderHtml({ title: "x", facts: [{ label: "x", value: "x" }] }));
  const headPx = probe.querySelector(".print-doc-head")?.getBoundingClientRect().height || 0;
  measureHtml(probe, printContHeadHtml("x"));
  const contPx = probe.querySelector(".print-cont-head")?.getBoundingClientRect().height || 0;
  measureHtml(probe, printFootHtml("x", 0, 1));
  const footPx = probe.querySelector(".print-page-foot")?.getBoundingClientRect().height || 0;
  measureHtml(probe, headerHtml);
  const realHeadPx = probe.querySelector(".print-doc-head")?.getBoundingClientRect().height || headPx;

  const pages = [];
  let used = 0;
  let budget = PAGE_PX - footPx - realHeadPx;
  const openPage = (first) => {
    pages.push({ items: [] });
    budget = PAGE_PX - footPx - (first ? realHeadPx : contPx);
    used = 0;
  };
  openPage(true);
  const page = () => pages[pages.length - 1];
  const fullBudget = () => PAGE_PX - footPx - contPx;

  function splitInto(item) {
    const tmp = document.createElement("div");
    tmp.innerHTML = item.html;
    let holder = tmp;
    while (holder.children.length === 1) holder = holder.children[0];
    const kids = [...holder.children];
    if (kids.length < 2) return null;
    const caption = item.groupCaption || item.heading || "";
    return kids.map((k, i) => ({
      kind: "block",
      html: k.outerHTML,
      text: "",
      heading: headingText(k),
      pureHeading: isPureHeading(k),
      keepWithNext: isPureHeading(k),
      split: true,
      groupCaption: caption,
      groupIndex: i,
    }));
  }

  function moveTrailingHeadingsToNextPage() {
    const cur = page().items;
    const trailing = [];
    while (cur.length > 0 && cur[cur.length - 1].keepWithNext) {
      trailing.unshift(cur.pop());
    }
    if (trailing.length === 0) return;
    openPage(false);
    for (const h of trailing) {
      const hPx = measureBlock(probe, h.html) + blockGap;
      page().items.push(h);
      used += hPx;
    }
  }

  const queue = items.slice();
  for (let qi = 0; qi < queue.length; qi++) {
    const item = queue[qi];
    if (item.kind === "table") {
      const footPart = item.tfootHtml || "";
      const fullHtml = `<div class="print-block"><h3 class="print-block-title">${escapeHtml(item.caption)}</h3><table class="${tableClass}">${item.theadHtml}<tbody>${item.rows.join("")}</tbody>${footPart}</table></div>`;
      measureHtml(probe, fullHtml);
      const blockEl = probe.querySelector(".print-block");
      const rowHeights = [...probe.querySelectorAll("tbody tr")].map((tr) => tr.getBoundingClientRect().height);
      const footH = probe.querySelector("tfoot")?.getBoundingClientRect().height || 0;
      const chrome = Math.max(0, (blockEl?.getBoundingClientRect().height || 0) - rowHeights.reduce((a, b) => a + b, 0) - footH);
      let index = 0;
      let continued = false;
      while (index < item.rows.length) {
        const remainingRows = item.rows.length - index;
        const available = budget - used - chrome - (remainingRows === 1 ? footH : 0) - 4;
        let take = 0;
        let sum = 0;
        while (index + take < item.rows.length) {
          const isLast = index + take === item.rows.length - 1;
          const extraFoot = isLast ? footH : 0;
          if (sum + rowHeights[index + take] + extraFoot <= available) {
            sum += rowHeights[index + take];
            take++;
          } else {
            break;
          }
        }
        if (take < 1) {
          if (used > 0) {
            if (!continued) moveTrailingHeadingsToNextPage();
            else openPage(false);
            continue;
          }
          take = 1;
          sum = rowHeights[index];
        }
        const isFinalSlice = index + take >= item.rows.length;
        page().items.push({
          kind: "table",
          caption: item.caption,
          theadHtml: item.theadHtml,
          tfootHtml: isFinalSlice ? footPart : "",
          rows: item.rows.slice(index, index + take),
          continued,
        });
        used += chrome + sum + (isFinalSlice ? footH : 0) + blockGap;
        index += take;
        continued = true;
        if (index < item.rows.length) openPage(false);
      }
      continue;
    }

    const height = measureBlock(probe, item.html) + blockGap;
    const remaining = budget - used;
    if (!item.split && !item.keepWithNext && height > remaining - 4 && remaining > 220) {
      const kids = splitInto(item);
      if (kids) { queue.splice(qi + 1, 0, ...kids); continue; }
    }
    if (!item.split && height > fullBudget()) {
      const kids = splitInto(item);
      if (kids) { queue.splice(qi + 1, 0, ...kids); continue; }
    }
    // Never leave a heading stranded at the foot of a page: include the next
    // non-heading item's height when placing keepWithNext headings.
    if (item.keepWithNext) {
      let chainH = height;
      let j = qi + 1;
      while (j < queue.length && queue[j].keepWithNext) {
        chainH += measureBlock(probe, queue[j].html) + blockGap;
        j++;
      }
      if (j < queue.length) {
        const follower = queue[j];
        if (follower.kind === "table") chainH += 72;
        else chainH += Math.min(measureBlock(probe, follower.html) + blockGap, 180);
      }
      if (used > 0 && used + chainH > budget - 4) openPage(false);
    } else if (used + height > budget - 4 && used > 0) {
      moveTrailingHeadingsToNextPage();
      if (used + height > budget - 4 && page().items.length > 0) openPage(false);
    }
    page().items.push(item);
    used += height;
  }

  // Final orphan sweep: if any page ends with heading-only items, shift them down.
  for (let i = 0; i < pages.length - 1; i++) {
    const cur = pages[i].items;
    while (cur.length > 1 && cur[cur.length - 1].keepWithNext) {
      pages[i + 1].items.unshift(cur.pop());
    }
  }

  const bodyHtml = (p) => {
    const parts = [];
    const first = p.items[0];
    if (first && first.groupCaption && first.groupIndex > 0 && !first.keepWithNext) {
      parts.push(`<h3 class="print-cont-title">${escapeHtml(first.groupCaption)} (continued)</h3>`);
    }
    for (const it of p.items) {
      if (it.kind === "table") {
        const title = it.caption ? `<h3 class="print-block-title">${escapeHtml(it.caption)}${it.continued ? " (continued)" : ""}</h3>` : "";
        parts.push(`<div class="print-block">${title}<table class="${tableClass}">${it.theadHtml}<tbody>${it.rows.join("")}</tbody>${it.tfootHtml || ""}</table></div>`);
      } else {
        parts.push(`<div class="print-block${it.keepWithNext ? " print-block--heading" : ""}">${it.html}</div>`);
      }
    }
    return parts.join("");
  };

  const headHtmlFor = (i) => (i === 0 ? headerHtml : printContHeadHtml(runningTitle));
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      if (p.items.length === 0) continue;
      let body = measureHtml(probe, headHtmlFor(i) + bodyHtml(p));
      let guard = 0;
      while (body.scrollHeight - body.clientHeight > 1 && guard++ < 80) {
        const last = p.items[p.items.length - 1];
        let moved = null;
        if (last.kind === "table" && last.rows.length > 1) {
          moved = { ...last, rows: last.rows.slice(-1), continued: true, tfootHtml: last.tfootHtml };
          last.rows = last.rows.slice(0, -1);
          last.tfootHtml = "";
        } else if (p.items.length > 1) {
          moved = p.items.pop();
        } else {
          break;
        }
        if (!pages[i + 1]) pages.push({ items: [] });
        pages[i + 1].items.unshift(moved);
        // Never strand a heading behind the item we just bumped.
        while (p.items.length > 1 && p.items[p.items.length - 1].keepWithNext) {
          pages[i + 1].items.unshift(p.items.pop());
        }
        changed = true;
        body = measureHtml(probe, headHtmlFor(i) + bodyHtml(p));
      }
    }
    if (!changed) break;
  }

  const nonEmpty = pages.filter((p) => p.items.length > 0);
  const render = (p, index, total) => printPageHtml({
    head: index === 0 ? headerHtml : printContHeadHtml(runningTitle),
    body: bodyHtml(p),
    runningTitle,
    index,
    total,
  });

  return { pages: nonEmpty, render, bodyHtml };
}

function fitMountedPages(host, model) {
  const { pages, render } = model;
  const drawAll = () => {
    host.innerHTML = `<div class="print-pages">${pages.map((p, i) => render(p, i, pages.length)).join("")}</div>`;
  };
  drawAll();
  for (let pass = 0; pass < 5; pass++) {
    const sections = [...host.querySelectorAll(".print-page")];
    const moves = [];
    for (let i = 0; i < sections.length; i++) {
      const body = sections[i].querySelector(".print-page-body");
      if (!body || body.scrollHeight - body.clientHeight <= 1) continue;
      const page = pages[i];
      if (!page || page.items.length === 0) continue;
      const last = page.items[page.items.length - 1];
      let carried = null;
      if (last.kind === "table" && last.rows.length > 1) {
        const rendered = [...sections[i].querySelectorAll(".print-block tbody tr")];
        const heightOf = (fromEnd) => {
          const el = rendered[rendered.length - 1 - fromEnd];
          return el ? el.getBoundingClientRect().height : 24;
        };
        const overflow = body.scrollHeight - body.clientHeight;
        let take = 0;
        let moved = 0;
        while (take < last.rows.length - 1 && moved < overflow + 4) {
          moved += heightOf(take);
          take++;
        }
        if (take > 0) {
          carried = { ...last, rows: last.rows.slice(-take), continued: true, tfootHtml: last.tfootHtml };
          last.rows = last.rows.slice(0, -take);
          last.tfootHtml = "";
        }
      } else if (page.items.length > 1) {
        const bundle = [page.items.pop()];
        while (page.items.length > 1 && page.items[page.items.length - 1].keepWithNext) {
          bundle.unshift(page.items.pop());
        }
        carried = bundle;
      } else if (last.kind === "block") {
        const tmp = document.createElement("div");
        tmp.innerHTML = last.html;
        let holder = tmp;
        while (holder.children.length === 1) holder = holder.children[0];
        const kids = [...holder.children];
        if (kids.length > 1) {
          page.items = [{
            kind: "block", html: kids[0].outerHTML, text: "", heading: headingText(kids[0]),
            pureHeading: isPureHeading(kids[0]), keepWithNext: isPureHeading(kids[0]),
            split: true, groupCaption: last.groupCaption || "", groupIndex: 0,
          }];
          carried = kids.slice(1).map((k, idx) => ({
            kind: "block", html: k.outerHTML, text: "", heading: headingText(k),
            pureHeading: isPureHeading(k), keepWithNext: isPureHeading(k),
            split: true, groupCaption: last.groupCaption || "", groupIndex: idx + 1,
          }));
        }
      }
      if (carried) moves.push([i, carried]);
    }
    if (moves.length === 0) return;
    let added = false;
    for (const [i, carried] of moves) {
      if (!pages[i + 1]) { pages.push({ items: [] }); added = true; }
      const list = Array.isArray(carried) ? carried : [carried];
      const head = pages[i + 1].items[0];
      if (!Array.isArray(carried) && carried.kind === "table" && head && head.kind === "table"
        && head.caption === carried.caption && head.continued) {
        head.rows = [...carried.rows, ...head.rows];
      } else {
        pages[i + 1].items.unshift(...list);
      }
    }
    if (added) {
      drawAll();
    } else {
      const touched = new Set();
      for (const [i] of moves) { touched.add(i); touched.add(i + 1); }
      const fresh = [...host.querySelectorAll(".print-page")];
      for (const i of touched) {
        if (fresh[i] && pages[i]) fresh[i].outerHTML = render(pages[i], i, pages.length);
      }
    }
  }
}

/* --- Print lifecycle & re-entrancy ----------------------------------------- */

let liveDoc = null;
let fallbackTimer = 0;
let handlersInstalled = false;
let cleanupArmed = false;

function disarmPostPrintListeners() {
  if (!cleanupArmed) return;
  cleanupArmed = false;
  window.removeEventListener("pointerdown", clearPrintDocument, true);
  window.removeEventListener("keydown", onEscapeAfterPrint, true);
}

function onEscapeAfterPrint(event) {
  if (event?.key === "Escape") clearPrintDocument();
}

export function clearPrintDocument() {
  if (fallbackTimer) {
    clearTimeout(fallbackTimer);
    fallbackTimer = 0;
  }
  disarmPostPrintListeners();
  if (liveDoc) {
    liveDoc.remove();
    liveDoc = null;
  }
  if (typeof document !== "undefined") {
    document.querySelectorAll(".print-doc-live").forEach((el) => el.remove());
    document.body?.classList.remove("has-print-doc");
  }
}

function armPostPrintCleanup() {
  if (fallbackTimer) clearTimeout(fallbackTimer);
  fallbackTimer = window.setTimeout(() => {
    clearPrintDocument();
  }, CLEAR_FALLBACK_MS);
  if (!cleanupArmed) {
    cleanupArmed = true;
    window.addEventListener("pointerdown", clearPrintDocument, true);
    window.addEventListener("keydown", onEscapeAfterPrint, true);
  }
}

function beginPrint(host) {
  clearPrintDocument();
  if (!host) return false;
  liveDoc = host;
  if (!host.isConnected) document.body.appendChild(host);
  document.body.classList.add("has-print-doc");
  try {
    window.print();
  } finally {
    armPostPrintCleanup();
  }
  return true;
}

/* --- Route helpers --------------------------------------------------------- */

function viewTitle(root = null) {
  const main = root || document.getElementById("main-content");
  const h = main?.querySelector("h1, .page-title");
  const text = h ? h.textContent.replace(/\s+/g, " ").trim() : "";
  return text || (document.title || "USARD Placement Tracker").split("|")[0].trim();
}

function currentRouteKind() {
  const p = window.location.pathname.replace(/\/+$/, "") || "/";
  if (p === "/print") return "print";
  if (p === "/students") return "students";
  if (p === "/companies") return "companies";
  if (p === "/timeline") return "timeline";
  if (p === "/about") return "about";
  if (p === "/") return "overview";
  return "other";
}

function printSource() {
  const surface = document.querySelector(".dialog-backdrop .dialog-surface");
  if (surface && !surface.querySelector(".print-sheet")) {
    const body = surface.querySelector(".dialog-body");
    const title = surface.querySelector(".dialog-title-text")?.textContent?.replace(/\s+/g, " ").trim() || "";
    if (body) return { root: body, title: title || "Details" };
  }
  const main = document.getElementById("main-content");
  return main ? { root: main, title: viewTitle() } : null;
}

function currentFilters() {
  try {
    return formatActiveFilters(readState(window.location.search));
  } catch {
    return "All batches";
  }
}

export function collectPrintSections() {
  const source = printSource();
  if (!source) return [];
  const clone = source.root.cloneNode(true);
  stripChrome(clone);
  return sectionsFrom(clone).map(({ id, label }) => ({ id, label }));
}

export function buildPrintDocument({ include = null } = {}) {
  const source = printSource();
  if (!source) return null;

  const clone = source.root.cloneNode(true);
  stripChrome(clone);
  const sections = sectionsFrom(clone);
  const chosen = include ? sections.filter((s) => include.has(s.id)) : sections;
  const items = dedupeHeadings(chosen.flatMap((s) => flowItems(s.el, s.label, 0)));
  if (items.length === 0) return null;

  const probe = createPrintProbe();
  document.body.appendChild(probe);
  try {
    const title = source.title;
    const filters = currentFilters();
    const included = include ? chosen.map((s) => s.label).join(", ") : "Everything on this page";
    const headerHtml = printHeaderHtml({
      title: `USARD Placement Tracker — ${title}`,
      facts: [
        { label: "Filters", value: filters },
        { label: "Generated", value: formatDate(new Date().toISOString().slice(0, 10)) },
        { label: "Includes", value: included },
      ],
    });
    const runningTitle = `USARD Placement Tracker — ${title} · ${filters}`;
    const model = paginate(items, probe, headerHtml, runningTitle);

    const host = document.createElement("div");
    host.className = "print-doc print-doc-live is-measuring";
    document.body.appendChild(host);
    document.body.classList.add("has-print-doc");
    fitMountedPages(host, model);
    host.classList.remove("is-measuring");
    return host;
  } finally {
    probe.remove();
  }
}

export function printCurrentView({ include = null } = {}) {
  clearPrintDocument();
  const host = buildPrintDocument({ include });
  return beginPrint(host);
}

/* --- Overview Layout B: 3 A4 pages ----------------------------------------- */

function overviewKpiCell(label, value, note) {
  return `<div class="print-ov-kpi"><span class="print-ov-kpi-label">${escapeHtml(label)}</span><strong class="print-ov-kpi-val num">${escapeHtml(value)}</strong><span class="print-ov-kpi-note">${escapeHtml(note)}</span></div>`;
}

function cleanChartHtml(html) {
  return stripLoading(html)
    .replace(/<button[^>]*data-chart-toggle[^>]*>[\s\S]*?<\/button>/g, "")
    .replace(/<div data-chart-view="table" hidden>[\s\S]*?<\/div>\s*(?=<figcaption)/g, "");
}

export async function buildOverviewDocument({ batch = null, branch = null } = {}) {
  const defaults = { batch: readState(window.location.search).batch };
  const state = readState(window.location.search, defaults);
  const useBatch = batch === null ? state.batch : batch;
  const useBranch = branch === null ? state.branch : branch;
  const params = { batch: useBatch, branch: useBranch };

  const [stats, batchesRes, breakdown, companiesRes, logoManifest] = await Promise.all([
    getJson("/api/stats", params),
    getJson("/api/batches", { branch: useBranch }),
    getJson("/api/breakdown", params),
    getJson("/api/companies", { batch: useBatch, limit: 24, sort: "offers_count", dir: "desc" }),
    loadLogoManifest().catch(() => getLogoManifestSync() || {}),
  ]);

  const filters = printRangeLabel({ batch: useBatch, branch: useBranch });
  const generated = formatDate(new Date().toISOString().slice(0, 10)) || "—";
  const updated = formatDateTimeAsDate(stats.last_updated) || "not loaded";
  const runningTitle = `USARD Placement Tracker — Overview · ${filters}`;
  const batchCount = (batchesRes.items || []).filter((i) => i.batch !== null).length;
  const totalOffers = Math.max(Number(stats.total_offers || 0), 1);

  const headerHtml = printHeaderHtml({
    title: "USARD Placement Tracker — Overview",
    facts: [
      { label: "Filters", value: filters },
      { label: "Generated", value: generated },
      { label: "Data last updated", value: updated },
      { label: "Placement share", value: stats.placement_share_available ? `${formatPercent(stats.placement_share_percentage)} of ${formatNumber(stats.roster_size)}` : "n/a" },
    ],
  });

  // Page 1: 6 headline figures + packages summary + full top-24 company ranking with logos
  const shareNote = stats.placement_share_available
    ? `of ${formatNumber(stats.roster_size)}`
    : useBranch ? "branch only" : "no roster";
  const kpiBand = `<div class="print-ov-kpis">
    ${overviewKpiCell("Offers", formatNumber(stats.total_offers), "placement rows")}
    ${overviewKpiCell("Students placed", formatNumber(stats.total_placed_students), "distinct people")}
    ${overviewKpiCell("Companies", formatNumber(stats.total_companies), "recruiters")}
    ${overviewKpiCell("Batches covered", formatNumber(batchCount), "recorded")}
    ${overviewKpiCell("Multiple offers", formatNumber(stats.students_with_multiple_offers), "2+ offers")}
    ${overviewKpiCell("Placement share", stats.placement_share_available ? formatPercent(stats.placement_share_percentage) : "n/a", shareNote)}
  </div>`;

  const officialAvg = officialAveragePackage(useBatch, useBranch);
  const pkgCount = stats.verified_compensation_count || 0;
  const avgVal = officialAvg ? officialAvg.value : stats.average_package;
  const pkgBand = `<div class="print-ov-pkgs">
    ${overviewKpiCell("Average package", formatLpa(avgVal) ?? "—", officialAvg ? "official report" : "midpoint mean")}
    ${overviewKpiCell("Median package", formatLpa(stats.median_package) ?? "—", `${pkgCount} verified`)}
    ${overviewKpiCell("Highest package", formatLpa(stats.highest_package) ?? "—", "upper bound")}
    ${overviewKpiCell("Lowest package", formatLpa(stats.lowest_package) ?? "—", "lower bound")}
  </div>`;

  const rankRows = (companiesRes.items || []).slice(0, 24).map((c, idx) => {
    const sharePct = `${((Number(c.offers_count || 0) * 100) / totalOffers).toFixed(1)}%`;
    const logo = stripLoading(companyLogoHtml(c.company, logoManifest, 28));
    return `<tr>
      <td class="col-num">${idx + 1}</td>
      <td><div class="print-company-cell">${logo}<span class="print-company-name">${escapeHtml(c.company)}</span></div></td>
      <td class="col-num">${c.offers_count}</td>
      <td class="col-num">${c.students_count}</td>
      <td class="col-num">${sharePct}</td>
      <td class="col-num">${escapeHtml(formatDate(c.latest_post_date) || "—")}</td>
    </tr>`;
  }).join("");

  const rankTitle = companiesRes.total > 24
    ? `Company ranking (top 24 of ${companiesRes.total})`
    : `Company ranking (${(companiesRes.items || []).length})`;
  const page1Body = `
    <div class="print-block">${kpiBand}</div>
    <div class="print-block">${pkgBand}</div>
    <div class="print-block print-ov-rank-block">
      <h3 class="print-block-title">${escapeHtml(rankTitle)}</h3>
      <table class="print-table print-ov-rank">
        <thead><tr>
          <th class="col-rank-num col-num">#</th>
          <th>Company</th>
          <th class="col-rank-offers col-num">Offers</th>
          <th class="col-rank-stu col-num">Students</th>
          <th class="col-rank-share col-num">Share</th>
          <th class="col-rank-date col-num">Latest post</th>
        </tr></thead>
        <tbody>${rankRows || '<tr><td colspan="6" class="muted">No companies recorded.</td></tr>'}</tbody>
      </table>
    </div>`;

  // Page 2: Two matrices side by side + Offers by batch + Branch mix donut + Roles/Pay/Repeat charts
  const charts = stats.charts || {};
  const matrixStudents = renderMatrixTable({
    items: breakdown.items || [],
    batchTotals: breakdown.batch_totals,
    branchTotals: breakdown.branch_totals,
    mode: "students",
    caption: "Distinct students placed by branch and batch",
    state: { batch: useBatch, branch: useBranch },
  });
  const matrixOffers = renderMatrixTable({
    items: breakdown.items || [],
    batchTotals: breakdown.batch_totals,
    branchTotals: breakdown.branch_totals,
    mode: "offers",
    caption: "Offers by branch and batch",
    state: { batch: useBatch, branch: useBranch },
  });
  const batchesTbl = batchesTableHtml(batchesRes.items || [], { batch: useBatch, branch: useBranch });

  const page2Body = `
    <div class="print-block print-ov-pair">
      <div><h3 class="print-block-title">Students placed by branch &amp; batch</h3>${matrixStudents.replace(/<a [^>]*>/g, "").replace(/<\/a>/g, "")}</div>
      <div><h3 class="print-block-title">Offers by branch &amp; batch</h3>${matrixOffers.replace(/<a [^>]*>/g, "").replace(/<\/a>/g, "")}</div>
    </div>
    <div class="print-block print-ov-batches">
      <h3 class="print-block-title">Offers by batch</h3>
      ${batchesTbl.replace(/<a [^>]*>/g, "").replace(/<\/a>/g, "")}
    </div>
    <div class="print-block print-ov-charts-2">
      <div class="print-ov-chart">${cleanChartHtml(renderBranchMixChart(charts.branch_mix || []))}</div>
      <div class="print-ov-chart">${cleanChartHtml(renderRolesChart(charts.roles || []))}</div>
    </div>
    <div class="print-block print-ov-charts-2">
      <div class="print-ov-chart">${cleanChartHtml(renderPayChart(charts.pay || []))}</div>
      <div class="print-ov-chart">${cleanChartHtml(renderRepeatRecruitersChart(charts.repeat_recruiters || []))}</div>
    </div>`;

  // Page 3: Placement percentage grid + Offers over time line chart + Recent offers table
  const matrixPercent = renderMatrixTable({
    items: breakdown.items || [],
    batchTotals: breakdown.batch_totals,
    branchTotals: breakdown.branch_totals,
    mode: "percent",
    caption: "Placement percentage by branch and batch",
    state: { batch: useBatch, branch: useBranch },
  });
  const recentRows = recentOffersTableHtml(stats.recent_placements || [])
    .replace(/<button[^>]*>/g, "<span>")
    .replace(/<\/button>/g, "</span>");

  const page3Body = `
    <div class="print-block print-ov-pct">
      <h3 class="print-block-title">Placement percentage grid</h3>
      ${matrixPercent.replace(/<a [^>]*>/g, "").replace(/<\/a>/g, "")}
    </div>
    <div class="print-block print-ov-chart print-ov-line">
      ${cleanChartHtml(renderOverTimeChart(charts.over_time || []))}
    </div>
    <div class="print-block print-ov-recent">
      <h3 class="print-block-title">Recent offers</h3>
      ${recentRows}
    </div>`;

  const host = document.createElement("div");
  host.className = "print-doc print-doc-live print-doc-overview";
  host.innerHTML = `<div class="print-pages">${[
    printPageHtml({ head: headerHtml, body: page1Body, runningTitle, index: 0, total: 3, pageClass: "print-page--ov1" }),
    printPageHtml({ head: printContHeadHtml(runningTitle), body: page2Body, runningTitle, index: 1, total: 3, pageClass: "print-page--ov2" }),
    printPageHtml({ head: printContHeadHtml(runningTitle), body: page3Body, runningTitle, index: 2, total: 3, pageClass: "print-page--ov3" }),
  ].join("")}</div>`;
  host.querySelectorAll("table").forEach((t) => t.classList.add("print-table"));
  return host;
}

/* --- Full-range builders for Companies & Timeline -------------------------- */

async function fetchAllCompaniesForRange({ batch = "" } = {}) {
  const first = await getJson("/api/companies", { batch, limit: 100, offset: 0, sort: "offers_count", dir: "desc" });
  const total = Number(first.total || 0);
  const all = [...(first.items || [])];
  const offsets = [];
  for (let offset = 100; offset < total && offset < 2000; offset += 100) offsets.push(offset);
  if (offsets.length > 0) {
    const rest = await Promise.all(
      offsets.map((offset) => getJson("/api/companies", { batch, limit: 100, offset, sort: "offers_count", dir: "desc" }))
    );
    for (const p of rest) all.push(...(p.items || []));
  }
  return { items: all, total };
}

export async function buildCompaniesDocument({ batch = "", branch = "", include = null } = {}) {
  const [coRes, breakdown, logoManifest] = await Promise.all([
    fetchAllCompaniesForRange({ batch }),
    getJson("/api/breakdown", { batch, branch }),
    loadLogoManifest().catch(() => getLogoManifestSync() || {}),
  ]);
  const companies = coRes.items || [];
  const filters = printRangeLabel({ batch, branch });
  const wantCompanies = !include || include.has("companies");
  const wantMatrix = !include || include.has("matrix");

  const items = [];
  if (wantCompanies) {
    const rows = companies.map((c) => `<tr>
      <td><div class="print-company-cell">${stripLoading(companyLogoHtml(c.company, logoManifest, 28))}<span class="print-company-name">${escapeHtml(c.company)}</span></div></td>
      <td class="col-num">${c.offers_count}</td>
      <td class="col-num">${c.students_count}</td>
      <td>${escapeHtml((c.roles || []).join(", ") || "—")}</td>
      <td>${escapeHtml((c.batches || []).join(", ") || "—")}</td>
      <td class="col-num">${escapeHtml(formatDate(c.latest_post_date) || "—")}</td>
    </tr>`);
    items.push({
      kind: "table",
      caption: `Companies (${companies.length})`,
      theadHtml: `<thead><tr><th>Company</th><th class="col-rank-offers col-num">Offers</th><th class="col-rank-stu col-num">Students</th><th>Roles</th><th>Batches</th><th class="col-rank-date col-num">Latest post</th></tr></thead>`,
      tfootHtml: "",
      rows,
      text: "Companies",
    });
  }
  if (wantMatrix) {
    const matHtml = renderMatrixTable({
      items: breakdown.items || [],
      batchTotals: breakdown.batch_totals,
      branchTotals: breakdown.branch_totals,
      mode: "students",
      caption: "Branch by batch (students placed)",
      state: { batch, branch },
    }).replace(/<a [^>]*>/g, "").replace(/<\/a>/g, "");
    const tmp = document.createElement("div");
    tmp.innerHTML = matHtml;
    const tbl = tmp.querySelector("table");
    if (tbl) {
      tbl.classList.add("print-table");
      items.push(tableItem(tmp, tbl, "Branch by batch (students placed)"));
    }
  }
  if (items.length === 0) return null;

  const probe = createPrintProbe();
  document.body.appendChild(probe);
  try {
    const headerHtml = printHeaderHtml({
      title: "USARD Placement Tracker — Companies",
      facts: [
        { label: "Filters", value: filters },
        { label: "Companies", value: companies.length },
        { label: "Generated", value: formatDate(new Date().toISOString().slice(0, 10)) },
      ],
    });
    const runningTitle = `USARD Placement Tracker — Companies · ${filters}`;
    const model = paginate(items, probe, headerHtml, runningTitle, { tableClass: "print-table print-co-full" });
    const host = document.createElement("div");
    host.className = "print-doc print-doc-live print-doc-companies is-measuring";
    document.body.appendChild(host);
    document.body.classList.add("has-print-doc");
    fitMountedPages(host, model);
    host.classList.remove("is-measuring");
    return host;
  } finally {
    probe.remove();
  }
}

function timelinePeriodOf(isoDate) {
  const raw = String(isoDate || "");
  return { year: raw.slice(0, 4), month: MONTH_NAMES[Number(raw.slice(5, 7)) - 1] || "" };
}

export async function buildTimelineDocument({ batch = "", branch = "" } = {}) {
  const data = await getJson("/api/timeline", { batch, branch });
  const groups = data.groups || [];
  const totals = data.totals || {};
  const filters = printRangeLabel({ batch, branch });
  const items = [];

  if (groups.length === 0) {
    items.push({ kind: "block", html: `<p class="muted">No placements match these filters.</p>`, text: "Empty", keepWithNext: false });
  } else {
    let currentYear = null;
    let currentMonth = null;
    for (const group of groups) {
      const { year, month } = timelinePeriodOf(group.date);
      if (year !== currentYear) {
        currentYear = year;
        currentMonth = null;
        items.push({
          kind: "block",
          html: `<h2 class="tl-print-year num">${escapeHtml(year)}</h2>`,
          text: year,
          heading: year,
          pureHeading: true,
          keepWithNext: true,
          groupCaption: year,
        });
      }
      if (month !== currentMonth) {
        currentMonth = month;
        items.push({
          kind: "block",
          html: `<h3 class="tl-print-month">${escapeHtml(month)}</h3>`,
          text: month,
          heading: month,
          pureHeading: true,
          keepWithNext: true,
          groupCaption: `${month} ${year}`,
        });
      }
      const dt = formatDate(group.date, group.is_approximate);
      const drives = (group.drives || []).map((d) => {
        const branches = (d.branches || []).length ? ` · ${d.branches.map(escapeHtml).join(", ")}` : "";
        const names = (d.students || []).map((s) => escapeHtml(s.name)).join(", ");
        const stuLabel = d.students_count === 1 ? "student" : "students";
        return `<li class="tl-print-drive"><span class="tl-print-drive-head"><strong>${escapeHtml(d.company)}</strong> · ${d.students_count} ${stuLabel}${branches}</span> — <span class="tl-print-names">${names}</span></li>`;
      }).join("");
      items.push({
        kind: "block",
        html: `<div class="tl-print-date-group"><div class="tl-print-date num">${escapeHtml(dt)}</div><ul class="tl-print-drives">${drives}</ul></div>`,
        text: dt,
        heading: "",
        pureHeading: false,
        keepWithNext: false,
        groupCaption: `${month} ${year}`,
      });
    }
  }

  const probe = createPrintProbe();
  document.body.appendChild(probe);
  try {
    const headerHtml = printHeaderHtml({
      title: "USARD Placement Tracker — Timeline",
      facts: [
        { label: "Filters", value: filters },
        { label: "Summary", value: `${formatNumber(totals.companies || 0)} companies · ${formatNumber(totals.offers || 0)} offers · ${formatNumber(totals.students || 0)} students` },
        { label: "Generated", value: formatDate(new Date().toISOString().slice(0, 10)) },
      ],
    });
    const runningTitle = `USARD Placement Tracker — Timeline · ${filters}`;
    const model = paginate(items, probe, headerHtml, runningTitle, { blockGap: 5 });
    const host = document.createElement("div");
    host.className = "print-doc print-doc-live print-doc-timeline is-measuring";
    document.body.appendChild(host);
    document.body.classList.add("has-print-doc");
    fitMountedPages(host, model);
    host.classList.remove("is-measuring");
    return host;
  } finally {
    probe.remove();
  }
}

/* --- Placed students full-range helper ------------------------------------- */

function isPlacedSheetRoute() {
  return window.location.pathname.replace(/\/+$/, "") === "/print";
}

async function buildPlacedSheetDocument(rangeOverride = null) {
  const { renderPrint } = await import("../pages/print.js");
  const tmp = document.createElement("div");
  tmp.className = "print-staging";
  document.body.appendChild(tmp);
  try {
    renderPrint(tmp, rangeOverride);
    const started = Date.now();
    while (!tmp.querySelector(".print-page") && Date.now() - started < 15000) {
      await new Promise((r) => setTimeout(r, 40));
    }
    const pages = tmp.querySelector(".print-pages");
    if (!pages) return null;
    const host = document.createElement("div");
    host.className = "print-doc print-doc-live";
    host.innerHTML = pages.innerHTML;
    return host;
  } finally {
    tmp.remove();
  }
}

/* --- The print sheet dialog ------------------------------------------------ */

function printSheetContent(sections, { showRange = false, batches = [], branches = [], initialBatch = "", initialBranch = "" } = {}) {
  const wrap = document.createElement("div");
  wrap.className = "print-sheet";
  const rangeHtml = showRange
    ? `<div class="print-sheet-range">
        <label class="field"><span class="field-label">Batch</span>
          <select class="input" data-print-batch>
            <option value="">All batches</option>
            ${batches.map((b) => `<option value="${escapeHtml(b)}"${b === initialBatch ? " selected" : ""}>${escapeHtml(b)}</option>`).join("")}
          </select>
        </label>
        <label class="field"><span class="field-label">Branch</span>
          <select class="input" data-print-branch>
            <option value="">All branches</option>
            ${branches.map((br) => `<option value="${escapeHtml(br)}"${br === initialBranch ? " selected" : ""}>${escapeHtml(br)}</option>`).join("")}
          </select>
        </label>
      </div>`
    : "";
  const rows = sections.map((s) => `<li><label class="print-sheet-row"><input type="checkbox" data-print-section="${s.id}" checked><span class="print-sheet-label">${escapeHtml(s.label)}</span></label></li>`).join("");
  const listHtml = sections.length > 0 ? `<ul class="print-sheet-list">${rows}</ul>` : "";
  wrap.innerHTML = `
    <p class="print-sheet-lead">${showRange ? "Choose the range and sections to include on paper." : "Everything on this page is on the paper. Untick anything you do not want."}</p>
    ${rangeHtml}
    <p class="print-sheet-count" data-print-count></p>
    ${listHtml}
    <div class="print-sheet-actions">
      <button type="button" class="btn" data-dialog-close>Cancel</button>
      <button type="button" class="btn btn-primary" data-print-go>Print</button>
    </div>`;
  return wrap;
}

/* --- The one print control ------------------------------------------------ */

export async function printTab(triggerEl = null) {
  clearPrintDocument();

  if (isPlacedSheetRoute()) {
    try {
      window.print();
    } finally {
      armPostPrintCleanup();
    }
    return true;
  }

  // An open student or company dialog prints itself directly.
  const openSheet = document.querySelector(".dialog-backdrop .dialog-surface");
  if (openSheet && !openSheet.querySelector(".print-sheet")) {
    return printCurrentView();
  }

  const route = currentRouteKind();
  if (route === "overview") {
    return beginPrint(await buildOverviewDocument());
  }

  if (route === "students" || route === "companies" || route === "timeline") {
    const meta = peekGet("/api/meta") || await getJson("/api/meta").catch(() => ({ batches: [], branches: [] }));
    const sections = route === "students"
      ? [{ id: "placed", label: "All matching placed students" }]
      : route === "companies"
        ? [{ id: "companies", label: "Companies table (with logos)" }, { id: "matrix", label: "Branch by batch (students placed)" }]
        : [{ id: "timeline", label: "Placement timeline (grouped by year & month)" }];
    const content = printSheetContent(sections, {
      showRange: true,
      batches: meta.batches || [],
      branches: meta.branches || [],
      initialBatch: "",
      initialBranch: "",
    });
    const countEl = content.querySelector("[data-print-count]");
    const boxes = () => [...content.querySelectorAll("[data-print-section]")];
    const batchSel = content.querySelector("[data-print-batch]");
    const branchSel = content.querySelector("[data-print-branch]");
    const warmRange = () => {
      const batch = batchSel.value;
      const branch = branchSel.value;
      if (route === "students") prefetchGet("/api/students", { batch, branch, sort: "name", dir: "asc", limit: 100, offset: 0 });
      else if (route === "companies") {
        prefetchGet("/api/companies", { batch, limit: 100, offset: 0, sort: "offers_count", dir: "desc" });
        prefetchGet("/api/breakdown", { batch, branch });
      } else prefetchGet("/api/timeline", { batch, branch });
    };
    const syncCount = () => {
      const on = boxes().filter((i) => i.checked).length;
      const range = printRangeLabel({ batch: batchSel.value, branch: branchSel.value });
      countEl.textContent = `${range} · ${on === sections.length ? `All ${sections.length} group${sections.length === 1 ? "" : "s"}` : `${on} of ${sections.length} groups`} will print.`;
      content.querySelector("[data-print-go]").disabled = on === 0;
    };
    boxes().forEach((b) => b.addEventListener("change", syncCount));
    batchSel.addEventListener("change", () => { syncCount(); warmRange(); });
    branchSel.addEventListener("change", () => { syncCount(); warmRange(); });
    syncCount();
    warmRange();

    const dlg = openDialog({ title: "Print", contentEl: content, triggerEl });
    content.querySelector("[data-print-go]").addEventListener("click", async () => {
      const batch = batchSel.value;
      const branch = branchSel.value;
      const picked = new Set(boxes().filter((i) => i.checked).map((i) => i.dataset.printSection));
      if (picked.size === 0) return;
      dlg.close();
      // Build and print directly inside the click handler (no setTimeout).
      if (route === "students") {
        beginPrint(await buildPlacedSheetDocument({ batch, branch, q: "", company: "", offer_type: "", multi_only: false }));
      } else if (route === "companies") {
        beginPrint(await buildCompaniesDocument({ batch, branch, include: picked }));
      } else {
        beginPrint(await buildTimelineDocument({ batch, branch }));
      }
    });
    return true;
  }

  const sections = collectPrintSections();
  if (sections.length <= 1) {
    return printCurrentView();
  }
  const content = printSheetContent(sections, { showRange: false });
  const countEl = content.querySelector("[data-print-count]");
  const boxes = () => [...content.querySelectorAll("[data-print-section]")];
  const syncCount = () => {
    const on = boxes().filter((i) => i.checked).length;
    countEl.textContent = on === sections.length
      ? `All ${sections.length} groups will print.`
      : `${on} of ${sections.length} groups will print.`;
    content.querySelector("[data-print-go]").disabled = on === 0;
  };
  boxes().forEach((b) => b.addEventListener("change", syncCount));
  syncCount();
  const dlg = openDialog({ title: "Print", contentEl: content, triggerEl });
  content.querySelector("[data-print-go]").addEventListener("click", () => {
    const picked = new Set(boxes().filter((i) => i.checked).map((i) => i.dataset.printSection));
    if (picked.size === 0) return;
    dlg.close();
    printCurrentView({ include: picked.size === sections.length ? null : picked });
  });
  return true;
}

/** Ctrl+P and lifecycle cleanup handlers; safe to call once at app start. */
export function installPrintHandlers() {
  if (handlersInstalled || typeof window === "undefined") return;
  handlersInstalled = true;
  window.addEventListener("beforeprint", () => {
    if (!liveDoc && !isPlacedSheetRoute()) {
      liveDoc = buildPrintDocument();
    }
  });
  window.addEventListener("afterprint", clearPrintDocument);
  window.addEventListener("focus", () => { if (liveDoc) clearPrintDocument(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && liveDoc) clearPrintDocument();
  });
}
