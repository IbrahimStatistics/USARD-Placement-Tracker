import crypto from "node:crypto";
import { queryAll, queryOne } from "./db.mjs";
import { HttpError, ValidationError } from "./http.mjs";
import { isSafeLogoFile } from "./logos.mjs";
import { normalizeWhitespace } from "./normalize.mjs";

/**
 * The company -> logo file mapping used to be public/logos/manifest.json: text in git, so
 * every new company needed a commit and a deploy. It lives in the company_logo_map table
 * now, is served at the same URL the frontend already fetches (/logos/manifest.json), and
 * is edited through /admin/logo-map.
 *
 * The logo binaries stay where they were: company_logos, served by GET /logos/<file>.
 */
export const MANIFEST_ROUTE = "/logos/manifest.json";
export const MANIFEST_CACHE_TAG = "logo-manifest";
const MAX_COMPANY_LENGTH = 120;
const MAX_ENTRIES_PER_REQUEST = 200;

/**
 * The static file was served by the CDN with a revalidating browser cache. Keep that
 * behaviour: the browser always revalidates (cheap 304 against the ETag) and the CDN holds
 * a copy for a minute, which an admin mapping change purges immediately.
 */
export const MANIFEST_CACHE_HEADERS = {
  "netlify-cdn-cache-control": "public, durable, max-age=60, stale-while-revalidate=300",
  "cache-control": "public, max-age=0, must-revalidate",
  "cache-tag": MANIFEST_CACHE_TAG,
};

export function cleanCompanyName(value) {
  const name = normalizeWhitespace(value);
  if (!name) return null;
  return name.length > MAX_COMPANY_LENGTH ? name.slice(0, MAX_COMPANY_LENGTH) : name;
}

function cleanFile(value) {
  const file = normalizeWhitespace(value);
  if (!file) return null;
  return isSafeLogoFile(file) ? file : null;
}

export async function readLogoMap(db) {
  const rows = await queryAll(
    db,
    `SELECT company, file, updated_at
     FROM company_logo_map
     ORDER BY lower(company) ASC, company ASC`
  );
  return rows.map((r) => ({
    company: r.company,
    file: r.file,
    updated_at: r.updated_at,
  }));
}

export async function listLogoMap(db) {
  const items = await readLogoMap(db);
  const files = await queryAll(
    db,
    `SELECT file, byte_size, updated_at FROM company_logos ORDER BY file ASC`
  );
  const mapped = new Set(items.map((i) => i.file));
  return {
    count: items.length,
    items,
    files: files.map((f) => ({ name: f.file, bytes: Number(f.byte_size), uploaded_at: f.updated_at })),
    unmapped_files: files.filter((f) => !mapped.has(f.file)).map((f) => f.file),
    missing_files: items.filter((i) => !files.some((f) => f.file === i.file)).map((i) => i.file),
  };
}

/** The manifest exactly as the frontend expects it: { "Company Name": "file.webp" }. */
export async function buildManifest(db) {
  const rows = await readLogoMap(db);
  const manifest = {};
  for (const row of rows) manifest[row.company] = row.file;
  return manifest;
}

function etagFor(manifest) {
  const digest = crypto.createHash("sha1").update(JSON.stringify(manifest), "utf8").digest("base64url");
  return `"${digest}"`;
}

/** GET/HEAD /logos/manifest.json. Same shape, same caching contract as the static file. */
export async function manifestResponse(db, { method = "GET", ifNoneMatch } = {}) {
  const manifest = await buildManifest(db);
  const body = JSON.stringify(manifest);
  const headers = {
    "content-type": "application/json; charset=utf-8",
    etag: etagFor(manifest),
    "x-content-type-options": "nosniff",
    ...MANIFEST_CACHE_HEADERS,
  };
  if (ifNoneMatch && ifNoneMatch === headers.etag) {
    return { statusCode: 304, headers, body: "" };
  }
  if (method === "HEAD") return { statusCode: 200, headers, body: "" };
  return { statusCode: 200, headers, body };
}

/**
 * Set, change or clear mappings.
 * Body: { items: [{ company, file }] }  (file null/"" removes that company's mapping)
 */
