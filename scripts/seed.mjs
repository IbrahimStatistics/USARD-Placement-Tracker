import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { getDb, migrate, queryOne } from "../netlify/functions/lib/db.mjs";
import { REQUIRED_HEADERS, OPTIONAL_OFFER_TYPE_HEADER, importWorkbookBuffer } from "../netlify/functions/lib/import.mjs";
import { upsertRoster } from "../netlify/functions/lib/roster.mjs";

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

const SYNTHETIC_ROWS = [
  ["00119051721", "Sample Aarav Mehta", "AI-ML", "2023-27", "SampleCorp Alpha", "Software Engineer", "8 - 10 LPA", "High", "Synthetic fixture", "14-01-2026", "Full-time"],
  ["00119051721", "Sample Aarav Mehta", "AI-ML", "2023-27", "SampleData Beta", "ML Intern", "25K / month", "Medium-High", "Synthetic fixture", "11-2025", "Internship"],
  ["00119051721", "Sample Aarav Mehta", "AI-ML", "2023-27", "SampleCloud Gamma", "Backend Engineer", "12 LPA", "High", "Synthetic fixture", "02-02-2026", "PPO"],
  ["00219051722", "Sample Diya Sharma", "AI-DS", "2023-27", "SampleCorp Alpha", "Data Analyst", "6.5 LPA", "High", "Synthetic fixture", "18-01-2026", "Full-time"],
  ["00319051723", "Sample Kabir Nair", "IIoT", "2022-26", "SampleEdge Delta", "Embedded Engineer", "4.25 - 5.75 LPA", "Medium", "Synthetic fixture", "22-03-2025", "Full-time"],
  ["00319051723", "Sample Kabir Nair", "IIoT", "2022-26", "SampleRobo Epsilon", "IoT Analyst", "5 LPA", "Low-Medium", "Synthetic fixture", "10-04-2025", "Full-time"],
  [null, "Sample Nisha Rao", "A&R", "2022-26", "SampleRobo Epsilon", "Robotics Engineer", "7.5 LPA", "Medium-High", "Synthetic fixture", "15-05-2025", "Full-time"],
  ["00519051725", "Sample Rohan Verma", "AI-ML", "2021-25", "SampleFin Zeta", "Analyst", "4.5 LPA", "High", "Synthetic fixture", "12-12-2024", "Full-time"],
  ["00619051726", "Sample Sneha Iyer", "AI-DS", "2021-25", "SampleCorp Alpha", "Software Engineer", "3.0 – 3.6 lpa", "Low", "Synthetic fixture", "09-2024", "Full-time"],
  ["00719051727", "Sample Vikram Joshi", "IIoT", "2021-25", "SampleEdge Delta", "Systems Engineer", "Not stated", "None", "Synthetic fixture", "20-11-2024", "Full-time"],
  ["00819051728", "Sample Meera Kulkarni", "A&R", "2023-27", "SampleAuto Eta", "Graduate Trainee", "14 - 16 LPA", "High", "Synthetic fixture", "05-02-2026", "Full-time"],
  ["00919051729", "Sample Arjun Das", "AI-ML", "2022-26", "SampleFin Zeta", "Intern", "TBD", "Low", "Synthetic fixture", "11-2025", "Internship"],
];

async function buildSyntheticWorkbookBuffer() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Placed students");
  ws.addRow([...REQUIRED_HEADERS, OPTIONAL_OFFER_TYPE_HEADER]);
  for (const r of SYNTHETIC_ROWS) ws.addRow(r);
  const arr = await wb.xlsx.writeBuffer();
  return Buffer.from(arr);
}

async function seedSyntheticAnnouncements(db) {
  const count = await queryOne(db, "SELECT COUNT(*) AS c FROM announcements");
  if (Number(count?.c || 0) > 0) return;
  const rows = [
    ["Sample: 2023-27 cycle update", "Synthetic placeholder announcement posted while waiting for the real workbook.", "2026-11-01", 1, "2023-27"],
    ["Sample: Pre-placement talk notice", "Synthetic placeholder notice for SampleCorp Alpha campus briefing.", "2026-01-10", 0, "2023-27"],
    ["Sample: 2021-25 archive closed", "Synthetic placeholder closing note for the 2021-25 placement cycle.", "2025-06-15", 0, "2021-25"],
  ];
  await db.batch(
    rows.map((args) => ({
      sql: "INSERT INTO announcements (title, body, published_on, date_is_approximate, batch) VALUES (?, ?, ?, ?, ?)",
      args,
    })),
    "write"
  );
  console.log("Seeded 3 synthetic sample announcements.");
}

async function seedRosterCsv(db, rosterPath) {
  const abs = path.resolve(process.cwd(), rosterPath);
  if (!fs.existsSync(abs)) {
    console.log(`Roster file not found at ${rosterPath}; skipping roster totals.`);
    return;
  }
  const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(",").map((s) => s.trim());
    if (i === 0 && parts[0].toLowerCase() === "batch") continue;
    if (parts.length < 3) continue;
    rows.push({ batch: parts[0], branch: parts[1], total_students: Number(parts[2]) });
  }
  if (rows.length > 0) {
    await upsertRoster(db, { rows });
    console.log(`Upserted ${rows.length} roster_totals row(s) from ${rosterPath}.`);
  }
}

loadDotEnv();
const db = await getDb();
await migrate(db);

const fileArg = getArg("--file") || "data/placements-master.xlsx";
const rosterArg = getArg("--roster") || "data/roster-totals.csv";
const absFile = path.resolve(process.cwd(), fileArg);

if (fs.existsSync(absFile)) {
  const buf = fs.readFileSync(absFile);
  const report = await importWorkbookBuffer({
    db,
    buffer: buf,
    filename: path.basename(absFile),
    dryRun: false,
    duplicatesMode: "skip",
  });
  console.log(`Seeded from ${fileArg}: ${report.message}`);
  console.log(`total_rows=${report.total_rows} valid=${report.valid_rows} inserted=${report.inserted_rows} skipped=${report.skipped_duplicate_rows} approx_dates=${report.date_approximated_rows} warnings=${report.warnings.length}`);
} else {
  console.warn(`WARNING: Workbook not found at ${fileArg}. Seeding 12 clearly synthetic sample rows via import pipeline.`);
  const buf = await buildSyntheticWorkbookBuffer();
  const report = await importWorkbookBuffer({
    db,
    buffer: buf,
    filename: "synthetic-sample.xlsx",
    dryRun: false,
    duplicatesMode: "skip",
  });
  console.log(`Synthetic seed: ${report.message}`);
  await seedSyntheticAnnouncements(db);
}

await seedRosterCsv(db, rosterArg);
if (db.close) db.close();
