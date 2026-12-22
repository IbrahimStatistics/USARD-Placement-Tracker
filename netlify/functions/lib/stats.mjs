import { queryAll, queryOne } from "./db.mjs";
import { studentKeySql } from "./identity.mjs";
import { normalizeFilter } from "./normalize.mjs";

const VERIFIED_ANNUAL = "comp_period = 'annual' AND comp_min_lpa IS NOT NULL AND comp_max_lpa IS NOT NULL AND needs_check = 0";

function round2(n) {
  return n === null || n === undefined || !Number.isFinite(n) ? null : Math.round((n + Number.EPSILON) * 100) / 100;
}

function scopeClause(query) {
  const conds = [];
  const args = [];
  const batch = normalizeFilter(query.batch);
  const branch = normalizeFilter(query.branch);
  if (batch) {
    conds.push("batch = ?");
    args.push(batch);
  }
  if (branch) {
    conds.push("branch = ?");
    args.push(branch);
  }
  return {
    where: conds.length ? `WHERE ${conds.join(" AND ")}` : "",
    andPrefix: conds.length ? `AND ${conds.join(" AND ")}` : "",
    args,
    batch,
    branch,
  };
}

export async function getMeta(db) {
  const [batches, branches, companies, offerTypes] = await Promise.all([
    queryAll(db, "SELECT DISTINCT batch FROM placements WHERE batch IS NOT NULL ORDER BY batch DESC"),
    queryAll(db, "SELECT DISTINCT branch FROM placements WHERE branch IS NOT NULL ORDER BY lower(trim(branch)) ASC, branch ASC"),
    queryAll(db, "SELECT MIN(company) AS company, COUNT(*) AS offers_count FROM placements WHERE company IS NOT NULL GROUP BY lower(trim(company)) ORDER BY lower(trim(company)) ASC, company ASC"),
    queryAll(db, "SELECT DISTINCT offer_type FROM placements WHERE offer_type IS NOT NULL ORDER BY lower(trim(offer_type)) ASC, offer_type ASC"),
  ]);
  const companyCounts = {};
  for (const r of companies) companyCounts[r.company] = Number(r.offers_count);
  return {
    batches: batches.map((r) => r.batch),
    branches: branches.map((r) => r.branch),
    companies: companies.map((r) => r.company),
    company_counts: companyCounts,
    offer_types: offerTypes.map((r) => r.offer_type),
  };
}

async function resolveRosterSize(db, batch, branch) {
  if (branch) return null;
  if (batch) {
    const row = await queryOne(
      db,
      "SELECT total_students FROM roster_totals WHERE batch = ? AND branch = '*'",
      [batch]
    );
    return row ? Number(row.total_students) : null;
  }
  const batchRows = await queryAll(db, "SELECT DISTINCT batch FROM placements WHERE batch IS NOT NULL");
  if (batchRows.length === 0) return null;
  const rosterRows = await queryAll(
    db,
    "SELECT batch, total_students FROM roster_totals WHERE branch = '*'"
  );
  const map = new Map(rosterRows.map((r) => [r.batch, Number(r.total_students)]));
  let sum = 0;
  for (const b of batchRows) {
    if (!map.has(b.batch)) return null;
    sum += map.get(b.batch);
  }
  return sum;
}

