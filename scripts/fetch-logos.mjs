/**
 * Fetch, normalise and install company logos for the USARD Placement Tracker.
 *
 * Usage:
 *   node scripts/fetch-logos.mjs                    # fetch everything missing from the manifest
 *   node scripts/fetch-logos.mjs --force            # refetch every company
 *   node scripts/fetch-logos.mjs --only "TCS"       # one company (repeatable)
 *   node scripts/fetch-logos.mjs --report           # print the per-company source table
 *
 * Rules:
 *  - One request per second per host, robots.txt respected, nothing behind a login.
 *  - A company's own site first (header mark, then og:image, apple-touch-icon, favicon >= 64px).
 *    SOURCES[name].logo lists curated candidates for sites whose markup is unusable or that
 *    block automated requests; those are tried before anything discovered in the page.
 *  - Every file is a 96x96 transparent WebP: the mark is trimmed, then centred and scaled to
 *    fit an 80x80 inner box with its aspect ratio kept. A mark that would end up narrower
 *    than 40px (very tall) is re-fitted by width so it stays legible.
 *  - scripts/logo-manifest-seed.json maps the exact company name the site uses to its file
 *    (the live mapping is the company_logo_map table in Turso; this file seeds it).
 *    Companies with no usable logo stay out of the manifest and fall back to initials.
 *  - Logo images are written to logos-upload/ (gitignored), never into public/logos: they are
 *    uploaded to the Netlify Blobs "logos" store with scripts/upload-logos.mjs.
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const LOGOS_DIR = path.resolve(process.env.LOGOS_DIR || "logos-upload");
// The mapping lives in Turso now (company_logo_map). This file is only the seed list.
const MANIFEST_PATH = path.resolve("scripts/logo-manifest-seed.json");
const UA =
  "USARDPlacementTrackerLogoFetcher/1.0 (+https://usard-placement-tracker.netlify.app; logo sourcing script)";
const TIMEOUT_MS = 20000;
const RATE_MS = 1000;
const CANVAS = 96;
const INNER = 80;
const MIN_WIDTH = 40;

export const COMPANIES = [
  "Accenture",
  "Amar Ujala",
  "Anzo Controls",
  "Atlanta Systems",
  "AutoZone",
  "Aveoearth",
  "AVL India",
  "BARD Robotics and Automation",
  "Biomimicry Technologies",
  "BitQit",
  "Capgemini",
  "Career Plan B",
  "CloudTechner",
  "Codeyoung",
  "Coding Ninjas",
  "Cognizant",
  "CoPilot Networks",
  "Culture Circle",
  "Earth Crust",
  "Ernst & Young",
  "Fujitec",
  "Genpact",
  "GoDaddy",
  "High-Technext Engineering & Telecom",
  "Hireyy",
  "i2V Systems",
  "IBM Consulting",
  "IndiGo",
  "Info Edge India Ltd",
  "Infogain",
  "Infosys",
  "Infosys (HackwithInfy)",
  "Internzvalley",
  "Kadence A&R Systems",
  "KPMG",
  "L&T",
  "Lakshmikumaran & Sridharan (LKS)",
  "MapmyIndia",
  "MathCo",
  "McKinley & Rice",
  "Microsoft",
  "MindSeekers Technologies",
  "Nagarro",
  "NetoAI",
  "Nykaa",
  "OSTTRA",
  "PB Partners",
  "Physics Wallah",
  "Publicis Sapient",
  "Reach Robotics & Automation",
  "Real Time Data Services",
  "RELX Group",
  "RSM USI",
  "RT Camp Solutions",
  "SoftAge",
  "TCS",
  "TensorGo",
  "Terafac",
  "To The New",
  "TVS Motor Company",
  "Uneecops",
  "Unthinkable Solutions",
  "Winsol Hybrid Power",
];

/**
 * Verified site per company. `logo` lists curated candidates tried before page discovery;
 * `file` pins two company names to one shared asset.
 */
