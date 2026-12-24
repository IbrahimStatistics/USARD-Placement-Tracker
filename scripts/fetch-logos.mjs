import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { ensureDb } from "../netlify/functions/lib/db.mjs";
import { getMeta } from "../netlify/functions/lib/stats.mjs";

const LIVE_META_URL = "https://usard-placement-tracker.netlify.app/api/meta";
const LOGOS_DIR = path.resolve("public/logos");
const MANIFEST_PATH = path.join(LOGOS_DIR, "manifest.json");
const UA = "USARDPlacementTrackerLogoFetcher/1.0 (https://usard-placement-tracker.netlify.app)";
const TIMEOUT_MS = 8000;
const RATE_MS = 1000;

const SEARCH_ALIASES = {
  "TCS": "Tata Consultancy Services",
  "IBM Consulting": "IBM",
  "Infosys (HackwithInfy)": "Infosys",
  "Info Edge India Ltd": "Info Edge",
  "RSM USI": "RSM International",
  "TVS Motor Company": "TVS Motor Company",
};

const KNOWN_DOMAINS = {
  "Accenture": "https://www.accenture.com",
  "Anzo Controls": "https://anzocontrols.com",
  "Atlanta Systems": "https://www.atlantasystems.com",
  "AVL India": "https://www.avl.com",
  "BitQit": "https://bitqit.com",
  "Capgemini": "https://www.capgemini.com",
  "Career Plan B": "https://careerplanb.co",
  "Codeyoung": "https://www.codeyoung.com",
  "Coding Ninjas": "https://www.codingninjas.com",
  "Culture Circle": "https://www.culture-circle.com",
  "Hireyy": "https://hireyy.com",
  "i2V Systems": "https://www.i2vsys.com",
  "IBM Consulting": "https://www.ibm.com",
  "IndiGo": "https://www.goindigo.in",
  "Info Edge India Ltd": "https://www.infoedge.in",
  "Infogain": "https://www.infogain.com",
  "Infosys (HackwithInfy)": "https://www.infosys.com",
  "Internzvalley": "https://internzvalley.com",
  "KPMG": "https://kpmg.com",
  "Lakshmikumaran & Sridharan (LKS)": "https://www.lakshmisri.com",
  "MapmyIndia": "https://www.mapmyindia.com",
  "McKinley & Rice": "https://www.mckinleyrice.com",
  "Nagarro": "https://www.nagarro.com",
  "NetoAI": "https://www.netoai.com",
  "PB Partners": "https://www.pbpartners.com",
  "Physics Wallah": "https://www.pw.live",
  "Real Time Data Services": "https://www.myrealdata.com",
  "RSM USI": "https://rsmus.com",
  "RT Camp Solutions": "https://rtcamp.com",
  "TCS": "https://www.tcs.com",
  "TensorGo": "https://www.tensorgo.com",
  "Terafac": "https://www.terafac.com",
  "To The New": "https://www.tothenew.com",
  "TVS Motor Company": "https://www.tvsmotor.com",
  "Uneecops": "https://www.uneecops.com",
  "Unthinkable Solutions": "https://www.unthinkable.co",
};

