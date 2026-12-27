import { escapeHtml, formatActiveFilters, formatDate } from "../format.js";
import { readState } from "../state.js";
import { openDialog } from "./dialog.js";

/**
 * One print document for the whole site.
 *
 * Every printable view is turned into the same kind of paper document: A4 pages
 * with a document header naming the view and the filters in force, a repeated
 * column header on every sheet of a table, a running title and "Page N of M" in
 * the footer, black on white, and no interactive chrome. The pagination is the
 * same measured one the placed-students sheet has used since c544ee1: rows are
 * one line at a fixed height, the chrome around them is measured once from a
 * probe laid out at the real 182mm width, and the rest is arithmetic.
 *
 * The document is built from the view that is actually on screen, so a print
 * control can only ever print the tab in front of the reader.
 */

const PX_PER_MM = 96 / 25.4;
// The gap between one block and the next, from .print-block's 3.4mm margin.
const BLOCK_GAP = 13;
// A4 portrait at 14mm margins is 182mm x 269mm. 267mm keeps two millimetres of
// slack so a rounding difference can never spill a blank sheet.
export const PAGE_PX = 267 * PX_PER_MM;

const DOC_SUB = "Unofficial student archive · not affiliated with USARD or its Training &amp; Placement Cell";
const DOC_NOTE = "Expected compensation is a company- and role-level estimate, not a confirmed individual salary offer.";

// Things that are a control on a screen and never belong on paper.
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

export function printPageHtml({ head, body, runningTitle, index, total }) {
  return `<section class="print-page" aria-label="Page ${index + 1} of ${total}"><div class="print-page-body">${head}${body}</div>${printFootHtml(runningTitle, index, total)}</section>`;
}

export function createPrintProbe() {
  const probe = document.createElement("div");
  probe.className = "print-measure";
  probe.setAttribute("aria-hidden", "true");
  return probe;
}

/** Lay a fragment out at the real page width and report the height it takes. */
export function measureHtml(probe, html) {
  probe.innerHTML = `<section class="print-page"><div class="print-page-body">${html}</div></section>`;
  return probe.firstElementChild.firstElementChild;
}

/** Height a block of content takes on a page, measured at the real page width. */
function measureBlock(probe, html) {
  const body = measureHtml(probe, `<div class="print-block">${html}</div>`);
  return body.firstElementChild.getBoundingClientRect().height;
}

/* --- Turning a view into printable flow items ------------------------------ */

function headingText(el) {
  const h = el.matches("h1, h2, h3, h4") ? el : el.querySelector("h1, h2, h3, h4, .section-title, .chart-title");
  return h ? h.textContent.replace(/\s+/g, " ").trim() : "";
}

function isPureHeading(el) {
  if (el.matches("h1, h2, h3, h4")) return true;
  return el.matches(".panel-head, .chart-head, .section-head") && !el.querySelector("table, p:not(.muted)");
}

function tableItem(el, table, caption) {
  const thead = table.querySelector("thead");
  const body = table.querySelector("tbody") || table;
  const rows = [...body.rows].map((r) => r.outerHTML);
  return {
    kind: "table",
    caption,
    theadHtml: thead ? thead.outerHTML : "",
    rows,
    text: caption,
  };
}

/**
 * Flatten a view into items in reading order. A container that holds a table is
 * opened up so its heading becomes the table's caption, its table becomes a
 * splittable table item, and anything else it holds stays in place as a block.
 */
function flowItems(container, caption = "", depth = 0) {
  const out = [];
  for (const child of [...container.children]) {
    const table = child.tagName === "TABLE" ? child : child.querySelector("table");
    const head = headingText(child);
    const cap = head || caption;
    if (!table) {
      const text = (child.textContent || "").replace(/\s+/g, " ").trim();
      if (!text && !child.querySelector("img, figure, svg, hr")) continue;
      out.push({ kind: "block", html: child.outerHTML, text, heading: head, pureHeading: isPureHeading(child), groupCaption: cap });
      continue;
    }
    if (child.tagName === "TABLE" || depth >= 3) {
      out.push(tableItem(child, table, cap));
      continue;
    }
    const sub = flowItems(child, cap, depth + 1);
    for (const item of sub) {
      // The panel's own heading is printed as the table's caption, so it must not
      // also appear as a block of its own above it.
      if (item.pureHeading && cap && (item.heading === cap || (item.text || "").startsWith(cap))) continue;
      out.push(item);
    }
  }
  return out;
}