export const SOURCES = {
  Accenture: {
    site: "https://www.accenture.com/",
    logo: ["https://upload.wikimedia.org/wikipedia/commons/c/cd/Accenture.svg"],
    note: "accenture.com header mark is a campaign graphic; official wordmark from Wikimedia Commons",
  },
  "Amar Ujala": {
    site: null,
    note: "amarujala.com only publishes a smiley touch icon; the Hindi wordmark in this file came from the earlier verified repo asset",
  },
  "Anzo Controls": {
    site: "https://www.anzocontrols.com/",
    logo: ["https://anzocontrols.com/wp-content/uploads/2024/10/Client_logo_anzo-removebg-preview-2.png"],
    note: "white 'ANZO CONTROLS' wordmark inside segmented ring recolored to dark slate for light-plate legibility",
  },
  "Atlanta Systems": { site: "https://www.atlantasys.com/" },
  AutoZone: {
    site: "https://www.autozone.com/",
    logo: ["https://www.autozone.com/apple-touch-icon.png"],
    note: "autozone.com serves bot challenges; its own 180px touch icon is the usable asset",
  },
  Aveoearth: { site: "https://www.aveoearth.com/", logo: ["https://www.aveoearth.com/logo.png"] },
  "AVL India": {
    site: "https://www.avl.com/",
    logo: ["https://upload.wikimedia.org/wikipedia/commons/5/54/AVL_List_Logo_new.svg"],
    note: "official AVL List GmbH mark from Wikimedia Commons",
  },
  "BARD Robotics and Automation": {
    site: "http://bardrobotics.com/",
    logo: ["http://bardrobotics.com/wp-content/uploads/2025/11/Picture9-1-e1763907058316.webp"],
    note: "official site header logo with white background dropped",
  },
  "Biomimicry Technologies": {
    site: null,
    note: "biomimeticstechnologies.com is Biomimetics Technologies Inc. (unrelated); no public logo found for Indian entity",
  },
  BitQit: { site: "https://www.bitqit.com/", logo: ["https://www.bitqit.com/imgs/logo-7.png"] },
  Capgemini: { site: "https://www.capgemini.com/" },
  "Career Plan B": { site: "https://www.careerplanb.co/" },
  CloudTechner: {
    site: "https://www.cloudtechner.com/",
    logo: ["https://www.cloudtechner.com/assets/img/white-logo.png"],
    note: "only a white-on-dark header mark is published",
  },
  Codeyoung: { site: "https://www.codeyoung.com/", logo: ["https://www.codeyoung.com/images/primary_logo.png"] },
  "Coding Ninjas": {
    site: "https://www.codingninjas.com/",
    logo: ["https://files.codingninjas.com/new-cn-logos-31142.svg"],
    note: "official codingninjas.com SVG with white wordmark fill changed to #18181b for light-plate legibility",
  },
  Cognizant: {
    site: "https://www.cognizant.com/",
    logo: [
      "https://cognizant.scene7.com/is/image/cognizant/CognizantLogo400-6",
      "https://www.cognizant.com/content/dam/cognizant-dot-com/favicon/default-favicon/180x180.png",
    ],
  },
  "CoPilot Networks": { site: "https://www.copilotnet.com/" },
  "Culture Circle": {
    site: "https://www.culture-circle.com/",
    logo: ["https://www.culture-circle.com/assets/favicon/apple-touch-icon.png"],
  },
  "Earth Crust": {
    site: "https://letstryfoods.com/",
    logo: ["https://letstryfoods.com/logo.webp"],
    note: "Let's Try Foods official logo (manufactured by Earth Crust Pvt. Ltd.)",
  },
  "Ernst & Young": { site: "https://www.ey.com/" },
  Fujitec: { site: "https://www.fujitecindia.com/" },
  Genpact: {
    site: "https://www.genpact.com/",
    logo: ["https://www.genpact.com/etc.clientlibs/genpact/clientlibs/clientlib-site/resources/icon-192x192.png"],
    note: "genpact.com only publishes white-on-dark header marks",
  },
  GoDaddy: {
    site: "https://www.godaddy.com/",
    logo: ["https://upload.wikimedia.org/wikipedia/commons/f/fa/GoDaddy_logo.svg"],
    note: "godaddy.com blocks automated requests; official wordmark from Wikimedia Commons",
  },
  "High-Technext Engineering & Telecom": {
    site: "https://high-technext.com/",
    logo: ["https://high-technext.com/img/hitech.png"],
  },
  Hireyy: {
    site: "https://hireyy.com/",
    logo: ["https://hireyy.com/wp-content/uploads/2020/02/Untitled-design-24.png"],
    note: "official dark-navy wordmark variant from hireyy.com",
  },
  "i2V Systems": { site: "https://www.i2vsys.com/" },
  "IBM Consulting": {
    site: "https://www.ibm.com/consulting",
    logo: ["https://upload.wikimedia.org/wikipedia/commons/5/51/IBM_logo.svg"],
    note: "ibm.com serves only a campaign og:image; official wordmark from Wikimedia Commons",
  },
  IndiGo: {
    site: "https://www.goindigo.in/",
    logo: ["https://upload.wikimedia.org/wikipedia/commons/6/69/IndiGo_Airlines_logo.svg"],
    note: "goindigo.in times out from this network; official mark from Wikimedia Commons",
  },
  "Info Edge India Ltd": { site: "https://www.infoedge.in/" },
  Infogain: { site: null, note: "infogain.com now redirects to the Tenarai rebrand; no Infogain mark served" },
  Infosys: {
    site: "https://www.infosys.com/",
    logo: ["https://upload.wikimedia.org/wikipedia/commons/9/95/Infosys_logo.svg"],
    note: "infosys.com blocks automated requests; official logo from Wikimedia Commons",
  },
  "Infosys (HackwithInfy)": { site: "https://www.infosys.com/", file: "infosys.webp" },
  Internzvalley: { site: "https://www.internzvalley.com/", logo: ["https://www.internzvalley.com/favicon.png"] },
  "Kadence A&R Systems": {
    site: "https://www.kadencesystems.in/",
    logo: [
      "https://static.wixstatic.com/media/1a951e_f1375484eefe460d95b00e6e90ce465a~mv2.jpg/v1/fill/w_180,h_180,lg_1,usm_0.66_1.00_0.01/1a951e_f1375484eefe460d95b00e6e90ce465a~mv2.jpg",
    ],
  },
  KPMG: { site: "https://kpmg.com/" },
  "L&T": {
    site: "https://www.larsentoubro.com/",
    logo: ["https://upload.wikimedia.org/wikipedia/commons/2/2b/Larsen-%26-Toubro-Logo.svg"],
    note: "official Larsen & Toubro emblem from Wikimedia Commons",
  },
  "Lakshmikumaran & Sridharan (LKS)": {
    site: "https://www.lkslaw.com/",
    logo: ["https://www.lkslaw.com/brand/lks-logo-blue.png"],
  },
  MapmyIndia: { site: "https://www.mapmyindia.com/" },
  MathCo: { site: "https://mathco.com/", logo: ["https://mathco.com/wp-content/themes/mathco/images/footerLogo.svg"] },
  "McKinley & Rice": { site: null, note: "mckinleyrice.com now redirects to an unrelated Redrob site" },
  Microsoft: {
    site: "https://www.microsoft.com/",
    logo: ["https://upload.wikimedia.org/wikipedia/commons/9/96/Microsoft_logo_%282012%29.svg"],
    note: "microsoft.com serves a bot challenge; official logo from Wikimedia Commons",
  },
  "MindSeekers Technologies": {
    site: "https://mindseekers.live/",
    logo: ["https://mindseekers.live/MindSeekers.png"],
    note: "official MindSeekers Technologies square mark",
  },
  Nagarro: { site: "https://www.nagarro.com/" },
  NetoAI: { site: "https://netoai.ai/", logo: ["https://netoai.ai/_astro/site/apple-touch-icon.png"] },
  Nykaa: {
    site: "https://www.nykaa.com/",
    logo: ["https://upload.wikimedia.org/wikipedia/commons/0/00/Nykaa_New_Logo.svg"],
    note: "nykaa.com blocks automated requests; official wordmark from Wikimedia Commons",
  },
  OSTTRA: {
    site: "https://osttra.com/",
    logo: ["https://osttra.com/wp-content/themes/eprefix-bootstrap/favicon.svg"],
    note: "official OSTTRA gradient arc mark",
  },
  "PB Partners": {
    site: "https://www.pbpartners.com/",
    logo: ["https://www.pbpartners.com/v2/_next/static/media/logo.2191a37c.svg"],
    note: "pbpartners.com returns HTTP 403 to automated requests",
  },
  "Physics Wallah": {
    site: "https://www.pw.live/",
    logo: ["https://static.pw.live/5eb393ee95fab7468a79d189/GLOBAL_CMS/f10eb934-422b-448f-aa2c-157078acb032.webp"],
  },
  "Publicis Sapient": {
    site: "https://www.publicissapient.com/",
    logo: ["https://upload.wikimedia.org/wikipedia/commons/b/bc/PS_Logo_RGB.svg"],
    note: "publicissapient.com renders its header client-side; official logo from Wikimedia Commons",
  },
  "Reach Robotics & Automation": { site: "https://reachtorobotics.com/" },
  "Real Time Data Services": { site: "https://myrealdata.in/" },
  "RELX Group": { site: "https://www.relx.com/" },
  "RSM USI": {
    site: "https://rsmus.com/",
    logo: ["https://upload.wikimedia.org/wikipedia/commons/6/69/RSMStandardLogoRGB.png"],
    note: "official RSM mark from Wikimedia Commons",
  },
  "RT Camp Solutions": {
    site: "https://rtcamp.com/",
    logo: ["https://rtcamp.com/wp-content/uploads/sites/2/2024/09/cropped-rtCamp-Favicon-1.png"],
    note: "official rtCamp site icon mark",
  },
  SoftAge: { site: "https://www.softage.net/" },
  TCS: {
    site: "https://www.tcs.com/",
    logo: [
      "https://upload.wikimedia.org/wikipedia/commons/2/29/Tcs-logo-1.svg",
      "https://upload.wikimedia.org/wikipedia/commons/9/9b/TATA_Consultancy_Services_Logo.svg",
    ],
    note: "tcs.com blocks automated requests; official logo from Wikimedia Commons",
  },
  TensorGo: { site: "https://tensorgo.com/" },
  Terafac: { site: "https://www.terafac.com/" },
  "To The New": {
    site: "https://www.tothenew.com/",
    logo: ["https://www.tothenew.com/themes/custom/ttnd/webinar-image/black-logo.svg"],
  },
  "TVS Motor Company": {
    site: "https://www.tvsmotor.com/",
    logo: ["https://upload.wikimedia.org/wikipedia/en/e/e9/TVS_Motor_logo.svg"],
    note: "tvsmotor.com blocks automated requests; official logo from Wikimedia Commons",
  },
  Uneecops: {
    site: "https://www.uneecops.com/",
    logo: [
      "https://www.uneecops.com/wp-content/uploads/2025/01/UBS-Logo-colored.webp",
      "https://www.uneecops.com/wp-content/uploads/2024/03/UBS-Logo.png",
    ],
  },
  "Unthinkable Solutions": { site: "https://www.unthinkable.co/" },
  "Winsol Hybrid Power": { site: "https://winsolhybrid.com/", logo: ["https://winsolhybrid.com/winsoll.jpeg"] },
};

