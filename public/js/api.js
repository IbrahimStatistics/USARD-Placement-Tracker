const TOKEN_KEY = "usard-session-token";
let memoryToken = null;
let unauthorizedHandler = null;

export class ApiError extends Error {
  constructor(status, detail, data = null) {
    super(detail || "Request failed");
    this.name = "ApiError";
    this.status = status;
    this.detail = detail || "Request failed";
    this.data = data;
  }
}

export function setToken(token) {
  memoryToken = token || null;
  try {
    if (memoryToken) sessionStorage.setItem(TOKEN_KEY, memoryToken);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch { /* storage unavailable */ }
}

export function getToken() {
  if (memoryToken) return memoryToken;
  try {
    const saved = sessionStorage.getItem(TOKEN_KEY);
    if (saved) {
      memoryToken = saved;
      return saved;
    }
  } catch { /* ignore */ }
  return null;
}

export function clearToken() {
  setToken(null);
}

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === "function" ? fn : null;
}

function buildUrl(path, params) {
  const qs = new URLSearchParams();
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "" && v !== false) {
        qs.set(k, String(v));
      }
    }
  }
  const str = qs.toString();
  return str ? `${path}?${str}` : path;
}

function buildHeaders(extra = {}, includeAuth = true) {
  const headers = { ...extra };
  const tok = includeAuth ? getToken() : null;
  if (tok) headers.Authorization = `Bearer ${tok}`;
  return headers;
}

async function handleFailure(res, isAuthScoped) {
  let payload = null;
  try { payload = await res.json(); } catch { payload = null; }
  const detail = payload?.detail || `Request failed (${res.status})`;
  if (res.status === 401 && isAuthScoped) {
    clearToken();
    if (unauthorizedHandler) unauthorizedHandler(detail);
  }
  throw new ApiError(res.status, detail, payload);
}

// Public reads are the same answer for a few minutes, and the tabs re-ask for them
// every time you switch. Keeping the answers here turns a tab switch from a network
// round trip into a memory read.
const GET_CACHE_TTL = 5 * 60 * 1000;
const getCache = new Map();
const inflightGets = new Map();

function cloneData(data) {
  return typeof structuredClone === "function" ? structuredClone(data) : data;
}

export function clearGetCache() {
  getCache.clear();
  inflightGets.clear();
}

// The same read the cache already holds, without the promise. A page can start
// from data it has seen before instead of rendering an empty shell first and
// rebuilding it one microtask later.
export function peekGet(path, params) {
  const hit = getCache.get(buildUrl(path, params));
  if (!hit || Date.now() - hit.at > GET_CACHE_TTL) return null;
  return cloneData(hit.data);
}

async function request(method, path, { params, body, formData, blob = false, signal } = {}) {
  const isAdminPage = typeof window !== "undefined" && window.location.pathname.startsWith("/admin");
  const reqParams = method === "GET" && isAdminPage ? { ...params, fresh: "1" } : params;
  const url = buildUrl(path, reqParams);

  const cacheable = method === "GET" && !blob && path.startsWith("/api/") && !path.startsWith("/api/admin/");
  if (cacheable) {
    const hit = getCache.get(url);
    if (hit) {
      if (Date.now() - hit.at <= GET_CACHE_TTL) return cloneData(hit.data);
      getCache.delete(url);
    }
    // Two pages asking for the same thing at once share one request.
    const pending = signal ? null : inflightGets.get(url);
    if (pending) return pending.then(cloneData);
  }

  const headers = body !== undefined ? { "Content-Type": "application/json" } : {};
  const init = {
    method,
    headers: buildHeaders(headers, path.startsWith("/api/admin/") && path !== "/api/admin/login"),
    signal,
  };
  if (formData) init.body = formData;
  else if (body !== undefined) init.body = JSON.stringify(body);

  const run = async () => {
    let res;
    try {
      res = await fetch(url, init);
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      throw new ApiError(0, "Network error. Check your connection and try again.");
    }

    const isAuthScoped = path.startsWith("/api/admin/") && path !== "/api/admin/login";
    if (!res.ok) await handleFailure(res, isAuthScoped);
    if (res.status === 204) return null;
    if (blob) return { blob: await res.blob(), disposition: res.headers.get("content-disposition") || "" };
    return res.json();
  };

  if (!cacheable) return run();

  const pending = run().then((data) => {
    getCache.set(url, { at: Date.now(), data });
    return data;
  });
  if (!signal) {
    inflightGets.set(url, pending);
    const drop = () => inflightGets.delete(url);
    pending.then(drop, drop);
  }
  return pending.then(cloneData);
}

export const getJson = (path, params, signal) => request("GET", path, { params, signal });

// Fire-and-forget read that only exists to leave the answer in the cache.
export const prefetchGet = (path, params) => request("GET", path, { params }).catch(() => null);
export const getBlob = (path, params) => request("GET", path, { params, blob: true });
export const postJson = (path, body) => request("POST", path, { body });
export const patchJson = (path, body) => request("PATCH", path, { body });
export const putJson = (path, body) => request("PUT", path, { body });
export const del = (path, params) => request("DELETE", path, { params });
export const postForm = (path, formData) => request("POST", path, { formData });
