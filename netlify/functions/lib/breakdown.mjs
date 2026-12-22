import { queryAll, queryOne } from "./db.mjs";
import { studentKeySql } from "./identity.mjs";
import { normalizeFilter } from "./normalize.mjs";

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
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

  const [rows, totals] = await Promise.all([
    queryAll(
      db,
      `SELECT
         p.batch,
         p.branch,
         COUNT(*) AS offers,
         COUNT(DISTINCT ${sk}) AS students,
         r.total_students AS roster_size
       FROM placements p
       LEFT JOIN roster_totals r
         ON r.batch = p.batch AND r.branch = p.branch
       ${where}
       GROUP BY p.batch, p.branch, r.total_students
       ORDER BY (p.batch IS NULL) ASC, p.batch DESC, (p.branch IS NULL) ASC, lower(trim(p.branch)) ASC`,
      args
    ),
    queryOne(
      db,
      `SELECT COUNT(*) AS offers, COUNT(DISTINCT ${sk}) AS students FROM placements p ${where}`,
      args
    ),
  ]);

  return {
    items: rows.map((r) => {
      const students = Number(r.students);
      const rosterSize = r.batch !== null && r.branch !== null && r.roster_size !== null
        ? Number(r.roster_size)
        : null;
      const shareAvail = rosterSize !== null && rosterSize > 0;
      return {
        batch: r.batch ?? null,
        branch: r.branch ?? null,
        offers: Number(r.offers),
        students,
        roster_size: rosterSize,
        placement_share_percentage: shareAvail ? round2((students * 100) / rosterSize) : null,
        placement_share_available: shareAvail,
      };
    }),
    totals: {
      offers: Number(totals?.offers || 0),
      students: Number(totals?.students || 0),
    },
  };
}
