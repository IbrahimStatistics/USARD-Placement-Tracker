import fs from "node:fs";
import path from "node:path";

const manifestPath = "public/logos/manifest.json";
const dir = "logos-upload";

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

// AVL's old file name is already cached at the edge for a year, so the fixed mark goes
// under a new name instead of overwriting the URL nobody can bust.
const oldAvl = path.join(dir, "avl-india.webp");
const newAvl = path.join(dir, "avl-list.webp");
if (fs.existsSync(oldAvl) && !fs.existsSync(newAvl)) fs.renameSync(oldAvl, newAvl);

const additions = {
  "Biomimicry Technologies": "biomimicry-technologies.webp",
  "Infogain": "infogain.webp",
  "McKinley & Rice": "mckinley-and-rice.webp",
  "AVL India": "avl-list.webp",
};

let changed = 0;
for (const [company, file] of Object.entries(additions)) {
  if (manifest[company] !== file) {
    manifest[company] = file;
    changed += 1;
  }
}

const sorted = {};
for (const key of Object.keys(manifest).sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }))) {
  sorted[key] = manifest[key];
}
fs.writeFileSync(manifestPath, JSON.stringify(sorted, null, 2) + "\n");

const missing = Object.values(additions).filter((f) => !fs.existsSync(path.join(dir, f)));
console.log(`manifest entries: ${Object.keys(sorted).length} (updated ${changed})`);
if (missing.length) {
  console.log("MISSING in logos-upload: " + missing.join(", "));
  console.log("Extract logos-upload-4.zip in the repo root first.");
  process.exit(1);
}
console.log("all four files are in logos-upload and mapped in the manifest");
console.log("next: node scripts/upload-logos.mjs --dir logos-upload");
