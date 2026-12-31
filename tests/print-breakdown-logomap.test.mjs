import test from "node:test";
import assert from "node:assert/strict";
import { renderMatrixTable } from "../public/js/components/table.js";
import { renderLogoMapView } from "../public/js/admin/logoMap.js";
import { CLEAR_FALLBACK_MS, clearPrintDocument, installPrintHandlers, printTab } from "../public/js/components/printdoc.js";
import { callApi, event, loginAdmin, makeTestDb, seedFixture } from "./helpers.mjs";

function makeFakeElement(tag = "div") {
  const listeners = new Map();
  const children = [];
  let className = "";
  const classSet = new Set();
  const syncClass = () => { className = [...classSet].join(" "); };
  const el = {
    tagName: tag.toUpperCase(),
    id: "",
    innerHTML: "",
    textContent: "",
    value: "",
    hidden: false,
    disabled: false,
    checked: true,
    dataset: {},
    style: {},
    attributes: new Map(),
    parentNode: null,
    children,
    isConnected: false,
    get className() { return className; },
    set className(v) {
      classSet.clear();
      for (const c of String(v || "").split(/\s+/).filter(Boolean)) classSet.add(c);
      syncClass();
    },
    classList: {
      add: (...cs) => { for (const c of cs) classSet.add(c); syncClass(); },
      remove: (...cs) => { for (const c of cs) classSet.delete(c); syncClass(); },
      contains: (c) => classSet.has(c),
    },
    setAttribute(k, v) { this.attributes.set(k, String(v)); },
    getAttribute(k) { return this.attributes.get(k) ?? null; },
    removeAttribute(k) { this.attributes.delete(k); },
    hasAttribute(k) { return this.attributes.has(k); },
    appendChild(child) {
      child.parentNode = el;
      child.isConnected = el.isConnected;
      children.push(child);
      return child;
    },
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
      }
      this.parentNode = null;
      this.isConnected = false;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(type, ev = {}) {
      for (const fn of [...(listeners.get(type) || [])]) fn(ev);
    },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    cloneNode() {
      const copy = makeFakeElement(tag);
      copy.className = className;
      copy.innerHTML = this.innerHTML;
      copy.textContent = this.textContent;
      return copy;
    },
    focus() {},
  };
  return el;
}

test("calling printTab() twice in a row builds two documents and leaves none mounted with or without afterprint", async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevFetch = globalThis.fetch;
  try {
    const winListeners = new Map();
    const docListeners = new Map();
    const body = makeFakeElement("body");
    body.isConnected = true;
    let printCalls = 0;

    const addL = (map, type, fn) => {
      if (!map.has(type)) map.set(type, []);
      map.get(type).push(fn);
    };
    const remL = (map, type, fn) => {
      const list = map.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    };
    const emit = (map, type, ev = {}) => {
      for (const fn of [...(map.get(type) || [])]) fn(ev);
    };

    const mountedLiveDocs = () => body.children.filter((c) => c.classList.contains("print-doc-live"));
    body.querySelectorAll = (sel) => (sel === ".print-doc-live" ? mountedLiveDocs() : []);

    globalThis.window = {
      location: { pathname: "/", search: "", origin: "http://localhost:8888" },
      print: () => { printCalls += 1; },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener: (t, fn) => addL(winListeners, t, fn),
      removeEventListener: (t, fn) => remL(winListeners, t, fn),
    };
    globalThis.document = {
      body,
      title: "USARD Placement Tracker",
      visibilityState: "visible",
      createElement: (t) => makeFakeElement(t),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: (sel) => (sel === ".print-doc-live" ? mountedLiveDocs() : []),
      addEventListener: (t, fn) => addL(docListeners, t, fn),
      removeEventListener: (t, fn) => remL(docListeners, t, fn),
    };
    globalThis.fetch = async (url) => {
      const u = String(url);
      let data = {};
      if (u.startsWith("/api/stats")) {
        data = {
          total_offers: 10, total_placed_students: 9, total_companies: 2,
          students_with_multiple_offers: 1, roster_size: 100, placement_share_percentage: 9,
          placement_share_available: true, verified_compensation_count: 1,
          average_package: 6, median_package: 6, highest_package: 6, lowest_package: 6,
          recent_placements: [], charts: { over_time: [], roles: [], pay: [], repeat_recruiters: [], branch_mix: [] },
        };
      } else if (u.startsWith("/api/batches")) {
        data = { items: [{ batch: "2023-27", offers: 10, students: 9, roster_size: 100, placement_share_percentage: 9, placement_share_available: true }] };
      } else if (u.startsWith("/api/breakdown")) {
        data = { items: [], batch_totals: [], branch_totals: [], totals: { offers: 10, students: 9 } };
      } else if (u.startsWith("/api/companies")) {
        data = { items: [{ company: "Infosys", offers_count: 6, students_count: 6, roles: ["SE"], batches: ["2023-27"], latest_post_date: "2026-10-01" }], total: 1 };
      } else if (u.startsWith("/logos/manifest.json")) {
        data = { Infosys: "infosys.webp" };
      }
      return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => data };
    };

    installPrintHandlers();

    // Case 1: with afterprint event firing between presses
    await printTab();
    assert.equal(printCalls, 1);
    assert.equal(mountedLiveDocs().length, 1);
    emit(winListeners, "afterprint");
    assert.equal(mountedLiveDocs().length, 0);

    await printTab();
    assert.equal(printCalls, 2);
    assert.equal(mountedLiveDocs().length, 1);
    emit(winListeners, "afterprint");
    assert.equal(mountedLiveDocs().length, 0);

    // Case 2: without any afterprint event — second press still builds, and fallback clears
    await printTab();
    assert.equal(printCalls, 3);
    await printTab();
    assert.equal(printCalls, 4);
    assert.equal(mountedLiveDocs().length, 1);
    await new Promise((r) => setTimeout(r, CLEAR_FALLBACK_MS + 60));
    assert.equal(mountedLiveDocs().length, 0);
    assert.equal(body.classList.contains("has-print-doc"), false);
  } finally {
    clearPrintDocument();
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.fetch = prevFetch;
  }
});