export function slugifyCompany(name) {
  return (
    String(name || "")
      .replace(/&/g, " and ")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "company"
  );
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const lastHitByHost = new Map();
async function throttle(url) {
  let host;
  try {
    host = new URL(url).host;
  } catch {
    return;
  }
  const last = lastHitByHost.get(host) || 0;
  const wait = RATE_MS - (Date.now() - last);
  if (wait > 0) await sleep(wait);
  lastHitByHost.set(host, Date.now());
}

async function safeFetch(url, { accept = "*/*", timeout = TIMEOUT_MS, binary = false } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    await throttle(url);
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: accept, "Accept-Language": "en-US,en;q=0.9" },
      redirect: "follow",
      signal: ctrl.signal,
    });
    if (!res.ok) return { ok: false, status: res.status, url: res.url || url };
    const body = binary ? Buffer.from(await res.arrayBuffer()) : await res.text();
    return { ok: true, status: res.status, url: res.url || url, body, headers: res.headers };
  } catch (e) {
    return { ok: false, status: 0, url, error: String(e.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

const robotsCache = new Map();
async function robotsAllows(targetUrl) {
  let u;
  try {
    u = new URL(targetUrl);
  } catch {
    return false;
  }
  const origin = u.origin;
  if (!robotsCache.has(origin)) {
    const res = await safeFetch(`${origin}/robots.txt`, { accept: "text/plain", timeout: 8000 });
    const rules = [];
    if (res.ok && typeof res.body === "string") {
      let active = false;
      for (const rawLine of res.body.split(/\r?\n/)) {
        const line = rawLine.split("#")[0].trim();
        if (!line) continue;
        const m = line.match(/^([^:]+):\s*(.*)$/);
        if (!m) continue;
        const k = m[1].toLowerCase();
        const v = m[2].trim();
        if (k === "user-agent") active = v === "*";
        else if (active && k === "disallow" && v) rules.push(v);
        else if (active && k === "allow" && v === "/") rules.length = 0;
      }
    }
    robotsCache.set(origin, rules);
  }
  const disallowed = robotsCache.get(origin) || [];
  return !disallowed.some((rule) => rule === "/" || u.pathname.startsWith(rule));
}

function decodeEntities(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function absolute(base, ref) {
  if (!ref) return null;
  const cleaned = decodeEntities(String(ref).trim());
  if (!cleaned || cleaned.startsWith("data:") || cleaned.startsWith("javascript:")) return null;
  try {
    return new URL(cleaned, base).toString();
  } catch {
    return null;
  }
}

const JUNK =
  /flag|social|payment|badge|award|certificate|partner|client|review|sponsor|avatar|hero|banner|play-?store|app-?store|arrow|chevron|loader|spinner|search-icon|hamburger|close|menu-|quote|testimonial|star|rating|og-image|og-default|share-card|hero\./i;

const GENERIC_TOKENS = new Set([
  "india",
  "systems",
  "system",
  "technologies",
  "technology",
  "solutions",
  "company",
  "limited",
  "consulting",
  "group",
  "services",
  "software",
  "and",
  "the",
]);

/** Distinctive words of a company name, used to prefer that brand's own asset. */
function brandTokens(name) {
  return String(name)
    .toLowerCase()
    .replace(/&/g, " and ")
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !GENERIC_TOKENS.has(t));
}

function metaContent(html, key) {
  const tag = html.match(new RegExp(`<meta[^>]+(?:property|name)\\s*=\\s*["']${key}["'][^>]*>`, "i"));
  if (!tag) return "";
  const c = tag[0].match(/content\s*=\s*["']([^"']*)["']/i);
  return c ? decodeEntities(c[1]) : "";
}

/** Collect logo candidates from a page, best first. */
function collectCandidates(html, base, companyName = "") {
  const tokens = brandTokens(companyName);
  const brandHit = (u) => tokens.some((t) => String(u).toLowerCase().includes(t));
  const out = [];
  const seen = new Set();
  const push = (url, kind, weight, extra = {}) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    out.push({ url, kind, weight, ...extra });
  };

  // Images anywhere in the page whose name, alt or class marks them as the brand mark.
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const src = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    const srcset = tag.match(/\bsrcset\s*=\s*["']([^"']+)["']/i);
    const alt = (tag.match(/\balt\s*=\s*["']([^"']*)["']/i) || [])[1] || "";
    const cls = (tag.match(/\bclass\s*=\s*["']([^"']*)["']/i) || [])[1] || "";
    let ref = src ? src[1] : "";
    if (srcset) {
      const best = srcset[1]
        .split(",")
        .map((p) => p.trim().split(/\s+/))
        .sort(
          (a, b) =>
            (parseFloat((b[1] || "1x").replace(/[^0-9.]/g, "")) || 0) -
            (parseFloat((a[1] || "1x").replace(/[^0-9.]/g, "")) || 0)
        )[0];
      if (best && best[0]) ref = best[0];
    }
    const hay = `${alt} ${cls} ${ref}`.toLowerCase();
    if (JUNK.test(hay)) continue;
    const isLogo = /logo|wordmark|brandmark/.test(hay);
    const isSvg = /\.svg(\?|$)/i.test(ref);
    if (!isLogo && !isSvg) continue;
    if (/favicon|icon-/.test(hay) && !isLogo) continue;
    const weight = (isLogo && isSvg ? 100 : isLogo ? 90 : 60) + (brandHit(ref) ? 40 : 0);
    if (!brandHit(ref) && !/logo|wordmark|brandmark/.test(alt.toLowerCase() + " " + cls.toLowerCase())) {
      push(absolute(base, ref), "header-mark", 55, { label: hay.trim().slice(0, 70) });
      continue;
    }
    push(absolute(base, ref), "header-mark", weight, { label: hay.trim().slice(0, 70) });
  }

  // Inline SVG marks: the real header logo on most modern sites.
  const headerBlock = (html.match(/<header\b[\s\S]*?<\/header>/i) || [""])[0];
  let svgIndex = 0;
  for (const m of html.matchAll(/<svg\b[^>]*>[\s\S]{20,60000}?<\/svg>/gi)) {
    const svg = m[0];
    if (svg.length > 60000 || /<image\b/i.test(svg)) continue;
    const head = svg.slice(0, 400).toLowerCase();
    const named = /(class|id|aria-label|data-[\w-]+)\s*=\s*["'][^"']*logo/.test(head) || /<title[^>]*>[^<]*logo/.test(head);
    const inHeader = headerBlock.includes(svg);
    const before = html.slice(Math.max(0, m.index - 400), m.index);
    const inHomeLink = /<a\b[^>]*href\s*=\s*["']\/(?:[a-z-]{0,6}\/?)?["'][^>]*>\s*$/.test(before);
    if (!named && !inHeader && !inHomeLink) continue;
    if (svg.length < 200) continue;
    push(`inline:${m.index}`, "inline-svg", named ? 99 : inHeader ? 96 : 70, { snippet: svg.slice(0, 120) });
    svgIndex++;
  }

  for (const key of ["og:image", "og:image:url", "twitter:image"]) {
    const v = metaContent(html, key);
    if (v && !JUNK.test(v)) push(absolute(base, v), "og-image", brandHit(v) ? 85 : 45);
  }

  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/rel\s*=\s*["'][^"']*icon[^"']*["']/i.test(tag)) continue;
    const href = tag.match(/href\s*=\s*["']([^"']+)["']/i);
    if (!href) continue;
    const rel = (tag.match(/rel\s*=\s*["']([^"']+)["']/i) || [])[1] || "";
    const sizes = (tag.match(/sizes\s*=\s*["']([^"']+)["']/i) || [])[1] || "";
    const declared = parseInt((sizes.match(/(\d+)x\d+/) || [])[1] || "0", 10);
    const isApple = /apple-touch/i.test(rel);
    push(absolute(base, href[1]), isApple ? "apple-touch" : "icon", isApple ? (declared >= 180 ? 55 : 35) : declared >= 180 ? 50 : 28, {
      sizes,
    });
  }
  return out.sort((a, b) => b.weight - a.weight);
}

/** Pull the largest embedded PNG out of an .ico file, if it has one. */
function pngFromIco(buf) {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return null;
  const count = buf.readUInt16LE(4);
  let best = null;
  for (let i = 0; i < count; i++) {
    const off = 6 + i * 16;
    if (off + 16 > buf.length) break;
    const size = buf.readUInt32LE(off + 8);
    const start = buf.readUInt32LE(off + 12);
    if (!size || start + size > buf.length) continue;
    const slice = buf.subarray(start, start + size);
    if (slice[0] === 0x89 && slice[1] === 0x50) {
      const w = buf[off] === 0 ? 256 : buf[off];
      if (!best || w > best.w) best = { w, buf: Buffer.from(slice) };
    }
  }
  return best ? best.buf : null;
}

async function loadImage(buf, contentType) {
  const isIco =
    /x-icon|vnd\.microsoft\.icon/i.test(contentType || "") || (buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0);
  if (isIco) {
    const png = pngFromIco(buf);
    if (!png) throw new Error("ico without embedded png");
    return sharp(png, { density: 288 });
  }
  return sharp(buf, { density: 288 });
}

async function visibleLuminance(pipeline) {
  const { data, info } = await pipeline.clone().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let sum = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i + 3] < 32) continue;
    sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    n++;
  }
  return n === 0 ? -1 : sum / n;
}