export function slugifyCompany(name) {
  return String(name || "")
    .replace(/&/g, " and ")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "company";
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function safeFetch(url, { accept = "*/*", timeout = TIMEOUT_MS } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: accept },
      redirect: "follow",
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return res;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const robotsCache = new Map();
async function isAllowedByRobots(targetUrl) {
  let u;
  try { u = new URL(targetUrl); } catch { return false; }
  const origin = u.origin;
  if (!robotsCache.has(origin)) {
    const res = await safeFetch(`${origin}/robots.txt`, { accept: "text/plain", timeout: 4000 });
    const rules = [];
    if (res) {
      const txt = await res.text();
      let active = false;
      for (const rawLine of txt.split(/\r?\n/)) {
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

function resolveAbs(base, ref) {
  if (!ref) return null;
  const cleaned = String(ref).trim().replace(/&amp;/g, "&");
  if (!cleaned || cleaned.startsWith("data:")) return null;
  try { return new URL(cleaned, base).toString(); } catch { return null; }
}

function extractHtmlLogoUrls(html, baseUrl) {
  const candidates = [];
  const touchIcons = [...html.matchAll(/<link[^>]+rel=["'][^"']*apple-touch-icon[^"']*["'][^>]+href=["']([^"']+)["']/gi)];
  for (const m of touchIcons) candidates.push(resolveAbs(baseUrl, m[1]));

  const icons = [...html.matchAll(/<link[^>]+rel=["'][^"']*icon["'][^>]+href=["']([^"']+)["']/gi)];
  for (const m of icons) candidates.push(resolveAbs(baseUrl, m[1]));

  const headerMatch = html.match(/<header\b[\s\S]*?<\/header>/i);
  if (headerMatch) {
    const imgs = [...headerMatch[0].matchAll(/<img[^>]+>/gi)];
    for (const tag of imgs) {
      if (!/logo|brand/i.test(tag[0])) continue;
      if (/arrow|chevron|search|menu|close/i.test(tag[0])) continue;
      const src = tag[0].match(/src=["']([^"']+)["']/i);
      if (src) candidates.push(resolveAbs(baseUrl, src[1]));
    }
  }
  return [...new Set(candidates.filter(Boolean))];
}

async function lookupWikidata(companyName) {
  const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(companyName)}&language=en&format=json&limit=3`;
  const res = await safeFetch(searchUrl, { accept: "application/json" });
  if (!res) return { domain: null, wikimediaFile: null };
  const data = await res.json().catch(() => null);
  const hits = data?.search || [];
  for (const hit of hits) {
    const desc = String(hit.description || "").toLowerCase();
    if (desc && /film|song|album|book|novel|person|actor|cricketer|football|village|city|river/.test(desc)) continue;
    const entityUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(hit.id)}&props=claims&format=json`;
    const eRes = await safeFetch(entityUrl, { accept: "application/json" });
    if (!eRes) continue;
    const eData = await eRes.json().catch(() => null);
    const claims = eData?.entities?.[hit.id]?.claims || {};
    const siteRaw = claims.P856?.[0]?.mainsnak?.datavalue?.value || null;
    const logoFile = claims.P154?.[0]?.mainsnak?.datavalue?.value || null;
    if (siteRaw || logoFile) {
      let domain = null;
      if (siteRaw) {
        try { domain = new URL(siteRaw).origin; } catch { domain = null; }
      }
      return { domain, wikimediaFile: logoFile };
    }
  }
  return { domain: null, wikimediaFile: null };
}

async function wikimediaFileToUrl(filename) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(`File:${filename}`)}&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=256&format=json`;
  const res = await safeFetch(url, { accept: "application/json" });
  if (!res) return null;
  const data = await res.json().catch(() => null);
  const pages = Object.values(data?.query?.pages || {});
  const info = pages[0]?.imageinfo?.[0];
  return info?.thumburl || info?.url || null;
}

async function searchWikimediaLogo(companyName) {
  const q = `${companyName} logo`;
  const url = `https://commons.wikimedia.org/w/api.php?action=query&list=search&srnamespace=6&srlimit=5&srsearch=${encodeURIComponent(q)}&format=json`;
  const res = await safeFetch(url, { accept: "application/json" });
  if (!res) return [];
  const data = await res.json().catch(() => null);
  const hits = (data?.query?.search || []).map((h) => h.title.replace(/^File:/i, ""));
  const nameLower = companyName.toLowerCase();
  const tokens = nameLower.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  const urls = [];
  for (const title of hits) {
    const tl = title.toLowerCase();
    if (!/\.(svg|png|webp|jpe?g)$/i.test(tl)) continue;
    if (!tokens.some((t) => tl.includes(t))) continue;
    if (/logo|icon|wordmark|symbol|emblem/.test(tl)) {
      const imgUrl = await wikimediaFileToUrl(title);
      if (imgUrl) urls.push(imgUrl);
    }
  }
  return urls;
}

async function downloadAndProcessWebp(imgUrl, outPath) {
  if (!imgUrl) return false;
  if (!(await isAllowedByRobots(imgUrl))) return false;
  const res = await safeFetch(imgUrl, { accept: "image/*,*/*;q=0.8" });
  if (!res) return false;
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("text/html") || ct.includes("application/json")) return false;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 100 || buf.length > 5 * 1024 * 1024) return false;
  try {
    let img = sharp(buf, { density: 288 });
    const meta = await img.metadata();
    if (!meta.width || !meta.height || meta.width < 16 || meta.height < 16) return false;
    try {
      const trimmed = await img.trim({ threshold: 10 }).toBuffer();
      img = sharp(trimmed);
    } catch {
      img = sharp(buf, { density: 288 });
    }
    const out = await img
      .resize(96, 96, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 82, alphaQuality: 90 })
      .toBuffer();
    if (out.length < 80) return false;
    fs.writeFileSync(outPath, out);
    return true;
  } catch {
    return false;
  }
}

