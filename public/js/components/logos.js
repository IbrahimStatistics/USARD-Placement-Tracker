import { getJson } from "../api.js";
import { escapeHtml } from "../format.js";

let manifestCache = null;
let manifestPromise = null;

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

export function loadLogoManifest() {
  if (manifestPromise) return manifestPromise;
  manifestPromise = getJson("/logos/manifest.json")
    .then((data) => {
      manifestCache = data && typeof data === "object" && !Array.isArray(data) ? data : {};
      return manifestCache;
    })
    .catch(() => {
      manifestCache = {};
      return manifestCache;
    });
  return manifestPromise;
}

export function companyLogoHtml(companyName, manifest = manifestCache, size = 28) {
  const name = String(companyName || "");
  const px = Number(size) >= 44 ? 44 : Number(size) >= 36 ? 36 : 28;
  const plateClass = px === 44
    ? "company-logo-plate company-logo-plate--lg"
    : px === 36
      ? "company-logo-plate company-logo-plate--tile"
      : "company-logo-plate";
  const file = manifest && Object.prototype.hasOwnProperty.call(manifest, name) ? manifest[name] : "";
  if (file) {
    return `<span class="${plateClass}" aria-hidden="true"><img class="company-logo-img" src="/logos/${encodeURIComponent(file)}" alt="" width="${px}" height="${px}" loading="lazy" decoding="async"></span>`;
  }
  return `<span class="${plateClass}" aria-hidden="true"><span class="company-logo-initials" style="color:${initialsColor(name)}">${escapeHtml(companyInitials(name))}</span></span>`;
}
