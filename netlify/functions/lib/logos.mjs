import { HttpError } from "./http.mjs";
import { queryAll, queryOne } from "./db.mjs";

/**
 * Company logos live in Turso, in the company_logos table. They are not kept in git and
 * they are not in Netlify Blobs: the site already depends on one database, so the logos
 * ride on the same connection and need no extra credential.
 *
 * The company name -> file name mapping lives next to the binaries, in the company_logo_map
 * table, and is served at /logos/manifest.json (see lib/logoMap.mjs). GET /logos/<file> serves
 * the bytes from Turso with a one-year immutable CDN cache, so the grid only ever pays for a
 * function call the first time a logo is requested.
 */
export const LOGO_FILE_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}\.(?:webp|png|svg|jpg)$/;

const CONTENT_TYPES = {
  webp: "image/webp",
  png: "image/png",
  svg: "image/svg+xml",
  jpg: "image/jpeg",
};

export const MAX_LOGO_BYTES = 64 * 1024;
export const MAX_LOGOS_PER_UPLOAD = 40;
/** Base64 in JSON inflates the bytes by about a third, so keep a whole batch well under
 *  the 6 MB function payload limit and answer a clear 413 instead of a platform error. */
export const MAX_LOGO_BODY_BYTES = 4 * 1024 * 1024;

/** A logo never changes under the same file name, so the CDN holds it for a year. */
export const LOGO_CACHE_HEADERS = {
  "netlify-cdn-cache-control": "public, max-age=31536000, immutable",
  "cache-control": "public, max-age=3600",
};

/** A missing logo answers with a short cache so a late upload shows up quickly. */
export const LOGO_MISS_CACHE_HEADERS = { "cache-control": "public, max-age=60" };

export function isSafeLogoFile(name) {
  return typeof name === "string" && LOGO_FILE_PATTERN.test(name);
}

export function logoContentType(name) {
  const ext = String(name).split(".").pop().toLowerCase();
  return CONTENT_TYPES[ext] || "application/octet-stream";
}

function etagFor(row) {
  return `"${Number(row.byte_size)}-${row.updated_at}"`;
}

/** Read one logo. Returns null when the row has not been uploaded. */
export async function readLogo(db, file) {
  if (!isSafeLogoFile(file)) throw new HttpError(400, "Invalid logo file name");
  const row = await queryOne(
    db,
    `SELECT file, content_type, bytes, byte_size, updated_at
     FROM company_logos
     WHERE file = ?`,
    [file]
  );
  if (!row || !row.bytes) return null;
  return {
    file: row.file,
    bytes: Buffer.from(row.bytes),
    contentType: row.content_type || logoContentType(row.file),
    etag: etagFor(row),
    byteSize: Number(row.byte_size),
    updatedAt: row.updated_at,
  };
}

/** Store one logo. `bytes` is a Buffer or Uint8Array. */
export async function writeLogo(db, file, bytes, contentType = logoContentType(file)) {
  if (!isSafeLogoFile(file)) throw new HttpError(400, `Invalid logo file name: ${file}`);
  if (!bytes || bytes.length === 0) throw new HttpError(400, `Empty logo file: ${file}`);
  if (bytes.length > MAX_LOGO_BYTES) {
    throw new HttpError(413, `${file} is larger than the ${MAX_LOGO_BYTES / 1024}KB logo limit`);
  }
  const value = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  await db.execute({
    sql: `INSERT INTO company_logos (file, content_type, bytes, byte_size, updated_at)
          VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
          ON CONFLICT (file) DO UPDATE SET
            content_type = excluded.content_type,
            bytes        = excluded.bytes,
            byte_size    = excluded.byte_size,
            updated_at   = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
    args: [file, contentType, value, value.length],
  });
  return { name: file, bytes: value.length, content_type: contentType };
}

/** Every stored logo, by file name. */
export async function listLogos(db) {
  const rows = await queryAll(
    db,
    `SELECT file, content_type, byte_size, updated_at
     FROM company_logos
     ORDER BY file ASC`
  );
  const files = rows.map((row) => ({
    name: row.file,
    bytes: Number(row.byte_size),
    content_type: row.content_type,
    uploaded_at: row.updated_at,
  }));
  return { count: files.length, files };
}

/**
 * Upload a batch of base64-encoded logos.
 * Body: { files: [{ name, data }] }  (data is base64)
 *
 * Anything that fails the whitelist or the size limit is reported back in `rejected`
 * instead of failing the whole batch, so one bad file cannot block an upload of 59.
 */
export async function uploadLogos(db, body) {
  const files = Array.isArray(body && body.files) ? body.files : null;
  if (!files || files.length === 0) throw new HttpError(400, "Expected { files: [{ name, data }] }");
  if (files.length > MAX_LOGOS_PER_UPLOAD) {
    throw new HttpError(413, `At most ${MAX_LOGOS_PER_UPLOAD} logos per request`);
  }
  const stored = [];
  const rejected = [];
  for (const item of files) {
    const name = String((item && item.name) || "");
    if (!isSafeLogoFile(name)) {
      rejected.push({ name, reason: "unsafe file name" });
      continue;
    }
    const bytes = Buffer.from(String((item && item.data) || ""), "base64");
    if (bytes.length === 0) {
      rejected.push({ name, reason: "empty file" });
      continue;
    }
    if (bytes.length > MAX_LOGO_BYTES) {
      rejected.push({ name, reason: `larger than ${MAX_LOGO_BYTES / 1024}KB` });
      continue;
    }
    stored.push({ name, bytes, contentType: logoContentType(name) });
  }

  if (stored.length > 0) {
    await db.batch(
      stored.map((item) => ({
        sql: `INSERT INTO company_logos (file, content_type, bytes, byte_size, updated_at)
              VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
              ON CONFLICT (file) DO UPDATE SET
                content_type = excluded.content_type,
                bytes        = excluded.bytes,
                byte_size    = excluded.byte_size,
                updated_at   = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
        args: [item.name, item.contentType, item.bytes, item.bytes.length],
      })),
      "write"
    );
  }

  return {
    stored: stored.map((item) => ({ name: item.name, bytes: item.bytes.length })),
    rejected,
    stored_count: stored.length,
    rejected_count: rejected.length,
  };
}

/**
 * The response for GET /logos/<file>: the bytes, the right content type, an ETag and the
 * one-year immutable CDN cache. A missing row answers 404 with a short cache so the tile
 * falls back to the company initials and a later upload appears quickly.
 */
export async function logoResponse(db, file, { method = "GET", ifNoneMatch } = {}) {
  if (!isSafeLogoFile(file)) {
    return {
      statusCode: 400,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      body: "Invalid logo file name",
    };
  }
  const logo = await readLogo(db, file);
  if (!logo) {
    return {
      statusCode: 404,
      headers: { "content-type": "text/plain; charset=utf-8", ...LOGO_MISS_CACHE_HEADERS },
      body: "Logo not found",
    };
  }
  const headers = {
    "content-type": logo.contentType,
    etag: logo.etag,
    "x-content-type-options": "nosniff",
    ...LOGO_CACHE_HEADERS,
  };
  if (ifNoneMatch && ifNoneMatch === logo.etag) {
    return { statusCode: 304, headers, body: "" };
  }
  if (method === "HEAD") {
    return { statusCode: 200, headers, body: "" };
  }
  return {
    statusCode: 200,
    headers,
    body: logo.bytes.toString("base64"),
    isBase64Encoded: true,
  };
}
