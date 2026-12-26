#!/usr/bin/env node
/**
 * One-time (and re-runnable) logo upload for the USARD Placement Tracker.
 *
 * Company logos are not kept in git. They live in the company_logos table in Turso and are
 * served by the api function at /logos/<file> with a one-year immutable CDN cache.
 *
 * Usage:
 *   node scripts/upload-logos.mjs                        # reads public/logos/*.webp
 *   ADMIN_PASSWORD=... node scripts/upload-logos.mjs      # or pass it in the environment
 *   node scripts/upload-logos.mjs --dir some-folder       # a different folder of logo files
 *   node scripts/upload-logos.mjs --from-site             # also seed files that exist on the
 *                                                         # live site but not in the folder
 *   node scripts/upload-logos.mjs --verify                # only check what is stored
 *   node scripts/upload-logos.mjs --dry-run               # show the plan, upload nothing
 *
 * Files are matched by name against scripts/logo-manifest-seed.json, so anything the seed
 * points at that is missing both locally and on the site is reported as still missing.
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const DEFAULT_BASE = "https://usard-placement-tracker.netlify.app";
// The mapping lives in Turso now (company_logo_map). This file is only the seed list.
const MANIFEST_PATH = path.resolve("scripts/logo-manifest-seed.json");
const LOGO_FILE_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}\.(?:webp|png|svg|jpg)$/;
const BATCH = 20;

function parseArgs(argv) {
  const args = { dir: "public/logos", base: DEFAULT_BASE, fromSite: false, verify: false, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--dir") args.dir = argv[++i];
    else if (a === "--base") args.base = argv[++i].replace(/\/+$/, "");
    else if (a === "--from-site") args.fromSite = true;
    else if (a === "--verify") args.verify = true;
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--help" || a === "-h") args.help = true;
  }
  return args;
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const onData = (char) => {
      const s = char.toString();
      if (s === "\n" || s === "\r" || s === "\u0004") return;
      process.stdout.clearLine?.(0);
      process.stdout.cursorTo?.(0);
      process.stdout.write(question);
    };
    process.stdin.on("data", onData);
    rl.question(question, (answer) => {
      process.stdin.off("data", onData);
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

async function login(base, password) {
  const res = await fetch(`${base}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Admin login failed (${res.status}) ${text.slice(0, 120)}`);
  }
  const body = await res.json();
  if (!body || !body.token) throw new Error("Admin login did not return a token");
  return body.token;
}

async function apiGet(base, token, route) {
  const res = await fetch(`${base}/api${route}`, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`GET ${route} failed (${res.status})`);
  return res.json();
}

async function apiPost(base, token, route, body) {
  const res = await fetch(`${base}/api${route}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`POST ${route} failed (${res.status}) ${text.slice(0, 160)}`);
  return JSON.parse(text);
}

function readManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) throw new Error(`Manifest not found at ${MANIFEST_PATH}`);
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
}

function localLogos(dir) {
  if (!fs.existsSync(dir)) return new Map();
  const out = new Map();
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (!LOGO_FILE_PATTERN.test(entry)) continue;
    if (!fs.statSync(full).isFile()) continue;
    out.set(entry, fs.readFileSync(full));
  }
  return out;
}

async function fetchFromSite(base, file) {
  const res = await fetch(`${base}/logos/${encodeURIComponent(file)}`);
  if (!res.ok) return null;
  const type = (res.headers.get("content-type") || "").toLowerCase();
  if (!type.startsWith("image/")) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.length ? buf : null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("*/")[0]);
    return;
  }

  const manifest = readManifest();
  const expected = [...new Set(Object.values(manifest))].filter((f) => LOGO_FILE_PATTERN.test(f)).sort();
  const local = localLogos(args.dir);
  // logos-upload/ is where fetch-logos.mjs puts freshly fetched files; pick those up too so
  // a manifest entry that only exists there is not reported missing.
  let extra = 0;
  if (args.dir !== "logos-upload") {
    for (const [name, bytes] of localLogos("logos-upload")) {
      if (!local.has(name)) {
        local.set(name, bytes);
        extra += 1;
      }
    }
  }
  console.log(`manifest: ${Object.keys(manifest).length} companies -> ${expected.length} logo files`);
  console.log(`local files: ${local.size} (${args.dir}${extra ? ` + logos-upload (${extra})` : ""})`);

  if (args.verify) {
    const password = process.env.ADMIN_PASSWORD || (await askHidden("Admin password: "));
    const token = await login(args.base, password);
    const stored = await apiGet(args.base, token, "/admin/logos");
    const have = new Set(stored.files.map((f) => f.name));
    const missing = expected.filter((f) => !have.has(f));
    console.log(`stored in Blobs: ${have.size}`);
    if (missing.length) console.log(`missing from Blobs: ${missing.join(", ")}`);
    else console.log("every logo in the manifest is stored.");
    process.exitCode = missing.length ? 1 : 0;
    return;
  }

  const plan = [];
  const notFound = [];
  for (const file of expected) {
    if (local.has(file)) {
      plan.push({ file, bytes: local.get(file), source: args.dir });
      continue;
    }
    if (args.fromSite) {
      const bytes = await fetchFromSite(args.base, file);
      if (bytes) {
        plan.push({ file, bytes, source: "live site" });
        continue;
      }
    }
    notFound.push(file);
  }

  console.log(`to upload: ${plan.length} files`);
  if (notFound.length) console.log(`no local copy and none on the site: ${notFound.join(", ")}`);
  if (args.dryRun) {
    for (const p of plan) console.log(`  ${p.file}  ${(p.bytes.length / 1024).toFixed(1)}KB  (${p.source})`);
    return;
  }
  if (plan.length === 0) {
    console.log("nothing to upload.");
    return;
  }

  const password = process.env.ADMIN_PASSWORD || (await askHidden("Admin password: "));
  const token = await login(args.base, password);
  console.log("logged in.");

  let stored = 0;
  const rejected = [];
  for (let i = 0; i < plan.length; i += BATCH) {
    const chunk = plan.slice(i, i + BATCH);
    const body = {
      files: chunk.map((p) => ({ name: p.file, data: p.bytes.toString("base64") })),
    };
    const result = await apiPost(args.base, token, "/admin/logos", body);
    stored += result.stored_count;
    if (result.rejected && result.rejected.length) rejected.push(...result.rejected);
    process.stdout.write(`\r uploaded ${Math.min(i + BATCH, plan.length)}/${plan.length}`);
  }
  process.stdout.write("\n");

  const listing = await apiGet(args.base, token, "/admin/logos");
  const have = new Set(listing.files.map((f) => f.name));
  const missing = expected.filter((f) => !have.has(f));

  console.log(`stored ${stored} logos; Blobs now holds ${have.size}`);
  if (rejected.length) console.log(`rejected: ${rejected.map((r) => `${r.name} (${r.reason})`).join(", ")}`);
  if (missing.length) {
    console.log(`still missing: ${missing.join(", ")}`);
    process.exitCode = 1;
  } else {
    console.log("every logo in the manifest is stored. Tiles will show them after their first request.");
  }

  // Verify the public route actually serves one file, and say who answered: a copy left in
  // public/logos wins over the redirect, so a static answer proves nothing about the table.
  const sample = expected.find((f) => have.has(f));
  if (sample) {
    const res = await fetch(`${args.base}/logos/${encodeURIComponent(sample)}`);
    const type = res.headers.get("content-type");
    const cache = res.headers.get("netlify-cdn-cache-control") || res.headers.get("cache-control");
    const servedBy = res.headers.get("x-content-type-options") === "nosniff" ? "api function" : "static file";
    console.log(`GET /logos/${sample} -> ${res.status} ${type} (cache: ${cache}; served by: ${servedBy})`);
    if (!res.ok) process.exitCode = 1;
    if (servedBy !== "api function") {
      console.log("note: public/logos still holds that file, so the static copy answered. Remove the binaries with `git rm public/logos/*.webp` and redeploy to serve logos from Turso.");
    }
  }

  // A name that is in neither the manifest nor public/logos must answer 404 "Logo not found".
  // That is the one check that proves /logos/* is wired to the api function at all.
  const probe = await fetch(`${args.base}/logos/zz-route-probe.webp`);
  const probeBody = (await probe.text()).trim().slice(0, 40);
  console.log(`GET /logos/zz-route-probe.webp -> ${probe.status} ${probeBody}`);
  if (probe.status !== 404) {
    console.log("warning: /logos/* did not answer 404 from the api function; check the netlify.toml redirect.");
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`\n${err.message || err}`);
  process.exit(1);
});