/** Luminance of a uniform opaque background, or null when the corners are transparent. */
async function cornerBackgroundLuminance(pipeline) {
  const { data, info } = await pipeline.clone().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const px = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ].map(([x, y]) => {
    const i = (y * width + x) * channels;
    return [data[i], data[i + 1], data[i + 2], data[i + 3]];
  });
  if (px.some((p) => p[3] < 200)) return null;
  const lums = px.map((p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]);
  if (Math.max(...lums) - Math.min(...lums) > 24) return null;
  return lums.reduce((a, b) => a + b, 0) / lums.length;
}

/** Drop a uniform near-white background so the CSS plate shows through. */
async function dropWhiteBackground(pipeline) {
  const { data, info } = await pipeline.clone().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const corners = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ].map(([x, y]) => {
    const i = (y * width + x) * channels;
    return [data[i], data[i + 1], data[i + 2], data[i + 3]];
  });
  if (!corners.every(([r, g, b, a]) => a > 200 && Math.min(r, g, b) >= 244)) return { pipeline, removed: false };

  for (let i = 0; i < data.length; i += channels) {
    const m = Math.min(data[i], data[i + 1], data[i + 2]);
    let a;
    if (m >= 250) a = 0;
    else if (m <= 218) a = 255;
    else a = Math.round(((250 - m) / 32) * 255);
    const af = a / 255;
    if (af < 0.06) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = 0;
    } else {
      for (let c = 0; c < 3; c++) {
        const v = (data[i + c] - 255 * (1 - af)) / af;
        data[i + c] = Math.max(0, Math.min(255, Math.round(v)));
      }
      data[i + 3] = a;
    }
  }
  return { pipeline: sharp(data, { raw: { width, height, channels } }), removed: true };
}