async function loadCompanyNames() {
  const localFlag = process.argv.includes("--local");
  if (!localFlag) {
    const res = await safeFetch(LIVE_META_URL, { accept: "application/json" });
    if (res) {
      const data = await res.json().catch(() => null);
      if (Array.isArray(data?.companies) && data.companies.length > 0) return data.companies;
    }
  }
  const db = await ensureDb();
  const meta = await getMeta(db);
  return meta.companies || [];
}

async function main() {
  fs.mkdirSync(LOGOS_DIR, { recursive: true });
  const existingManifest = fs.existsSync(MANIFEST_PATH)
    ? JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"))
    : {};
  const companies = await loadCompanyNames();
  const onlyMissing = process.argv.includes("--missing-only");
  const manifest = { ...existingManifest };
  const found = [];
  const missing = [];

  for (let i = 0; i < companies.length; i++) {
    const name = companies[i];
    const slug = slugifyCompany(name);
    const filename = `${slug}.webp`;
    const outPath = path.join(LOGOS_DIR, filename);

    if (onlyMissing && manifest[name] && fs.existsSync(path.join(LOGOS_DIR, manifest[name]))) {
      found.push(`${name} -> ${manifest[name]} (cached)`);
      continue;
    }

    let ok = false;
    let source = "";
    const knownDomain = KNOWN_DOMAINS[name] || null;
    const queryName = SEARCH_ALIASES[name] || name;
    const { domain: wikiDomain, wikimediaFile } = await lookupWikidata(queryName);
    const domain = wikiDomain || knownDomain;

    // 1. Wikidata P154 official logo
    if (wikimediaFile) {
      const wUrl = await wikimediaFileToUrl(wikimediaFile);
      if (await downloadAndProcessWebp(wUrl, outPath)) {
        ok = true; source = "wikidata-p154";
      }
    }

    // 2. Company site icons & header logo (apple-touch-icon, link icon, logo-tagged header img)
    if (!ok && domain && (await isAllowedByRobots(domain))) {
      const pageRes = await safeFetch(domain, { accept: "text/html" });
      if (pageRes) {
        const html = await pageRes.text();
        for (const cUrl of extractHtmlLogoUrls(html, pageRes.url || domain)) {
          if (await downloadAndProcessWebp(cUrl, outPath)) {
            ok = true; source = "site-icon"; break;
          }
        }
      }
    }

    // 3. Company favicon.ico
    if (!ok && domain) {
      const favUrl = `${domain}/favicon.ico`;
      if (await downloadAndProcessWebp(favUrl, outPath)) {
        ok = true; source = "favicon";
      }
    }

    if (ok) {
      manifest[name] = filename;
      found.push(`${name} -> ${filename} (${source})`);
      console.log(`[OK] ${name} -> ${filename} (${source})`);
    } else {
      delete manifest[name];
      missing.push(name);
      console.log(`[MISS] ${name}`);
    }

    if (i < companies.length - 1) await sleep(RATE_MS);
  }

  const sorted = {};
  for (const k of Object.keys(manifest).sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }))) {
    sorted[k] = manifest[k];
  }
  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(sorted, null, 2)}\n`);

  console.log("\n=== Logo Fetch Summary ===");
  console.log(`Total companies: ${companies.length}`);
  console.log(`Logos found: ${found.length}`);
  console.log(`Missing (initials fallback): ${missing.length}`);
  if (missing.length > 0) console.log("Missing list:\n  - " + missing.join("\n  - "));
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("fetch-logos.mjs")) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