test("renderMatrixTable percent mode and /api/breakdown show batch total %, n/a for unknown branch, and never a dash in Total row", async () => {
  const ctx = await makeTestDb();
  try {
    await seedFixture(ctx.db, [
      { enrollment_no: "00119051721", name: "A", branch: "AI-ML", batch: "2023-27", company: "Co1" },
      { enrollment_no: "00219051722", name: "B", branch: "AI-DS", batch: "2023-27", company: "Co1" },
      { enrollment_no: "00319051723", name: "C", branch: "AI-ML", batch: "2023-27", company: "Co2" },
    ]);
    const token = await loginAdmin();
    await callApi(event("PUT", "/admin/roster", {
      headers: { authorization: `Bearer ${token}` },
      body: { rows: [{ batch: "2023-27", branch: "*", total_students: 20 }] },
    }));

    const res = await callApi(event("GET", "/breakdown", { query: { batch: "2023-27" } }));
    assert.equal(res.status, 200);
    assert.equal(res.json.totals.students, 3);
    assert.equal(res.json.batch_totals.length, 1);
    assert.equal(res.json.batch_totals[0].roster_size, 20);
    assert.equal(res.json.batch_totals[0].placement_share_available, true);
    assert.equal(res.json.batch_totals[0].placement_share_percentage, 15);
    assert.equal(res.json.items[0].roster_size, null);
    assert.equal(res.json.items[0].placement_share_available, false);

    const html = renderMatrixTable({
      items: res.json.items,
      batchTotals: res.json.batch_totals,
      branchTotals: res.json.branch_totals,
      mode: "percent",
      caption: "Placement percentage",
    });
    assert.match(html, /<tfoot><tr><th scope="row">Total<\/th>/);
    const tfoot = html.match(/<tfoot>[\s\S]*?<\/tfoot>/)?.[0] || "";
    assert.match(tfoot, /15\.0%/);
    assert.doesNotMatch(tfoot, /—/);
    assert.match(html, /title="Branch roster not loaded"/);
    assert.match(html, />n\/a</);
    assert.match(html, /Batch totals use the full batch roster\./);
    assert.match(html, /Per-branch percentages appear when per-branch roster counts are loaded\./);
  } finally {
    ctx.cleanup();
  }
});

test("logoMap Save mapping issues a PUT to /api/admin/logo-map, not a POST", async () => {
  const prevFetch = globalThis.fetch;
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const requests = [];
  try {
    globalThis.window = { location: { pathname: "/admin", search: "" } };
    globalThis.document = {
      body: makeFakeElement("body"),
      createElement: (t) => makeFakeElement(t),
      querySelector: () => null,
      getElementById: () => null,
    };
    globalThis.fetch = async (url, init = {}) => {
      requests.push({ url: String(url), method: (init.method || "GET").toUpperCase(), body: init.body });
      return {
        ok: true,
        status: 200,
        headers: { get: () => "application/json" },
        json: async () => ({ count: 1, items: [], files: [], missing_files: [], unmapped_files: [] }),
      };
    };

    const companyInput = makeFakeElement("input");
    companyInput.value = "Infosys";
    const fileInput = makeFakeElement("input");
    fileInput.value = "infosys.webp";
    const form = makeFakeElement("form");
    form.reset = () => { companyInput.value = ""; fileInput.value = ""; };
    const uploadBtn = makeFakeElement("button");
    const uploadInput = makeFakeElement("input");
    const uploadMsg = makeFakeElement("p");
    const errEl = makeFakeElement("p");
    const tableEl = makeFakeElement("div");
    tableEl.querySelectorAll = () => [];
    const datalist = makeFakeElement("datalist");

    const map = {
      "#lg-files": uploadInput,
      "#lg-upload": uploadBtn,
      "#lg-upload-msg": uploadMsg,
      "#lg-form": form,
      "#lg-err": errEl,
      "#lg-table": tableEl,
      "#lg-file-options": datalist,
      "#lg-company": companyInput,
      "#lg-file": fileInput,
    };
    const container = makeFakeElement("div");
    container.querySelector = (sel) => map[sel] || null;

    renderLogoMapView(container);
    form.dispatch("submit", { preventDefault() {} });
    await new Promise((r) => setTimeout(r, 20));

    const saveReq = requests.find((r) => r.url.includes("/api/admin/logo-map") && r.method !== "GET");
    assert.ok(saveReq, "expected a save request to /api/admin/logo-map");
    assert.equal(saveReq.method, "PUT");
    assert.deepEqual(JSON.parse(saveReq.body), { items: [{ company: "Infosys", file: "infosys.webp" }] });
    assert.equal(requests.some((r) => r.url.includes("/api/admin/logo-map") && r.method === "POST"), false);
  } finally {
    globalThis.fetch = prevFetch;
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  }
});
