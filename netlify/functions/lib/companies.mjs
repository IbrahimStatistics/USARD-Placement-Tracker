import { queryAll, queryOne } from "./db.mjs";
import { clampPagination } from "./http.mjs";
import { studentKeySql } from "./identity.mjs";
import { escapeLike, normalizeFilter } from "./normalize.mjs";

const SORT_MAP = {
  company: "lower(trim(company))",
  offers_count: "offers_count",
  students_count: "students_count",
  latest_post_date: "latest_post_date",
};

export async function listCompanies(db, query = {}) {
  const { limit, offset } = clampPagination(query);
  const conds = [];
  const args = [];
  const q = normalizeFilter(query.q);
  const batch = normalizeFilter(query.batch);

  if (batch) { conds.push("batch = ?"); args.push(batch); }
  if (q) {
    conds.push("lower(trim(company)) LIKE ? ESCAPE '\\'");
    args.push(`%${escapeLike(q.toLowerCase())}%`);
  }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";

  const sortKey = normalizeFilter(query.sort) || "offers_count";
  const dirRaw = (normalizeFilter(query.dir) || (sortKey === "company" ? "asc" : "desc")).toLowerCase();
  const dir = dirRaw === "asc" ? "ASC" : "DESC";
  const sortExpr = SORT_MAP[sortKey] || SORT_MAP.offers_count;
  const nullGuard = sortKey === "latest_post_date" ? "(latest_post_date IS NULL) ASC, " : "";
  const orderBy = `${nullGuard}${sortExpr} ${dir}, lower(trim(company)) ASC`;
  const sk = studentKeySql();

  const [countRow, rows, roleRows] = await Promise.all([
    queryOne(db, `SELECT COUNT(DISTINCT lower(trim(company))) AS total FROM placements ${where}`, args),
    queryAll(
      db,
      `SELECT
         lower(trim(company)) AS co_key,
         MIN(company) AS company,
         COUNT(*) AS offers_count,
         COUNT(DISTINCT ${sk}) AS students_count,
         COUNT(DISTINCT CASE WHEN role IS NOT NULL AND trim(role) <> '' THEN lower(trim(role)) END) AS roles_count,
         MIN(post_date) AS first_post_date,
         MAX(post_date) AS latest_post_date,
         GROUP_CONCAT(DISTINCT batch) AS batches_csv
       FROM placements ${where}
       GROUP BY lower(trim(company))
       ORDER BY ${orderBy}
       LIMIT ? OFFSET ?`,
      [...args, limit, offset]
    ),
    queryAll(
      db,
      `SELECT lower(trim(company)) AS co_key, MIN(role) AS role
       FROM placements
       ${where ? `${where} AND` : "WHERE"} role IS NOT NULL AND trim(role) <> ''
       GROUP BY lower(trim(company)), lower(trim(role))
       ORDER BY lower(trim(role)) ASC`,
      args
    ),
  ]);

  const rolesByCo = new Map();
  for (const rr of roleRows) {
    if (!rolesByCo.has(rr.co_key)) rolesByCo.set(rr.co_key, []);
    rolesByCo.get(rr.co_key).push(rr.role);
  }

  return {
    items: rows.map((r) => ({
      company: r.company,
      offers_count: Number(r.offers_count),
      students_count: Number(r.students_count),
      roles_count: Number(r.roles_count),
      roles: rolesByCo.get(r.co_key) || [],
      first_post_date: r.first_post_date || null,
      latest_post_date: r.latest_post_date || null,
      batches: r.batches_csv
        ? r.batches_csv.split(",").filter(Boolean).sort((a, b) => b.localeCompare(a))
        : [],
    })),
    total: Number(countRow?.total || 0),
    limit,
    offset,
  };
}
