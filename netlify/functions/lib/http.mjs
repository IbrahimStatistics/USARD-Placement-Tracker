export class HttpError extends Error {
  constructor(status, detail, headers = {}, extra = {}) {
    super(detail);
    this.status = status;
    this.detail = detail;
    this.headers = headers;
    this.extra = extra;
  }
}

export class ValidationError extends HttpError {
  constructor(errors, detail = "Validation error", extra = {}) {
    super(422, detail, {}, { ...extra, errors });
    this.errors = errors;
  }
}

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

const PUBLIC_CACHE_ROUTES = new Set([
  "/meta",
  "/stats",
  "/students",
  "/students.csv",
  "/student",
  "/batches",
  "/companies",
  "/breakdown",
  "/charts",
  "/announcements",
  "/timeline",
]);

export const PUBLIC_CACHE_HEADERS = {
  "netlify-cdn-cache-control": "public, durable, max-age=60, stale-while-revalidate=300",
  "cache-control": "public, max-age=0, must-revalidate",
  "cache-tag": "placements",
};

export function isFreshRequest(query) {
  return query?.fresh !== undefined && query?.fresh !== "" && query?.fresh !== "0";
}

export function applyPublicCache(res, route, method, query) {
  if (method !== "GET" || !res || res.statusCode !== 200) return res;
  if (!PUBLIC_CACHE_ROUTES.has(route) || isFreshRequest(query)) return res;
  return { ...res, headers: { ...res.headers, ...PUBLIC_CACHE_HEADERS } };
}

export async function purgeCacheTags(tags = ["placements"]) {
  const token = process.env.NETLIFY_PURGE_TOKEN;
  const siteId = process.env.NETLIFY_SITE_ID;
  if (!token || !siteId) return { purged: false, reason: "unconfigured" };
  try {
    const res = await fetch("https://api.netlify.com/api/v1/purge", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ site_id: siteId, cache_tags: tags }),
    });
    return { purged: res.ok, status: res.status };
  } catch {
    return { purged: false, reason: "network-error" };
  }
}

export async function purgePlacementsCache() {
  return purgeCacheTags(["placements"]);
}

export function json(status, body, extraHeaders = {}) {
  return {
    statusCode: status,
    headers: { ...JSON_HEADERS, ...extraHeaders },
    body: JSON.stringify(body),
  };
}

export function noContent() {
  return { statusCode: 204, headers: { "cache-control": "no-store" }, body: "" };
}

export function errorResponse(err) {
  if (err instanceof HttpError) {
    return json(err.status, { detail: err.detail, ...err.extra }, err.headers);
  }
  const msg = String(err?.message || "");
  if (err?.code?.startsWith?.("SQLITE_") || /sqlite|libsql|constraint/i.test(msg)) {
    console.error("[db-error]", msg);
    return json(500, { detail: "Database error occurred" });
  }
  console.error("[internal-error]", err?.name || "Error", msg);
  return json(500, { detail: "Internal server error" });
}

export function getHeader(event, name) {
  const target = name.toLowerCase();
  const headers = event?.headers || {};
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === target) return headers[key];
  }
  return undefined;
}

export function getClientIp(event) {
  const raw = getHeader(event, "x-nf-client-connection-ip");
  return raw && String(raw).trim() ? String(raw).trim() : "unknown";
}

export function getQuery(event) {
  const out = {};
  if (event?.queryStringParameters) {
    for (const [k, v] of Object.entries(event.queryStringParameters)) {
      if (v !== undefined && v !== null) out[k] = String(v);
    }
  }
  if (event?.rawUrl) {
    const url = new URL(event.rawUrl);
    for (const [k, v] of url.searchParams.entries()) {
      out[k] = v;
    }
  } else if (event?.rawQuery) {
    const params = new URLSearchParams(event.rawQuery);
    for (const [k, v] of params.entries()) {
      out[k] = v;
    }
  }
  return out;
}

export function getRoute(event) {
  let pathname = "/";
  if (event?.rawUrl) {
    pathname = new URL(event.rawUrl).pathname;
  } else if (event?.path) {
    pathname = event.path.split("?")[0];
  }
  pathname = pathname.replace(/^\/\.netlify\/functions\/api/, "");
  const route = pathname.replace(/^\/api/, "").replace(/\/+$/, "") || "/";
  return route;
}