function stripChrome(root) {
  root.querySelectorAll(CHROME).forEach((n) => n.remove());
  // A row that happens to be a button on screen (a student in a company, a
  // company in a list) is still a row on paper: keep what it says, drop the
  // button. Removing it outright would delete the content with it.
  root.querySelectorAll("button").forEach((b) => {
    const row = document.createElement("div");
    row.className = b.className;
    row.innerHTML = b.innerHTML;
    b.replaceWith(row);
  });
  // A chart on paper is its own table: the SVG is a dark-theme drawing that
  // prints as a pale smudge, while the numbers behind it read perfectly in
  // black and white. Every chart on the site already carries that table.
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
  });
  root.querySelectorAll("[contenteditable], [tabindex]").forEach((n) => { n.removeAttribute("tabindex"); });
}

/** One heading per block: a section heading that only repeats the caption of the
 *  table right below it is dropped, so no heading is printed twice. */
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

/* --- Pagination ------------------------------------------------------------ */

/**
 * Place flow items onto pages. A block goes on the current page if it fits and
 * starts a new page if it does not; a table is cut at a row boundary so no row
 * is ever split and every page is as full as the one before it.
 */
function paginate(items, probe, headerHtml, runningTitle) {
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

  /** Open a block up into its children so a long list or a grid can flow. */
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
      heading: "",
      pureHeading: false,
      split: true,
      groupCaption: caption,
      groupIndex: i,
    }));
  }

  const queue = items.slice();
  for (let qi = 0; qi < queue.length; qi++) {
    const item = queue[qi];
    if (item.kind === "table") {
      // Rows are not all the same height once real content is in them, so the
      // whole table is laid out once and every row is measured.
      const fullHtml = `<div class="print-block"><h3 class="print-block-title">${escapeHtml(item.caption)}</h3><table class="print-table">${item.theadHtml}<tbody>${item.rows.join("")}</tbody></table></div>`;
      measureHtml(probe, fullHtml);
      const blockEl = probe.querySelector(".print-block");
      const rowHeights = [...probe.querySelectorAll("tbody tr")].map((tr) => tr.getBoundingClientRect().height);
      const chrome = Math.max(0, (blockEl?.getBoundingClientRect().height || 0) - rowHeights.reduce((a, b) => a + b, 0));
      let index = 0;
      let continued = false;
      while (index < item.rows.length) {
        const available = budget - used - chrome - 4;
        let take = 0;
        let sum = 0;
        while (index + take < item.rows.length && sum + rowHeights[index + take] <= available) {
          sum += rowHeights[index + take];
          take++;
        }
        if (take < 1) {
          if (used > 0) { openPage(false); continue; }
          take = 1;
          sum = rowHeights[index];
        }
        page().items.push({ kind: "table", caption: item.caption, theadHtml: item.theadHtml, rows: item.rows.slice(index, index + take), continued });
        used += chrome + sum + BLOCK_GAP;
        index += take;
        continued = true;
        if (index < item.rows.length) openPage(false);
      }
      continue;
    }

    const height = measureBlock(probe, item.html) + BLOCK_GAP;
    const remaining = budget - used;
    // A block that does not fit the room left is opened up at its children when
    // that still fills the page, and moved whole to the next page when the room
    // left is too small to be worth a slice.
    if (!item.split && height > remaining - 4 && remaining > 220) {
      const kids = splitInto(item);
      if (kids) { queue.splice(qi + 1, 0, ...kids); continue; }
    }
    if (!item.split && height > fullBudget()) {
      const kids = splitInto(item);
      if (kids) { queue.splice(qi + 1, 0, ...kids); continue; }
    }
    if (used + height > budget - 4 && used > 0) openPage(false);
    page().items.push(item);
    used += height;
  }

  const bodyHtml = (p, index) => {
    const parts = [];
    const first = p.items[0];
    if (first && first.groupCaption && first.groupIndex > 0) {
      parts.push(`<h3 class="print-cont-title">${escapeHtml(first.groupCaption)} (continued)</h3>`);
    }
    for (const it of p.items) {
      if (it.kind === "table") {
        const title = it.caption ? `<h3 class="print-block-title">${escapeHtml(it.caption)}${it.continued ? " (continued)" : ""}</h3>` : "";
        parts.push(`<div class="print-block">${title}<table class="print-table">${it.theadHtml}<tbody>${it.rows.join("")}</tbody></table></div>`);
      } else {
        parts.push(`<div class="print-block">${it.html}</div>`);
      }
    }
    return parts.join("");
  };

  // Measured estimate, then measured fact: a page that still overflows gives its
  // last row, or its last block, to the page after it until nothing sits on the
  // trim edge. This is what guarantees no content is ever clipped.
  const headHtmlFor = (i) => (i === 0 ? headerHtml : printContHeadHtml(runningTitle));
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      if (p.items.length === 0) continue;
      let body = measureHtml(probe, headHtmlFor(i) + bodyHtml(p, i));
      let guard = 0;
      while (body.scrollHeight - body.clientHeight > 1 && guard++ < 80) {
        const last = p.items[p.items.length - 1];
        let moved = null;
        if (last.kind === "table" && last.rows.length > 1) {
          moved = { ...last, rows: last.rows.slice(-1), continued: true };
          last.rows = last.rows.slice(0, -1);
        } else if (p.items.length > 1) {
          moved = p.items.pop();
        } else {
          break;
        }
        if (!pages[i + 1]) pages.push({ items: [] });
        pages[i + 1].items.unshift(moved);
        changed = true;
        body = measureHtml(probe, headHtmlFor(i) + bodyHtml(p, i));
      }
    }
    if (!changed) break;
  }

  const render = (p, index, total) => printPageHtml({
    head: index === 0 ? headerHtml : printContHeadHtml(runningTitle),
    body: bodyHtml(p, index),
    runningTitle,
    index,
    total,
  });

  return { pages, render, bodyHtml };
}

