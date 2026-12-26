import { queryAll, queryOne } from "./db.mjs";
import { HttpError, ValidationError, clampPagination } from "./http.mjs";
import { normalizedNameSql, parseStudentKey, studentKeySql } from "./identity.mjs";
import { escapeLike, normalizeFilter } from "./normalize.mjs";
import { rankStudentRows } from "./search.mjs";

const SORT_EXPRS = {
  name: "lower(trim(name))",
  enrollment_no: "enrollment_no",
  branch: "lower(trim(branch))",
  batch: "batch",
  company: "lower(trim(company))",
  role: "lower(coalesce(trim(role),''))",
  package: "comp_max_lpa",
  post_date: "post_date",
  offer_count: "total_offers",
};

const NULLABLE_SORTS = new Set(["enrollment_no", "branch", "batch", "role", "package", "post_date"]);

// The search box allows up to 120 characters; both the SQL path and the fuzzy path
// enforce it so the API contract does not depend on which one runs.
export function validateSearchQuery(q) {
  if (q && q.length > 120) {
    throw new ValidationError([{ field: "q", message: "Search query must be 120 characters or fewer" }]);
  }
}

function buildFilterWhere(query) {
  const conds = [];
  const args = [];

  const batch = normalizeFilter(query.batch);
  const branch = normalizeFilter(query.branch);
  const company = normalizeFilter(query.company);
  const offerType = normalizeFilter(query.offer_type);
  const q = normalizeFilter(query.q);

  validateSearchQuery(q);
  if (batch) { conds.push("p.batch = ?"); args.push(batch); }
  if (branch) { conds.push("p.branch = ?"); args.push(branch); }
  if (company) { conds.push("lower(trim(p.company)) = lower(trim(?))"); args.push(company); }
  if (offerType) { conds.push("p.offer_type = ?"); args.push(offerType); }
  if (q) {
    const like = `%${escapeLike(q.toLowerCase())}%`;
    conds.push(
      `(lower(trim(p.name)) LIKE ? ESCAPE '\\' OR lower(coalesce(p.enrollment_no,'')) LIKE ? ESCAPE '\\' OR lower(trim(p.company)) LIKE ? ESCAPE '\\' OR lower(coalesce(trim(p.role),'')) LIKE ? ESCAPE '\\')`
    );
    args.push(like, like, like, like);
  }
  const multiOnly = String(query.multi_only || "").toLowerCase();
  if (multiOnly === "true" || multiOnly === "1") {
    conds.push("st.total_offers > 1");
  }
  return { where: conds.length ? `WHERE ${conds.join(" AND ")}` : "", args };
}

function buildOrderBy(query) {
  const sortKey = normalizeFilter(query.sort) || "post_date";
  const dirRaw = (normalizeFilter(query.dir) || "desc").toLowerCase();
  const dir = dirRaw === "asc" ? "ASC" : "DESC";
  const expr = SORT_EXPRS[sortKey] || SORT_EXPRS.post_date;
  const nullGuard = NULLABLE_SORTS.has(sortKey)
    ? `(${sortKey === "package" ? "comp_max_lpa" : sortKey === "role" ? "role" : sortKey} IS NULL) ASC, `
    : "";
  return `${nullGuard}${expr} ${dir}, (post_date IS NULL) ASC, post_date DESC, student_key ASC, placement_id DESC`;
}

export function buildStudentsCte(query) {
  const sk = studentKeySql("p.enrollment_no", "p.name");
  const { where, args } = buildFilterWhere(query);
  const cte = `WITH scoped_totals AS (
    SELECT ${studentKeySql()} AS student_key, COUNT(*) AS total_offers
    FROM placements
    GROUP BY ${studentKeySql()}
  ), ranked AS (
    SELECT
      ${sk} AS student_key,
      p.id AS placement_id,
      p.enrollment_no, p.name, p.branch, p.batch, p.company, p.role,
      p.compensation_raw, p.comp_min_lpa, p.comp_max_lpa, p.comp_period,
      p.confidence, p.compensation_source, p.offer_type, p.post_date,
      p.date_is_approximate, p.needs_check,
      st.total_offers,
      ROW_NUMBER() OVER (
        PARTITION BY ${sk}
        ORDER BY (p.post_date IS NULL) ASC, p.post_date DESC, p.id DESC
      ) AS rn
    FROM placements p
    JOIN scoped_totals st ON st.student_key = ${sk}
    ${where}
  )`;
  return { cte, args, orderBy: buildOrderBy(query) };
}

const RANKED_COLUMNS = `student_key, enrollment_no, name, branch, batch, company, role,
  compensation_raw, comp_min_lpa, comp_max_lpa, comp_period, confidence,
  compensation_source, offer_type, post_date, date_is_approximate, needs_check,
  total_offers, placement_id, rn`;

// Upper bound on the placement rows one search scores in memory. The archive holds a few
// hundred rows; this only stops a pathological filter from pulling an unbounded set.
const SEARCH_SCAN_LIMIT = 20000;

