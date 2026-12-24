import { getStore } from "@netlify/blobs";
import { HttpError } from "./http.mjs";

/**
 * Company logos live in a Netlify Blobs store, not in git.
 *
 * public/logos/manifest.json (text, tracked in git) maps the exact company name the site
 * uses to a file name. netlify/functions/logo.mjs serves that file name from Blobs at
 * /logos/<file>, with a one-year immutable CDN cache so the grid only ever pays for a
 * function call the first time a logo is requested.
 */
export const LOGO_STORE_NAME = "logos";

export const LOGO_FILE_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}\.(?:webp|png|svg|jpg)$/;

const CONTENT_TYPES = {
  webp: "image/webp",
  png: "image/png",
  svg: "image/svg+xml",
  jpg: "image/jpeg",
};

export const MAX_LOGO_BYTES = 64 * 1024;
export const MAX_LOGOS_PER_UPLOAD = 40;

export function isSafeLogoFile(name) {
  return typeof name === "string" && LOGO_FILE_PATTERN.test(name);
}

export function logoContentType(name) {
  const ext = String(name).split(".").pop().toLowerCase();
  return CONTENT_TYPES[ext] || "application/octet-stream";
}

export function logoStore() {
  return getStore({ name: LOGO_STORE_NAME, consistency: "strong" });
}

/** Read one logo. Returns null when the file has not been uploaded. */
export async function readLogo(file, store = logoStore()) {
  if (!isSafeLogoFile(file)) throw new HttpError(400, "Invalid logo file name");
  const entry = await store.getWithMetadata(file, { type: "arrayBuffer" });
  if (!entry || !entry.data) return null;
  const bytes = Buffer.from(entry.data);
  return {
    bytes,
    etag: entry.etag || "",
    contentType: (entry.metadata && entry.metadata.contentType) || logoContentType(file),
  };
}

/** Store one logo. `bytes` is a Buffer. */
export async function writeLogo(file, bytes, store = logoStore()) {
  if (!isSafeLogoFile(file)) throw new HttpError(400, `Invalid logo file name: ${file}`);
  if (!bytes || bytes.length === 0) throw new HttpError(400, `Empty logo file: ${file}`);
  if (bytes.length > MAX_LOGO_BYTES) {
    throw new HttpError(413, `${file} is larger than the ${MAX_LOGO_BYTES / 1024}KB logo limit`);
  }
  await store.set(file, bytes, {
    metadata: { contentType: logoContentType(file), bytes: bytes.length },
  });
  return { name: file, bytes: bytes.length };
}

/** Every stored logo, newest metadata first is not needed here: plain name order. */
export async function listLogos(store = logoStore()) {
  const { blobs } = await store.list();
  const files = (blobs || [])
    .map((blob) => ({ name: blob.key, etag: blob.etag || "", uploaded_at: blob.lastModified || null }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  return { count: files.length, files };
}

/**
 * Upload a batch of base64-encoded logos.
 * Body: { files: [{ name, data }] }  (data is base64)
 */
export async function uploadLogos(body, store = logoStore()) {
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
    let bytes;
    try {
      bytes = Buffer.from(String(item.data || ""), "base64");
    } catch {
      rejected.push({ name, reason: "invalid base64" });
      continue;
    }
    if (bytes.length === 0) {
      rejected.push({ name, reason: "empty file" });
      continue;
    }
    if (bytes.length > MAX_LOGO_BYTES) {
      rejected.push({ name, reason: `larger than ${MAX_LOGO_BYTES / 1024}KB` });
      continue;
    }
    await store.set(name, bytes, {
      metadata: { contentType: logoContentType(name), bytes: bytes.length },
    });
    stored.push({ name, bytes: bytes.length });
  }
  return { stored, rejected, stored_count: stored.length, rejected_count: rejected.length };
}