/** Trim, then fit into a 96x96 canvas with an 80x80 inner box. */
async function normalise(pipeline) {
  const meta = await pipeline.metadata();
  if (!meta.width || !meta.height) throw new Error("no dimensions");

  let trimmed;
  try {
    trimmed = await pipeline.trim({ threshold: 8 }).toBuffer();
  } catch {
    trimmed = await pipeline.toBuffer();
  }
  let base = sharp(trimmed);
  const t = await base.metadata();
  if (!t.width || !t.height || t.width < 8 || t.height < 8) base = pipeline;

  const m = await base.metadata();
  const w = m.width;
  const h = m.height;
  const aspect = w / h;
  if (aspect > 12 || aspect < 1 / 6) throw new Error(`bad aspect ${aspect.toFixed(2)}`);

  let scale = Math.min(INNER / w, INNER / h);
  if (w * scale < MIN_WIDTH) {
    // Very tall/narrow mark: re-fit by width so it stays legible, still inside the canvas.
    scale = Math.min(MIN_WIDTH / w, (CANVAS - 4) / h);
  }
  const targetW = Math.max(1, Math.round(w * scale));
  const targetH = Math.max(1, Math.round(h * scale));

  const resized = await base.resize(targetW, targetH, { fit: "fill", kernel: "lanczos3" }).png().toBuffer();

  return sharp({
    create: { width: CANVAS, height: CANVAS, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: resized, left: Math.round((CANVAS - targetW) / 2), top: Math.round((CANVAS - targetH) / 2) }])
    .webp({ quality: 92, alphaQuality: 96, effort: 5 })
    .toBuffer();
}

