// The batch currently on campus. Every tab opens on it; the "All batches" pill in the
// filter shows the rest. Bump this line when the next batch is admitted.
export const CURRENT_BATCH = "2023-27";

// "all" in the URL means the reader cleared the batch or branch pills on purpose,
// which is different from leaving the default in place.
const ALL = "all";
const SESSION_KEY = "usard-filters";
export const CARRY_KEYS = ["batch", "branch"];

export function loadSessionFilters() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out = {};
    if (typeof parsed.batch === "string") out.batch = parsed.batch;
    if (typeof parsed.branch === "string") out.branch = parsed.branch;
    return out;
  } catch {
    return {};
  }
}

export function saveSessionFilters(state) {
  if (!state || typeof state !== "object") return;
  const payload = {
    batch: typeof state.batch === "string" ? state.batch : "",
    branch: typeof state.branch === "string" ? state.branch : "",
  };
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(payload));
  } catch { /* storage unavailable */ }
  if (typeof document !== "undefined") {
    document.dispatchEvent(new CustomEvent("filterschange", { detail: payload }));
  }
}

const DEFAULTS = {
  q: "",
  batch: CURRENT_BATCH,
  branch: "",
  company: "",
  offer_type: "",
  multi_only: false,
  sort: "post_date",
  dir: "desc",
  page: 1,
  limit: 25,
  view: "",
};

const FILTER_KEYS = new Set(["q", "batch", "branch", "company", "offer_type", "multi_only", "limit"]);

function readParam(params, key, fallback) {
  const raw = params.get(key);
  if (raw === null) return fallback;
  return raw === ALL ? "" : raw;
}

export function readState(search = window.location.search, overrides = {}) {
  const params = new URLSearchParams(search);
  const base = { ...DEFAULTS, ...overrides };
  const saved = loadSessionFilters();
  const batchFallback = saved.batch !== undefined ? saved.batch : base.batch;
  const branchFallback = saved.branch !== undefined ? saved.branch : base.branch;
  const pageRaw = Number(params.get("page"));
  const limitRaw = Number(params.get("limit"));
  const multiRaw = (params.get("multi_only") || "").toLowerCase();
  return {
    q: params.get("q") || "",
    batch: readParam(params, "batch", batchFallback),
    branch: readParam(params, "branch", branchFallback),
    company: params.get("company") || "",
    offer_type: params.get("offer_type") || "",
    multi_only: multiRaw === "true" || multiRaw === "1",
    sort: params.get("sort") || base.sort,
    dir: params.get("dir") || base.dir,
    page: Number.isInteger(pageRaw) && pageRaw >= 1 ? pageRaw : 1,
    limit: [10, 25, 50, 100].includes(limitRaw) ? limitRaw : base.limit,
    view: params.get("view") || base.view,
  };
}

export function serializeState(state, defaults = {}) {
  const base = { ...DEFAULTS, ...defaults };
  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  const batchValue = state.batch || ALL;
  const branchValue = state.branch || ALL;
  if (batchValue !== (base.batch || ALL)) params.set("batch", batchValue);
  if (branchValue !== (base.branch || ALL)) params.set("branch", branchValue);
  if (state.company) params.set("company", state.company);
  if (state.offer_type) params.set("offer_type", state.offer_type);
  if (state.multi_only) params.set("multi_only", "1");
  if (state.sort && state.sort !== base.sort) params.set("sort", state.sort);
  if (state.dir && state.dir !== base.dir) params.set("dir", state.dir);
  if (state.page && state.page > 1) params.set("page", String(state.page));
  if (state.limit && state.limit !== base.limit) params.set("limit", String(state.limit));
  if (state.view && state.view !== base.view) params.set("view", state.view);
  return params.toString();
}

export function writeState(state, defaults = {}, { replace = false } = {}) {
  const qs = serializeState(state, defaults);
  const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  if (nextUrl !== `${window.location.pathname}${window.location.search}`) {
    if (replace) window.history.replaceState({}, "", nextUrl);
    else window.history.pushState({}, "", nextUrl);
  }
  saveSessionFilters(state);
}

export function patchState(current, patch, defaults = {}) {
  const next = { ...current, ...patch };
  const resetPage = Object.keys(patch).some((k) => FILTER_KEYS.has(k));
  if (resetPage && !("page" in patch)) next.page = 1;
  writeState(next, defaults);
  return next;
}

export function statesEqual(a, b) {
  return serializeState(a) === serializeState(b);
}

export function buildHref(pathname, state, defaults = {}) {
  const qs = serializeState(state, defaults);
  return qs ? `${pathname}?${qs}` : pathname;
}

export function hrefWith(pathname, state = {}, defaults = {}, overrides = {}) {
  const carried = {};
  for (const key of CARRY_KEYS) {
    if (state && state[key] !== undefined) carried[key] = state[key];
  }
  const next = { ...carried, ...overrides };
  const qs = serializeState(next, defaults);
  return qs ? `${pathname}?${qs}` : pathname;
}
