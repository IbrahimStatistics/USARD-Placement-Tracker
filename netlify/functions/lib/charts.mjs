import { queryAll } from "./db.mjs";
import { studentKeySql } from "./identity.mjs";
import { normalizeFilter } from "./normalize.mjs";

const VERIFIED_ANNUAL = "comp_period = 'annual' AND comp_min_lpa IS NOT NULL AND comp_max_lpa IS NOT NULL AND needs_check = 0";
const PAY_BANDS = ["< 4", "4 to 6", "6 to 8", "8 to 12", "12 to 20", "20 +", "not stated"];

function scopeClause(query) {
  const conds = [];
  const args = [];
  const batch = normalizeFilter(query.batch);
  const branch = normalizeFilter(query.branch);
  if (batch) { conds.push("batch = ?"); args.push(batch); }
  if (branch) { conds.push("branch = ?"); args.push(branch); }
  return {
    where: conds.length ? `WHERE ${conds.join(" AND ")}` : "",
    andPrefix: conds.length ? `AND ${conds.join(" AND ")}` : "",
    args,
  };
}

export async function getCharts(db, query = {}) {
  const scope = scopeClause(query);
  const sk = studentKeySql();

  const [overTime, topRoles, nullRole, payRows, repeatRecruiters, branchMix] = await Promise.all([
    queryAll(
      db,
      `SELECT
         substr(post_date, 1, 7) AS period,
         COUNT(*) AS offers,
         COUNT(DISTINCT ${sk}) AS students
       FROM placements
       WHERE post_date IS NOT NULL ${scope.andPrefix}
       GROUP BY substr(post_date, 1, 7)
       ORDER BY period ASC`,
      scope.args
    ),
    queryAll(
      db,
      `SELECT MIN(role) AS role, COUNT(*) AS offers
       FROM placements
       WHERE role IS NOT NULL AND trim(role) <> '' ${scope.andPrefix}
       GROUP BY lower(trim(role))
       ORDER BY offers DESC, lower(trim(role)) ASC
       LIMIT 10`,
      scope.args
    ),
    queryAll(
      db,
      `SELECT COUNT(*) AS offers
       FROM placements
       WHERE (role IS NULL OR trim(role) = '') ${scope.andPrefix}`,
      scope.args
    ),
    queryAll(
      db,
      `SELECT
         CASE
           WHEN NOT (${VERIFIED_ANNUAL}) THEN 'not stated'
           WHEN comp_max_lpa < 4 THEN '< 4'
           WHEN comp_max_lpa < 6 THEN '4 to 6'
           WHEN comp_max_lpa < 8 THEN '6 to 8'
           WHEN comp_max_lpa < 12 THEN '8 to 12'
           WHEN comp_max_lpa < 20 THEN '12 to 20'
           ELSE '20 +'
         END AS bucket,
         COUNT(*) AS offers
       FROM placements
       ${scope.where}
       GROUP BY bucket`,
      scope.args
    ),
    queryAll(
      db,
      `SELECT
         MIN(company) AS company,
         COUNT(*) AS offers,
         COUNT(DISTINCT batch) AS batches
       FROM placements
       ${scope.where}
       GROUP BY lower(trim(company))
       HAVING COUNT(*) >= 2
       ORDER BY offers DESC, batches DESC, lower(trim(company)) ASC
       LIMIT 10`,
      scope.args
    ),
    queryAll(
      db,
      `SELECT
         branch,
         COUNT(*) AS offers,
         COUNT(DISTINCT ${sk}) AS students
       FROM placements
       ${scope.where}
       GROUP BY branch
       ORDER BY offers DESC, (branch IS NULL) ASC, lower(trim(branch)) ASC`,
      scope.args
    ),
  ]);

  const payMap = new Map(payRows.map((r) => [r.bucket, Number(r.offers)]));
  const roles = topRoles.map((r) => ({ role: r.role, offers: Number(r.offers) }));
  const nullRoleCount = Number(nullRole[0]?.offers || 0);
  if (nullRoleCount > 0) roles.push({ role: null, offers: nullRoleCount });

  return {
    over_time: overTime.map((r) => ({
      period: r.period,
      offers: Number(r.offers),
      students: Number(r.students),
    })),
    roles,
    pay: PAY_BANDS.map((bucket) => ({ bucket, offers: payMap.get(bucket) || 0 })),
    repeat_recruiters: repeatRecruiters.map((r) => ({
      company: r.company,
      offers: Number(r.offers),
      batches: Number(r.batches),
    })),
    branch_mix: branchMix.map((r) => ({
      branch: r.branch ?? null,
      offers: Number(r.offers),
      students: Number(r.students),
    })),
  };
}