function inlineSvgBuffer(html, index) {
  const re = /<svg\b[^>]*>[\s\S]{20,60000}?<\/svg>/gi;
  let m;
  while ((m = re.exec(html))) {
    if (m.index === index) return Buffer.from(m[0]);
  }
  return null;
}

async function buildFromCandidate(candidate, pageHtml) {
  let buf;
  let contentType = "";
  if (candidate.kind === "inline-svg") {
    buf = inlineSvgBuffer(pageHtml, Number(candidate.url.split(":")[1]));
    contentType = "image/svg+xml";
    if (!buf) return { ok: false, reason: "inline svg not found" };
  } else {
    if (!(await robotsAllows(candidate.url))) return { ok: false, reason: "robots.txt disallows" };
    const res = await safeFetch(candidate.url, { accept: "image/*,*/*;q=0.8", binary: true });
    if (!res.ok) return { ok: false, reason: `http ${res.status || res.error}` };
    const ct = (res.headers?.get("content-type") || "").toLowerCase();
    if (ct.includes("text/html") || ct.includes("application/json")) return { ok: false, reason: "not an image" };
    buf = res.body;
    contentType = ct;
  }
  if (!buf || buf.length < 100) return { ok: false, reason: "empty" };
  if (buf.length > 6 * 1024 * 1024) return { ok: false, reason: "too large" };

  let pipeline;
  let isVector = false;
  try {
    pipeline = await loadImage(buf, contentType);
    const meta = await pipeline.metadata();
    isVector = /svg/i.test(meta.format || "") || contentType.includes("svg");
    if (!isVector) {
      const maxSide = Math.max(meta.width, meta.height);
      const minSide = Math.min(meta.width, meta.height);
      const isIcon = candidate.kind === "apple-touch" || candidate.kind === "icon";
      if (isIcon && minSide < 64) return { ok: false, reason: `icon under 64px (${meta.width}x${meta.height})` };
      if (!isIcon && (maxSide < 128 || minSide < 18)) return { ok: false, reason: `small raster ${meta.width}x${meta.height}` };
    }
  } catch (e) {
    return { ok: false, reason: String(e.message || e).slice(0, 60) };
  }

  const white = await dropWhiteBackground(pipeline);
  pipeline = white.pipeline;

  const lum = await visibleLuminance(pipeline);
  if (lum < 0) return { ok: false, reason: "fully transparent" };
  if (lum > 236) return { ok: false, reason: `invisible on light plate (lum ${lum.toFixed(0)})` };

  const cornerLum = await cornerBackgroundLuminance(pipeline);
  if (cornerLum !== null && cornerLum < 70) return { ok: false, reason: `dark background baked in (corner lum ${cornerLum.toFixed(0)})` };

  try {
    const webp = await normalise(pipeline);
    if (webp.length < 200) return { ok: false, reason: "output too small" };
    return { ok: true, webp, whiteRemoved: white.removed };
  } catch (e) {
    return { ok: false, reason: String(e.message || e).slice(0, 60) };
  }
}