/**
 * The probe lays content out at page width; the mounted document lays it out for
 * real. This reads the real pages and hands the last row (or the last block) of
 * any page that overflows to the page after it, then re-renders, until nothing
 * sits on the trim edge. Measured estimate first, measured fact second.
 */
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
        // Move as many trailing rows as the overflow actually needs, so a page
        // gives up a row or two rather than shedding them one at a time into a
        // column of one-row tables.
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
          carried = { ...last, rows: last.rows.slice(-take), continued: true };
          last.rows = last.rows.slice(0, -take);
        }
      } else if (page.items.length > 1) {
        carried = page.items.pop();
      } else if (last.kind === "block") {
        // One block alone on a page and still too tall: open it up and let its
        // children flow, the same way an oversized block is handled on the way in.
        const tmp = document.createElement("div");
        tmp.innerHTML = last.html;
        let holder = tmp;
        while (holder.children.length === 1) holder = holder.children[0];
        const kids = [...holder.children];
        if (kids.length > 1) {
          page.items = [{
            kind: "block", html: kids[0].outerHTML, text: "", heading: "", pureHeading: false,
            split: true, groupCaption: last.groupCaption || "", groupIndex: 0,
          }];
          carried = kids.slice(1).map((k, idx) => ({
            kind: "block", html: k.outerHTML, text: "", heading: "", pureHeading: false,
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
      // Rows of the table that already continues on the next page join it,
      // instead of starting a second one-row table with the same caption.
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

/* --- Building the document for the tab in front of the reader -------------- */

function viewTitle(root = null) {
  const main = root || document.getElementById("main-content");
  const h = main?.querySelector("h1, .page-title");
  const text = h ? h.textContent.replace(/\s+/g, " ").trim() : "";
  return text || (document.title || "USARD Placement Tracker").split("|")[0].trim();
}

/**
 * What is in front of the reader: an open sheet if there is one (a company or a
 * student drill-down), otherwise the page itself. A drill-down printed as the
 * page behind it would be the wrong document entirely.
 */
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

let liveDoc = null;

/**
 * Build the document from the live view. Returns the mounted host element; the
 * caller decides when to print and the host is removed on afterprint.
 */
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
    // Laid out off to the side first, because a page can only be measured once
    // it is in the document, and it must not appear while it is being measured.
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

export function clearPrintDocument() {
  if (liveDoc) {
    liveDoc.remove();
    liveDoc = null;
  }
  document.body.classList.remove("has-print-doc");
}

export function printCurrentView({ include = null } = {}) {
  clearPrintDocument();
  liveDoc = buildPrintDocument({ include });
  if (!liveDoc) return false;
  window.print();
  return true;
}

/* --- The print sheet: what goes on the paper ------------------------------- */

function printSheetContent(sections) {
  const wrap = document.createElement("div");
  wrap.className = "print-sheet";
  const rows = sections.map((s) => `<li><label class="print-sheet-row"><input type="checkbox" data-print-section="${s.id}" checked><span class="print-sheet-label">${escapeHtml(s.label)}</span></label></li>`).join("");
  wrap.innerHTML = `
    <p class="print-sheet-lead">Everything on this page is on the paper. Untick anything you do not want.</p>
    <p class="print-sheet-count" data-print-count></p>
    <ul class="print-sheet-list">${rows}</ul>
    <div class="print-sheet-actions">
      <button type="button" class="btn" data-dialog-close>Cancel</button>
      <button type="button" class="btn btn-primary" data-print-go>Print</button>
    </div>`;
  return wrap;
}

/* --- The one print control ------------------------------------------------ */

function isPlacedSheetRoute() {
  return window.location.pathname.replace(/\/+$/, "") === "/print";
}

function isStudentsRoute() {
  return /^\/students\/?$/.test(window.location.pathname);
}

/**
 * The students tab is the placed-students list, so its print is the full sheet:
 * every matching student, not the twenty-five rows on the screen. That document
 * already exists and was signed off, so it is built here rather than rebuilt.
 */
async function buildPlacedSheetDocument() {
  const { renderPrint } = await import("../pages/print.js");
  const tmp = document.createElement("div");
  tmp.className = "print-staging";
  document.body.appendChild(tmp);
  renderPrint(tmp);
  const started = Date.now();
  while (!tmp.querySelector(".print-page") && Date.now() - started < 15000) {
    await new Promise((r) => setTimeout(r, 60));
  }
  const pages = tmp.querySelector(".print-pages");
  if (!pages) return null;
  const pagesHtml = pages.innerHTML;
  tmp.remove();
  const host = document.createElement("div");
  host.className = "print-doc print-doc-live";
  host.innerHTML = pagesHtml;
  return host;
}

function mountAndPrint(host) {
  if (!host) return false;
  liveDoc = host;
  document.body.appendChild(host);
  document.body.classList.add("has-print-doc");
  window.print();
  return true;
}

export async function printTab(triggerEl = null) {
  if (liveDoc) return;
  // The placed-students page is already the document; printing it prints it.
  if (isPlacedSheetRoute()) {
    window.print();
    return;
  }
  if (isStudentsRoute()) {
    clearPrintDocument();
    mountAndPrint(await buildPlacedSheetDocument());
    return;
  }
  // An open sheet is already one subject; it prints itself, with no chooser.
  const openSheet = document.querySelector(".dialog-backdrop .dialog-surface");
  if (openSheet && !openSheet.querySelector(".print-sheet")) {
    printCurrentView();
    return;
  }
  const sections = collectPrintSections();
  if (sections.length <= 1) {
    printCurrentView();
    return;
  }
  const content = printSheetContent(sections);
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
    const picked = new Set(
      [...content.querySelectorAll("[data-print-section]")].filter((i) => i.checked).map((i) => i.dataset.printSection)
    );
    dlg.close();
    // Let the sheet finish closing before the print preview takes the screen.
    setTimeout(() => {
      if (picked.size === 0) return;
      printCurrentView({ include: picked.size === sections.length ? null : picked });
    }, 70);
  });
}

/** Ctrl+P prints the tab too, with everything on it included. */
export function installPrintHandlers() {
  window.addEventListener("beforeprint", () => {
    if (!liveDoc) buildPrintDocument();
  });
  window.addEventListener("afterprint", () => {
    clearPrintDocument();
  });
}
