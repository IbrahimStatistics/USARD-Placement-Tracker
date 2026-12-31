import { queryAll, queryOne } from "./db.mjs";
import { studentKeySql } from "./identity.mjs";
import { normalizeFilter } from "./normalize.mjs";

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

async function loadStudentRosterCounts(db) {
  try {
    const rows = await queryAll(
      db,
      `SELECT batch, branch, COUNT(*) AS cnt
       FROM students_roster
       WHERE batch IS NOT NULL AND branch IS NOT NULL
       GROUP BY batch, branch`
    );
    const map = new Map();
    for (const r of rows) {
      map.set(`${r.batch}|${r.branch}`, Number(r.cnt));
    }
    return map;
  } catch {
    // Table may not exist on an unmigrated database; never fail the breakdown endpoint.
    return new Map();
  }
}

export async function getBreakdown(db, query = {}) {
  const conds = [];
  const args = [];
  const batch = normalizeFilter(query.batch);
  const branch = normalizeFilter(query.branch);
  if (batch) { conds.push("p.batch = ?"); args.push(batch); }
  if (branch) { conds.push("p.branch = ?"); args.push(branch); }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const sk = studentKeySql("p.enrollment_no", "p.name");

  const [rows, totals, batchRows, branchRows, allRosterRows, studentRosterMap] = await Promise.all([
    queryAll(
      db,
      `SELECT
         p.batch,
         p.branch,
         COUNT(*) AS offers,
         COUNT(DISTINCT ${sk}) AS students
       FROM placements p
       ${where}
       GROUP BY p.batch, p.branch
       ORDER BY (p.batch IS NULL) ASC, p.batch DESC, (p.branch IS NULL) ASC, lower(trim(p.branch)) ASC`,
      args
    ),
    queryOne(
      db,
      `SELECT COUNT(*) AS offers, COUNT(DISTINCT ${sk}) AS students FROM placements p ${where}`,
      args
    ),
    queryAll(
      db,
      `SELECT
         p.batch,
         COUNT(*) AS offers,
         COUNT(DISTINCT ${sk}) AS students
       FROM placements p
       ${where}
       GROUP BY p.batch
       ORDER BY (p.batch IS NULL) ASC, p.batch DESC`,
      args
    ),
    queryAll(
      db,
      `SELECT
         p.branch,
         COUNT(*) AS offers,
         COUNT(DISTINCT ${sk}) AS students
       FROM placements p
       ${where}
       GROUP BY p.branch
       ORDER BY (p.branch IS NULL) ASC, lower(trim(p.branch)) ASC`,
      args
    ),
    queryAll(db, `SELECT batch, branch, total_students FROM roster_totals`),
    loadStudentRosterCounts(db),
  ]);

  const batchRosterTotals = new Map();
  const branchRosterTotals = new Map();
  for (const rr of allRosterRows) {
    const cnt = Number(rr.total_students);
    if (!Number.isFinite(cnt) || cnt <= 0) continue;
    if (rr.branch === "*") batchRosterTotals.set(rr.batch, cnt);
    else branchRosterTotals.set(`${rr.batch}|${rr.branch}`, cnt);
  }

  function cellRosterSize(b, br) {
    if (b === null || br === null) return null;
    if (branchRosterTotals.has(`${b}|${br}`)) return branchRosterTotals.get(`${b}|${br}`);
    if (studentRosterMap.has(`${b}|${br}`)) return studentRosterMap.get(`${b}|${br}`);
    return null;
  }

  const items = rows.map((r) => {
    const b = r.batch ?? null;
    const br = r.branch ?? null;
    const students = Number(r.students);
    const rosterSize = cellRosterSize(b, br);
    const shareAvail = rosterSize !== null && rosterSize > 0;
    return {
      batch: b,
      branch: br,
      offers: Number(r.offers),
      students,
      roster_size: rosterSize,
      placement_share_percentage: shareAvail ? round2((students * 100) / rosterSize) : null,
      placement_share_available: shareAvail,
    };
  });

  const batchTotals = batchRows.map((r) => {
    const b = r.batch ?? null;
    const students = Number(r.students);
    const rosterSize = !branch && b !== null && batchRosterTotals.has(b) ? batchRosterTotals.get(b) : null;
    const shareAvail = rosterSize !== null && rosterSize > 0;
    return {
      batch: b,
      offers: Number(r.offers),
      students,
      roster_size: rosterSize,
      placement_share_percentage: shareAvail ? round2((students * 100) / rosterSize) : null,
      placement_share_available: shareAvail,
    };
  });

  const distinctBatches = batchRows.map((r) => r.batch ?? null).filter((b) => b !== null);
  const branchTotals = branchRows.map((r) => {
    const br = r.branch ?? null;
    const students = Number(r.students);
    let rosterSize = null;
    if (br !== null && distinctBatches.length > 0) {
      let sum = 0;
      let complete = true;
      for (const b of distinctBatches) {
        const size = cellRosterSize(b, br);
        if (size === null || size <= 0) { complete = false; break; }
        sum += size;
      }
      if (complete && sum > 0) rosterSize = sum;
    }
    const shareAvail = rosterSize !== null && rosterSize > 0;
    return {
      branch: br,
      offers: Number(r.offers),
      students,
      roster_size: rosterSize,
      placement_share_percentage: shareAvail ? round2((students * 100) / rosterSize) : null,
      placement_share_available: shareAvail,
    };
  });

  return {
    items,
    batch_totals: batchTotals,
    branch_totals: branchTotals,
    totals: {
      offers: Number(totals?.offers || 0),
      students: Number(totals?.students || 0),
    },
  };
}