async function fetchCompany(name) {
  const source = SOURCES[name] || {};
  const slug = slugifyCompany(name);
  const filename = source.file || `${slug}.webp`;
  const outPath = path.join(LOGOS_DIR, filename);
  const log = { name, filename, attempts: [] };

  if (source.file) {
    if (fs.existsSync(outPath)) {
      log.result = "shared";
      log.note = `reuses ${filename}`;
      return { ok: true, filename, log };
    }
    log.result = "missing";
    log.reason = `shared asset ${filename} not built yet`;
    return { ok: false, log };
  }

  const candidates = [];
  let pageHtml = "";

  if (source.site) {
    if (await robotsAllows(source.site)) {
      const page = await safeFetch(source.site, { accept: "text/html,application/xhtml+xml" });
      if (page.ok && typeof page.body === "string" && page.body.length > 400) {
        pageHtml = page.body;
        for (const c of collectCandidates(pageHtml, page.url, name)) candidates.push(c);
      } else {
        log.attempts.push(`site http ${page.status || page.error}`);
      }
    } else {
      log.attempts.push("site disallowed by robots.txt");
    }
  }

  for (const url of [...(source.logo || [])].reverse()) {
    candidates.unshift({ url, kind: "curated", weight: 200 });
  }

  if (candidates.length === 0) {
    log.result = "missing";
    log.reason = source.site ? "no logo candidates in page" : "no site";
    return { ok: false, log };
  }

  for (const c of candidates) {
    const built = await buildFromCandidate(c, pageHtml);
    if (!built.ok) {
      log.attempts.push(`${c.kind} ${c.url.slice(0, 90)} -> ${built.reason}`);
      continue;
    }
    fs.mkdirSync(LOGOS_DIR, { recursive: true });
    fs.writeFileSync(outPath, built.webp);
    log.result = "ok";
    log.used = c.url;
    log.kind = c.kind;
    log.bytes = built.webp.length;
    if (built.whiteRemoved) log.whiteRemoved = true;
    return { ok: true, filename, log };
  }

  log.result = "missing";
  log.reason = "no usable image";
  return { ok: false, log };
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const report = args.includes("--report");
  const only = args.reduce((acc, a, i) => (a === "--only" ? acc.concat(args[i + 1]) : acc), []);

  fs.mkdirSync(LOGOS_DIR, { recursive: true });
  const manifest = fs.existsSync(MANIFEST_PATH) ? JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8")) : {};

  const targets = only.length ? COMPANIES.filter((c) => only.includes(c)) : COMPANIES;
  const logs = [];
  const results = new Map();
  const queue = [];

  for (const name of targets) {
    const has = manifest[name] && fs.existsSync(path.join(LOGOS_DIR, manifest[name]));
    if (!force && has && !only.length) {
      logs.push({ name, filename: manifest[name], result: "cached" });
      continue;
    }
    queue.push(name);
  }

  let cursor = 0;
  async function worker() {
    while (cursor < queue.length) {
      const name = queue[cursor++];
      const { ok, filename, log } = await fetchCompany(name);
      results.set(name, { ok, filename });
      logs.push(log);
      const tail = ok ? `ok ${filename}${log.kind ? ` via ${log.kind}` : ""}` : `MISSING (${log.reason})`;
      console.error(`${ok ? "[ok]  " : "[miss]"} ${name} -> ${tail}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, Math.max(1, queue.length)) }, worker));

  for (const name of targets) {
    const r = results.get(name);
    if (!r) continue;
    if (r.ok) manifest[name] = r.filename;
    else delete manifest[name];
  }

  const sorted = {};
  for (const key of Object.keys(manifest).sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }))) {
    sorted[key] = manifest[key];
  }
  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(sorted, null, 2)}\n`);

  const found = Object.keys(sorted).length;
  const missing = COMPANIES.filter((c) => !sorted[c]);
  console.error(`\n${found}/${COMPANIES.length} companies have a logo file.`);
  if (missing.length) console.error(`Falling back to initials: ${missing.join(", ")}`);

  if (report) {
    for (const l of logs) {
      console.log(`${l.name}\t${l.result}\t${l.used || ""}\t${l.kind || ""}\t${l.reason || l.note || ""}`);
      for (const a of l.attempts || []) console.log(`\t  - ${a}`);
    }
  }
}

if (process.argv[1] && process.argv[1].endsWith("fetch-logos.mjs")) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
