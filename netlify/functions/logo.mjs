import { HttpError } from "./lib/http.mjs";
import { isSafeLogoFile, readLogo } from "./lib/logos.mjs";

export const config = { region: "sin" };

const IMMUTABLE = "public, max-age=31536000, immutable";
const MISS_CACHE = "public, max-age=60";

function fileFrom(event) {
  const qs = event.queryStringParameters || {};
  if (qs.file) return String(qs.file);
  const path = (event.path || "").replace(/^\/\.netlify\/functions\/logo/, "").replace(/^\/logos\//, "");
  return path.replace(/^\/+/, "");
}

/**
 * GET /logos/<file>  ->  the logo bytes from the Netlify Blobs "logos" store.
 *
 * Netlify's CDN caches each response for a year (immutable) because a logo never changes
 * under the same file name, so a tile costs one function call the first time it is seen and
 * nothing after that. A missing logo answers 404 with a short cache so a later upload shows
 * up quickly; the frontend falls back to the company initials on that 404.
 */
export async function handler(event) {
  const method = (event.httpMethod || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return {
      statusCode: 405,
      headers: { allow: "GET, HEAD", "cache-control": "no-store" },
      body: "",
    };
  }

  const file = fileFrom(event);
  if (!isSafeLogoFile(file)) {
    return {
      statusCode: 400,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      body: "Invalid logo file name",
    };
  }

  try {
    const logo = await readLogo(file);
    if (!logo) {
      return {
        statusCode: 404,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": MISS_CACHE },
        body: "Logo not found",
      };
    }
    const headers = {
      "content-type": logo.contentType,
      "cache-control": "public, max-age=3600",
      "netlify-cdn-cache-control": IMMUTABLE,
      "x-content-type-options": "nosniff",
    };
    if (logo.etag) headers.etag = logo.etag;
    return {
      statusCode: 200,
      headers,
      body: method === "HEAD" ? "" : logo.bytes.toString("base64"),
      isBase64Encoded: method !== "HEAD",
    };
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    const detail = err instanceof HttpError ? err.detail : "Logo store unavailable";
    return {
      statusCode: status,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      body: detail,
    };
  }
}