export async function getStats(db, query = {}) {
  const scope = scopeClause(query);
  const sk = studentKeySql();

  const [counts, multiRow, pkgAgg, midpoints, lastRow, byCompany, recent, rosterSize] = await Promise.all([
    queryOne(
      db,
      `SELECT
         COUNT(*) AS total_offers,
         COUNT(DISTINCT ${sk}) AS total_placed_students,
         COUNT(DISTINCT lower(trim(company))) AS total_companies
       FROM placements ${scope.where}`,
      scope.args
    ),
    queryOne(
      db,
      `SELECT COUNT(*) AS cnt FROM (
         SELECT ${sk} AS sk FROM placements ${scope.where}
         GROUP BY sk HAVING COUNT(*) > 1
       )`,
      scope.args
    ),
    queryOne(
      db,
      `SELECT
         COUNT(*) AS verified_count,
         AVG((comp_min_lpa + comp_max_lpa) / 2.0) AS avg_lpa,
         MAX(comp_max_lpa) AS max_lpa,
         MIN(comp_min_lpa) AS min_lpa
       FROM placements
       WHERE ${VERIFIED_ANNUAL} ${scope.andPrefix}`,
      scope.args
    ),
    queryAll(
      db,
      `SELECT (comp_min_lpa + comp_max_lpa) / 2.0 AS mid
       FROM placements
       WHERE ${VERIFIED_ANNUAL} ${scope.andPrefix}
       ORDER BY mid ASC
       LIMIT 20000`,
      scope.args
    ),
    queryOne(db, "SELECT MAX(updated_at) AS last_updated FROM placements"),
    queryAll(
      db,
      `SELECT
         MIN(company) AS company,
         COUNT(*) AS offers_count,
         COUNT(DISTINCT ${sk}) AS students_count,
         COUNT(DISTINCT CASE WHEN role IS NOT NULL AND trim(role) <> '' THEN lower(trim(role)) END) AS roles_count,
         MAX(post_date) AS latest_post_date
       FROM placements ${scope.where}
       GROUP BY lower(trim(company))
       ORDER BY offers_count DESC, students_count DESC, lower(trim(company)) ASC, company ASC`,
      scope.args
    ),
    queryAll(
      db,
      `SELECT
         id, ${sk} AS student_key, enrollment_no, name, branch, batch, company, role,
         compensation_raw, comp_min_lpa, comp_max_lpa, comp_period, confidence,
         compensation_source, offer_type, post_date, date_is_approximate, needs_check
       FROM placements ${scope.where}
       ORDER BY (post_date IS NULL) ASC, post_date DESC, id DESC
       LIMIT 10`,
      scope.args
    ),
    resolveRosterSize(db, scope.batch, scope.branch),
  ]);

  const totalOffers = Number(counts?.total_offers || 0);
  const totalStudents = Number(counts?.total_placed_students || 0);
  const shareAvailable = rosterSize !== null && rosterSize > 0;

  let medianPackage = null;
  if (midpoints.length > 0) {
    const mid = Math.floor(midpoints.length / 2);
    medianPackage = midpoints.length % 2 === 1
      ? Number(midpoints[mid].mid)
      : (Number(midpoints[mid - 1].mid) + Number(midpoints[mid].mid)) / 2;
  }

  return {
    total_offers: totalOffers,
    total_placed_students: totalStudents,
    total_companies: Number(counts?.total_companies || 0),
    students_with_multiple_offers: Number(multiRow?.cnt || 0),
    roster_size: rosterSize,
    placement_share_percentage: shareAvailable ? round2((totalStudents * 100) / rosterSize) : null,
    placement_share_available: shareAvailable,
    average_package: pkgAgg?.verified_count > 0 ? round2(Number(pkgAgg.avg_lpa)) : null,
    median_package: pkgAgg?.verified_count > 0 ? round2(medianPackage) : null,
    highest_package: pkgAgg?.verified_count > 0 ? round2(Number(pkgAgg.max_lpa)) : null,
    lowest_package: pkgAgg?.verified_count > 0 ? round2(Number(pkgAgg.min_lpa)) : null,
    verified_compensation_count: Number(pkgAgg?.verified_count || 0),
    compensation_unit: "LPA",
    last_updated: lastRow?.last_updated || null,
    by_company: byCompany.map((r) => ({
      company: r.company,
      offers_count: Number(r.offers_count),
      students_count: Number(r.students_count),
      roles_count: Number(r.roles_count),
      latest_post_date: r.latest_post_date || null,
    })),
    recent_placements: recent.map((r) => ({
      ...r,
      id: Number(r.id),
      date_is_approximate: Number(r.date_is_approximate),
      needs_check: Number(r.needs_check),
    })),
  };
}
