import { getJson } from "../api.js";
import { escapeHtml } from "../format.js";

let manifestCache = null;
let manifestPromise = null;
let fallbackInstalled = false;

/** Where the company -> logo file mapping is served. It used to be a static file; the api
 *  function answers it from the company_logo_map table now, same shape and same URL, so the
 *  page still makes exactly one request for the whole grid. */
export const LOGO_MANIFEST_URL = "/logos/manifest.json";
const LOGO_FILE_RE = /^[a-z0-9][a-z0-9-]{0,63}\.(?:webp|png|svg|jpg)$/;

/** Keep only usable entries, so a half-broken mapping can never render a bad image URL. */
export function sanitizeLogoManifest(data) {
  const out = {};
  if (!data || typeof data !== "object" || Array.isArray(data)) return out;
  for (const [company, file] of Object.entries(data)) {
    const name = String(company || "").trim();
    const value = typeof file === "string" ? file.trim() : "";
    if (name && LOGO_FILE_RE.test(value)) out[name] = value;
  }
  return out;
}

/** Test hook: forget the cached mapping so a fresh fetch can be observed. */
export function resetLogoManifestCache() {
  manifestCache = null;
  manifestPromise = null;
}

export function companyInitials(name) {
  const words = String(name || "")
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w && !["and", "of", "the"].includes(w.toLowerCase()));
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 1).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function initialsColor(name) {
  let h = 2166136261;
  const s = String(name || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hue = Math.abs(h) % 360;
  return `hsl(${hue} 28% 34%)`;
}

export function getLogoManifestSync() {
  return manifestCache;
}

/**
 * Fetch the mapping once and cache it for the life of the page. If the request fails, the
 * page keeps working with initials; the failure is not cached forever, so a later render
 * retries instead of being stuck with an empty grid.
 */
export function loadLogoManifest() {
  if (manifestCache) return Promise.resolve(manifestCache);
  if (manifestPromise) return manifestPromise;
  manifestPromise = getJson(LOGO_MANIFEST_URL)
    .then((data) => {
      manifestCache = sanitizeLogoManifest(data);
      return manifestCache;
    })
    .catch(() => {
      manifestPromise = null;
      return manifestCache || {};
    });
  return manifestPromise;
}

function initialsSpanHtml(name) {
  return `<span class="company-logo-initials" style="color:${initialsColor(name)}">${escapeHtml(companyInitials(name))}</span>`;
}

/**
 * Logos are served by the api function at /logos/<file>, out of the company_logos table in
 * Turso. A logo that has not been uploaded yet answers 404, so swap that one plate to the
 * company initials instead of leaving a broken image. One capture-phase listener covers
 * every tile, including tiles rendered after this runs.
 */
export function installLogoFallback() {
  if (fallbackInstalled || typeof document === "undefined" || !document.addEventListener) return;
  fallbackInstalled = true;
  document.addEventListener(
    "error",
    (event) => {
      const img = event.target;
      if (!img || img.tagName !== "IMG" || !img.classList || !img.classList.contains("company-logo-img")) return;
      const plate = img.closest ? img.closest(".company-logo-plate") : null;
      if (!plate || plate.dataset.fallbackApplied === "1") return;
      plate.dataset.fallbackApplied = "1";
      plate.innerHTML = initialsSpanHtml(img.dataset.company || "");
    },
    true
  );
}

export function companyLogoHtml(companyName, manifest = manifestCache, size = 28) {
  installLogoFallback();
  const name = String(companyName || "");
  const px = Number(size) >= 44 ? 44 : Number(size) >= 36 ? 36 : 28;
  const plateClass = px === 44
    ? "company-logo-plate company-logo-plate--lg"
    : px === 36
      ? "company-logo-plate company-logo-plate--tile"
      : "company-logo-plate";
  const mapped = manifest && Object.prototype.hasOwnProperty.call(manifest, name) ? manifest[name] : "";
  const file = typeof mapped === "string" && LOGO_FILE_RE.test(mapped) ? mapped : "";
  if (file) {
    return `<span class="${plateClass}" aria-hidden="true"><img class="company-logo-img" src="/logos/${encodeURIComponent(file)}" data-company="${escapeHtml(name)}" alt="" width="${px}" height="${px}" loading="lazy" decoding="async"></span>`;
  }
  return `<span class="${plateClass}" aria-hidden="true">${initialsSpanHtml(name)}</span>`;
}