export async function setLogoMapEntries(db, body) {
  const rawItems = Array.isArray(body?.items) ? body.items : body && body.company !== undefined ? [body] : null;
  if (!rawItems || rawItems.length === 0) {
    throw new ValidationError([{ field: "items", message: "items must be a non-empty array of { company, file }" }]);
  }
  if (rawItems.length > MAX_ENTRIES_PER_REQUEST) {
    throw new HttpError(413, `At most ${MAX_ENTRIES_PER_REQUEST} mappings per request`);
  }

  const errors = [];
  const upserts = [];
  const removals = [];
  rawItems.forEach((item, idx) => {
    const company = cleanCompanyName(item?.company);
    if (!company) {
      errors.push({ field: `items[${idx}].company`, message: "company is required" });
      return;
    }
    const rawFile = normalizeWhitespace(item?.file);
    if (rawFile === null) {
      removals.push(company);
      return;
    }
    const file = cleanFile(rawFile);
    if (!file) {
      errors.push({
        field: `items[${idx}].file`,
        message: `file "${rawFile}" must be a slugged logo name such as accenture.webp (lowercase letters, digits, dashes, .webp/.png/.svg/.jpg)`,
      });
      return;
    }
    upserts.push({ company, file });
  });
  if (errors.length > 0) throw new ValidationError(errors);

  // A company name is matched case-insensitively, so "TCS" and "tcs" cannot become two rows
  // that only one of which the frontend ever reads. An existing spelling wins.
  const existing = await queryAll(db, "SELECT company, lower(trim(company)) AS ci FROM company_logo_map");
  const byCi = new Map(existing.map((r) => [r.ci, r.company]));
  const statements = [];
  const applied = [];
  for (const item of upserts) {
    const ci = item.company.toLowerCase();
    const company = byCi.get(ci) || item.company;
    byCi.set(ci, company);
    statements.push({
      sql: `INSERT INTO company_logo_map (company, file, updated_at)
            VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
            ON CONFLICT (company) DO UPDATE SET
              file = excluded.file,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
      args: [company, item.file],
    });
    applied.push({ company, file: item.file });
  }
  for (const company of removals) {
    const ci = company.toLowerCase();
    const target = byCi.get(ci) || company;
    statements.push({ sql: "DELETE FROM company_logo_map WHERE company = ?", args: [target] });
    applied.push({ company: target, file: null });
  }
  if (statements.length > 0) await db.batch(statements, "write");

  const listing = await listLogoMap(db);
  const touched = new Set(applied.map((a) => a.company));
  return {
    applied: applied.length,
    items: listing.items.filter((i) => touched.has(i.company) || applied.some((a) => a.file === null && a.company === i.company)),
    count: listing.count,
    missing_files: listing.missing_files,
    unmapped_files: listing.unmapped_files,
  };
}

export async function deleteLogoMapEntry(db, query) {
  const company = cleanCompanyName(query?.company);
  if (!company) {
    throw new ValidationError([{ field: "company", message: "company query parameter is required" }]);
  }
  const row = await queryOne(
    db,
    "SELECT company FROM company_logo_map WHERE lower(trim(company)) = lower(?)",
    [company]
  );
  if (!row) throw new HttpError(404, "Logo mapping not found");
  await db.execute({ sql: "DELETE FROM company_logo_map WHERE company = ?", args: [row.company] });
  return { company: row.company, removed: true };
}

/**
 * One-time (and safe to re-run) seed from the old static manifest. Existing rows are left
 * alone, so a mapping edited in /admin is never reverted by running the seed again.
 */
export async function seedLogoMap(db, manifest) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new ValidationError([{ field: "manifest", message: "manifest must be a JSON object of company -> file" }]);
  }
  const entries = [];
  const skipped = [];
  for (const [rawCompany, rawFile] of Object.entries(manifest)) {
    const company = cleanCompanyName(rawCompany);
    const file = cleanFile(rawFile);
    if (!company || !file) {
      skipped.push({ company: rawCompany, file: rawFile, reason: !company ? "empty company name" : "unsafe file name" });
      continue;
    }
    entries.push({ company, file });
  }
  let inserted = 0;
  if (entries.length > 0) {
    const before = await queryOne(db, "SELECT COUNT(*) AS c FROM company_logo_map");
    await db.batch(
      entries.map((e) => ({
        sql: `INSERT INTO company_logo_map (company, file, updated_at)
              VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
              ON CONFLICT (company) DO NOTHING`,
        args: [e.company, e.file],
      })),
      "write"
    );
    const after = await queryOne(db, "SELECT COUNT(*) AS c FROM company_logo_map");
    inserted = Number(after?.c || 0) - Number(before?.c || 0);
  }
  const total = await queryOne(db, "SELECT COUNT(*) AS c FROM company_logo_map");
  return {
    manifest_entries: Object.keys(manifest).length,
    valid_entries: entries.length,
    inserted,
    already_present: entries.length - inserted,
    total_mappings: Number(total?.c || 0),
    skipped,
  };
}