export function getRawBodyBuffer(event) {
  if (!event?.body) return Buffer.alloc(0);
  if (Buffer.isBuffer(event.body)) return event.body;
  return Buffer.from(event.body, event.isBase64Encoded ? "base64" : "utf8");
}

export function parseJsonBody(event) {
  const buf = getRawBodyBuffer(event);
  if (buf.length === 0) return {};
  try {
    const parsed = JSON.parse(buf.toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new HttpError(400, "Request body must be a JSON object");
    }
    return parsed;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, "Invalid JSON body");
  }
}

export function parseMultipart(event, maxBytes = 10 * 1024 * 1024) {
  const contentType = getHeader(event, "content-type") || "";
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!match) throw new HttpError(400, "Expected multipart/form-data request");
  const raw = getRawBodyBuffer(event);
  if (raw.length > maxBytes) throw new HttpError(413, "Uploaded file exceeds the 10 MB limit");
  if (raw.length === 0) throw new HttpError(400, "Empty upload body");

  const boundary = Buffer.from(`--${match[1] || match[2]}`);
  const fields = {};
  const files = {};
  let pos = raw.indexOf(boundary);
  if (pos === -1) throw new HttpError(400, "Malformed multipart body");

  while (pos !== -1) {
    const partStart = pos + boundary.length;
    if (raw.subarray(partStart, partStart + 2).toString("latin1") === "--") break;
    const headerStart = raw[partStart] === 13 && raw[partStart + 1] === 10 ? partStart + 2 : partStart;
    const nextPos = raw.indexOf(boundary, headerStart);
    if (nextPos === -1) break;
    const headerEnd = raw.indexOf(Buffer.from("\r\n\r\n"), headerStart);
    if (headerEnd === -1 || headerEnd >= nextPos) {
      pos = nextPos;
      continue;
    }
    const headerText = raw.subarray(headerStart, headerEnd).toString("utf8");
    const bodyStart = headerEnd + 4;
    let bodyEnd = nextPos;
    if (raw[bodyEnd - 2] === 13 && raw[bodyEnd - 1] === 10) bodyEnd -= 2;
    const bodyBuf = raw.subarray(bodyStart, bodyEnd);

    const dispMatch = headerText.match(/content-disposition:\s*form-data;([^\r\n]+)/i);
    const disp = dispMatch ? dispMatch[1] : "";
    const nameMatch = disp.match(/\bname="([^"]+)"/i);
    const fileMatch = disp.match(/\bfilename="([^"]*)"/i);
    if (nameMatch) {
      const name = nameMatch[1];
      if (fileMatch) {
        if (bodyBuf.length > maxBytes) throw new HttpError(413, "Uploaded file exceeds the 10 MB limit");
        files[name] = { filename: fileMatch[1], data: bodyBuf };
      } else {
        fields[name] = bodyBuf.toString("utf8");
      }
    }
    pos = nextPos;
  }
  return { fields, files };
}

export function clampPagination(query, defaultLimit = 25, maxLimit = 100) {
  let limit = defaultLimit;
  let offset = 0;
  if (query.limit !== undefined && query.limit !== "") {
    const parsed = Number(query.limit);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > maxLimit) {
      throw new ValidationError([{ field: "limit", message: `limit must be an integer between 1 and ${maxLimit}` }]);
    }
    limit = parsed;
  }
  if (query.offset !== undefined && query.offset !== "") {
    const parsed = Number(query.offset);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new ValidationError([{ field: "offset", message: "offset must be a non-negative integer" }]);
    }
    offset = parsed;
  }
  return { limit, offset };
}

export function escapeCsvCell(value) {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

export function formatDateForCsv(isoDate) {
  if (!isoDate) return "";
  const m = String(isoDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : String(isoDate);
}

export function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

export function csvResponse(filename, headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of rows) lines.push(row.map(escapeCsvCell).join(","));
  return {
    statusCode: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
    body: `\uFEFF${lines.join("\r\n")}\r\n`,
  };
}
