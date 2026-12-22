import { queryAll } from "./db.mjs";
import { studentKeySql } from "./identity.mjs";
import { normalizeFilter } from "./normalize.mjs";

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export async function listBatches(db, query = {}) {
  const branch = normalizeFilter(query.branch);
  const where = branch ? "WHERE p.branch = ?" : "";
  const args = branch ? [branch] : [];
  const sk = studentKeySql("p.enrollment_no", "p.name");

  const rows = await queryAll(
    db,
    `SELECT
       p.batch,
       COUNT(*) AS offers,
       COUNT(DISTINCT ${sk}) AS students,
       r.total_students AS roster_size
     FROM placements p
     LEFT JOIN roster_totals r
       ON r.batch = p.batch AND r.branch = '*'
     ${where}
     GROUP BY p.batch, r.total_students
     ORDER BY (p.batch IS NULL) ASC, p.batch DESC`,
    args
  );

  return {
    items: rows.map((r) => {
      const students = Number(r.students);
      const isNullBatch = r.batch === null;
      const rosterSize = !branch && !isNullBatch && r.roster_size !== null ? Number(r.roster_size) : null;
      const shareAvail = rosterSize !== null && rosterSize > 0;
      return {
        batch: r.batch ?? null,
        offers: Number(r.offers),
        students,
        roster_size: rosterSize,
        placement_share_percentage: shareAvail ? round2((students * 100) / rosterSize) : null,
        placement_share_available: shareAvail,
      };
    }),
  };
}