// Search path for a non-empty q: apply every non-search filter in SQL as before, then score
// the candidate rows in JS so partial words, word order and small typos match. Returns the
// chosen row per student in relevance order, plus the counts the list and CSV responses use.
export async function searchStudentRows(db, query = {}) {
  const q = normalizeFilter(query.q);
  validateSearchQuery(q);
  const { cte, args, orderBy } = buildStudentsCte({ ...query, q: "" });
  const rows = await queryAll(
    db,
    `${cte} SELECT ${RANKED_COLUMNS} FROM ranked ORDER BY ${orderBy} LIMIT ${SEARCH_SCAN_LIMIT}`,
    args
  );
  return rankStudentRows(rows, q);
}

function mapStudentRow(r) {
  return {
    student_key: r.student_key,
    enrollment_no: r.enrollment_no ?? null,
    name: r.name,
    branch: r.branch ?? null,
    batch: r.batch ?? null,
    company: r.company,
    role: r.role ?? null,
    compensation_raw: r.compensation_raw ?? null,
    comp_min_lpa: r.comp_min_lpa === null || r.comp_min_lpa === undefined ? null : Number(r.comp_min_lpa),
    comp_max_lpa: r.comp_max_lpa === null || r.comp_max_lpa === undefined ? null : Number(r.comp_max_lpa),
    comp_period: r.comp_period ?? null,
    confidence: r.confidence ?? null,
    compensation_source: r.compensation_source ?? null,
    offer_type: r.offer_type ?? null,
    post_date: r.post_date ?? null,
    date_is_approximate: Number(r.date_is_approximate || 0),
    needs_check: Number(r.needs_check || 0),
    total_offers: Number(r.total_offers || 0),
    placement_id: Number(r.placement_id),
  };
}

export async function listStudents(db, query = {}) {
  const { limit, offset } = clampPagination(query);
  if (normalizeFilter(query.q)) {
    const { rows, totalStudents, totalOffers } = await searchStudentRows(db, query);
    return {
      items: rows.slice(offset, offset + limit).map(mapStudentRow),
      total: totalStudents,
      total_students: totalStudents,
      total_offers: totalOffers,
      limit,
      offset,
    };
  }
  const { cte, args, orderBy } = buildStudentsCte(query);
  const [countRow, rows] = await Promise.all([
    queryOne(
      db,
      `${cte} SELECT COUNT(*) AS total_offers, SUM(CASE WHEN rn = 1 THEN 1 ELSE 0 END) AS total_students FROM ranked`,
      args
    ),
    queryAll(
      db,
      `${cte} SELECT
         student_key, enrollment_no, name, branch, batch, company, role,
         compensation_raw, comp_min_lpa, comp_max_lpa, comp_period,
         confidence, compensation_source, offer_type, post_date,
         date_is_approximate, needs_check, total_offers, placement_id
       FROM ranked WHERE rn = 1 ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [...args, limit, offset]
    ),
  ]);
  const totalStudents = Number(countRow?.total_students || 0);
  const totalOffers = Number(countRow?.total_offers || 0);
  return {
    items: rows.map(mapStudentRow),
    total: totalStudents,
    total_students: totalStudents,
    total_offers: totalOffers,
    limit,
    offset,
  };
}

export async function getStudentDetail(db, rawKey) {
  const parsed = parseStudentKey(rawKey);
  if (!parsed) throw new HttpError(404, "Student not found");

  const sk = studentKeySql();
  const where = parsed.kind === "enr"
    ? "enrollment_no = ?"
    : `(enrollment_no IS NULL OR trim(enrollment_no) = '') AND ${normalizedNameSql("name")} = ?`;
  const rows = await queryAll(
    db,
    `SELECT
       id, ${sk} AS student_key, enrollment_no, name, branch, batch, company, role,
       compensation_raw, comp_min_lpa, comp_max_lpa, comp_period, confidence,
       compensation_source, offer_type, post_date, date_is_approximate, needs_check,
       created_at, updated_at
     FROM placements
     WHERE ${where}
     ORDER BY (post_date IS NULL) ASC, post_date DESC, id DESC`,
    [parsed.value]
  );

  if (rows.length === 0) throw new HttpError(404, "Student not found");
  const firstBranch = rows.find((r) => r.branch !== null && r.branch !== "")?.branch ?? null;
  const firstBatch = rows.find((r) => r.batch !== null && r.batch !== "")?.batch ?? null;

  return {
    student_key: rows[0].student_key,
    enrollment_no: rows[0].enrollment_no ?? null,
    name: rows[0].name,
    branch: firstBranch,
    batch: firstBatch,
    total_offers: rows.length,
    offers: rows.map((r) => ({
      id: Number(r.id),
      enrollment_no: r.enrollment_no ?? null,
      name: r.name,
      branch: r.branch ?? null,
      batch: r.batch ?? null,
      company: r.company,
      role: r.role ?? null,
      compensation_raw: r.compensation_raw ?? null,
      comp_min_lpa: r.comp_min_lpa === null ? null : Number(r.comp_min_lpa),
      comp_max_lpa: r.comp_max_lpa === null ? null : Number(r.comp_max_lpa),
      comp_period: r.comp_period ?? null,
      confidence: r.confidence ?? null,
      compensation_source: r.compensation_source ?? null,
      offer_type: r.offer_type ?? null,
      post_date: r.post_date ?? null,
      date_is_approximate: Number(r.date_is_approximate || 0),
      needs_check: Number(r.needs_check || 0),
      created_at: r.created_at,
      updated_at: r.updated_at,
    })),
  };
}
