import fs from "node:fs";
import path from "node:path";
import { getDb, queryAll, queryOne } from "../netlify/functions/lib/db.mjs";
import { studentKeySql } from "../netlify/functions/lib/identity.mjs";
import { getStats } from "../netlify/functions/lib/stats.mjs";
import { listBatches } from "../netlify/functions/lib/batches.mjs";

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

loadDotEnv();
const db = getDb();
const sk = studentKeySql();

const [stats, batchesRes, maxOffers, branchRows, enrStats, nullCounts, dateCounts, offerTypes, confRows, rosterCount] =
  await Promise.all([
    getStats(db, {}),
    listBatches(db, {}),
    queryOne(db, `SELECT MAX(cnt) AS m FROM (SELECT COUNT(*) AS cnt FROM placements GROUP BY ${sk})`),
    queryAll(db, "SELECT branch, COUNT(*) AS rows FROM placements GROUP BY branch"),
    queryOne(
      db,
      `SELECT
         SUM(CASE WHEN enrollment_no IS NULL OR trim(enrollment_no) = '' THEN 1 ELSE 0 END) AS no_enr,
         SUM(CASE WHEN length(enrollment_no) = 11 AND enrollment_no GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]' THEN 1 ELSE 0 END) AS enr_11
       FROM placements`
    ),
    queryOne(
      db,
      `SELECT
         SUM(CASE WHEN compensation_raw IS NULL OR trim(compensation_raw) = '' THEN 1 ELSE 0 END) AS no_comp,
         SUM(CASE WHEN compensation_source IS NULL OR trim(compensation_source) = '' THEN 1 ELSE 0 END) AS no_src,
         SUM(CASE WHEN role IS NULL OR trim(role) = '' THEN 1 ELSE 0 END) AS no_role
       FROM placements`
    ),
    queryOne(
      db,
      `SELECT
         SUM(CASE WHEN post_date IS NOT NULL AND date_is_approximate = 0 THEN 1 ELSE 0 END) AS full_dates,
         SUM(CASE WHEN date_is_approximate = 1 THEN 1 ELSE 0 END) AS month_only
       FROM placements`
    ),
    queryAll(db, "SELECT offer_type, COUNT(*) AS rows FROM placements GROUP BY offer_type"),
    queryAll(db, "SELECT confidence, COUNT(*) AS rows FROM placements GROUP BY confidence"),
    queryOne(db, "SELECT COUNT(*) AS cnt FROM roster_totals"),
  ]);

const batchMap = new Map(batchesRes.items.map((b) => [b.batch ?? "__NULL__", b]));
const branchMap = new Map(branchRows.map((b) => [b.branch ?? "__NULL__", Number(b.rows)]));
const otMap = new Map(offerTypes.map((o) => [o.offer_type ?? "__NULL__", Number(o.rows)]));
const confMap = new Map(confRows.map((c) => [c.confidence ?? "__NULL__", Number(c.rows)]));

const fmtBatch = (k) => {
  const b = batchMap.get(k);
  return b ? `${b.offers} rows, ${b.students} students` : "0 rows, 0 students";
};

const checks = [
  ["Placement rows", "298", String(stats.total_offers)],
  ["Distinct students (composite key)", "265", String(stats.total_placed_students)],
  ["Students with more than one offer", "32", String(stats.students_with_multiple_offers)],
  ["Highest offers held by one student", "3", String(Number(maxOffers?.m || 0))],
  ["Distinct companies", "55", String(stats.total_companies)],
  ["Batch 2021-25", "116 rows, 105 students", fmtBatch("2021-25")],
  ["Batch 2022-26", "74 rows, 70 students", fmtBatch("2022-26")],
  ["Batch 2023-27", "107 rows, 90 students", fmtBatch("2023-27")],
  ["Rows with no batch", "1 row, 1 student", fmtBatch("__NULL__").replace("1 rows", "1 row").replace("1 students", "1 student")],
  ["Branch AI-ML", "86", String(branchMap.get("AI-ML") || 0)],
  ["Branch IIoT", "82", String(branchMap.get("IIoT") || 0)],
  ["Branch AI-DS", "66", String(branchMap.get("AI-DS") || 0)],
  ["Branch A&R", "59", String(branchMap.get("A&R") || 0)],
  ["Rows with no branch", "5", String(branchMap.get("__NULL__") || 0)],
  ["Rows with no enrollment number", "31", String(Number(enrStats?.no_enr || 0))],
  ["Enrollment numbers at 11 digits", "267", String(Number(enrStats?.enr_11 || 0))],
  ["Rows with no compensation", "56", String(Number(nullCounts?.no_comp || 0))],
  ["Rows with no compensation source", "35", String(Number(nullCounts?.no_src || 0))],
  ["Rows with no role", "78", String(Number(nullCounts?.no_role || 0))],
  ["Post dates with a full date", "256", String(Number(dateCounts?.full_dates || 0))],
  ["Post dates that are month only", "42", String(Number(dateCounts?.month_only || 0))],
  ["Offer type Full-time", "289", String(otMap.get("Full-time") || 0)],
  ["Offer type Internship", "9", String(otMap.get("Internship") || 0)],
  ["Confidence High", "95", String(confMap.get("High") || 0)],
  ["Confidence Medium-High", "57", String(confMap.get("Medium-High") || 0)],
  ["Confidence Medium", "17", String(confMap.get("Medium") || 0)],
  ["Confidence Low-Medium", "25", String(confMap.get("Low-Medium") || 0)],
  ["Confidence Low", "48", String(confMap.get("Low") || 0)],
  ["Confidence absent", "56", String(confMap.get("__NULL__") || 0)],
];

let failed = 0;
console.log("| Measure | Expected | Actual | Status |");
console.log("| --- | --- | --- | --- |");
for (const [label, expected, actual] of checks) {
  const ok = expected === actual;
  if (!ok) failed += 1;
  console.log(`| ${label} | ${expected} | ${actual} | ${ok ? "MATCH" : "DIFF"} |`);
}

const sumBatchStudents = batchesRes.items.reduce((acc, b) => acc + b.students, 0);
console.log(`\nSum of per-batch distinct students: ${sumBatchStudents}; Overall distinct students (composite key): ${stats.total_placed_students}`);
console.log(`roster_totals rows configured: ${Number(rosterCount?.cnt || 0)}; placement_share_available (unfiltered): ${stats.placement_share_available}`);

if (db.close) db.close();
if (failed > 0) {
  console.error(`\n${failed} measure(s) disagreed with section 19.`);
  process.exit(1);
}
console.log("\nAll section 19 measures matched exactly.");
