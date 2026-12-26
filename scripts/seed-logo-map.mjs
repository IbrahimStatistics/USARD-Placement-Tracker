#!/usr/bin/env node
/**
 * One-time seed of the company -> logo file mapping into Turso (company_logo_map).
 *
 * The mapping used to be public/logos/manifest.json. That file is now
 * scripts/logo-manifest-seed.json, kept only so this seed has something to copy; the site
 * reads the table. Re-running is safe: existing mappings are left alone, so anything edited
 * in /admin stays edited.
 *
 * Usage:
 *   node scripts/seed-logo-map.mjs             # seed from scripts/logo-manifest-seed.json
 *   node scripts/seed-logo-map.mjs --dry-run   # show what would be inserted
 *   node scripts/seed-logo-map.mjs --file other.json
 */
import fs from "node:fs";
import path from "node:path";
import { getDb } from "../netlify/functions/lib/db.mjs";
import { seedLogoMap } from "../netlify/functions/lib/logoMap.mjs";

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : null;
}

loadDotEnv();
const fileArg = getArg("--file") || "scripts/logo-manifest-seed.json";
const dryRun = process.argv.includes("--dry-run");
const abs = path.resolve(process.cwd(), fileArg);
if (!fs.existsSync(abs)) {
  console.error(`Manifest not found at ${fileArg}`);
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(abs, "utf8"));
const db = await getDb();

try {
  await db.execute("SELECT 1 FROM company_logo_map LIMIT 1");
} catch {
  console.error("The company_logo_map table does not exist yet. Run `npm run migrate` first.");
  if (db.close) db.close();
  process.exit(1);
}

if (dryRun) {
  const existing = await db.execute("SELECT company, file FROM company_logo_map");
  const have = new Set(existing.rows.map((r) => r.company));
  const entries = Object.entries(manifest);
  const missing = entries.filter(([company]) => !have.has(company));
  console.log(`dry run: ${entries.length} entries in ${fileArg}, ${have.size} already mapped, ${missing.length} would be inserted.`);
  for (const [company, file] of missing) console.log(`  + ${company} -> ${file}`);
  if (db.close) db.close();
  process.exit(0);
}

const report = await seedLogoMap(db, manifest);
console.log(`manifest entries: ${report.manifest_entries}`);
console.log(`valid entries:    ${report.valid_entries}`);
console.log(`inserted:         ${report.inserted}`);
console.log(`already present:  ${report.already_present}`);
console.log(`total mappings:   ${report.total_mappings}`);
if (report.skipped.length > 0) {
  console.log(`skipped:          ${report.skipped.length}`);
  for (const s of report.skipped) console.log(`  - ${s.company} (${s.reason})`);
}
if (db.close) db.close();
