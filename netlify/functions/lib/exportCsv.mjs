import { queryAll, queryOne } from "./db.mjs";
import { HttpError, csvResponse, formatDateForCsv, todayIsoDate } from "./http.mjs";
import { buildStudentsCte, searchStudentRows } from "./students.mjs";
import { normalizeFilter } from "./normalize.mjs";

const PUBLIC_HEADERS = [
  "enrollment_no", "name", "branch", "batch", "company", "role",
  "compensation_raw", "comp_min_lpa", "comp_max_lpa", "comp_period",
  "confidence", "offer_type", "post_date", "total_offers", "student_key",
];

const ADMIN_HEADERS = [
  "id", "enrollment_no", "name", "branch", "batch", "company", "role",
  "compensation_raw", "comp_min_lpa", "comp_max_lpa", "comp_period",
  "confidence", "compensation_source", "offer_type", "post_date",
  "date_is_approximate", "needs_check", "created_at", "updated_at",
];

const PUBLIC_CAP = 5000;

function publicRowCells(r) {
  return [
    r.enrollment_no, r.name, r.branch, r.batch, r.company, r.role,
    r.compensation_raw, r.comp_min_lpa, r.comp_max_lpa, r.comp_period,
    r.confidence, r.offer_type, formatDateForCsv(r.post_date), r.total_offers, r.student_key,
  ];
}

export async function exportStudentsCsv(db, query = {}) {
  // Export exactly what the list shows: when a search is active, use the same fuzzy match
  // and relevance order instead of the old strict LIKE.
  if (normalizeFilter(query.q)) {
    const { rows } = await searchStudentRows(db, query);
    if (rows.length > PUBLIC_CAP) {
      throw new HttpError(
        422,
        `${rows.length} rows match. Narrow the filters to export ${PUBLIC_CAP} or fewer.`
      );
    }
    return csvResponse(`placement-students-${todayIsoDate()}.csv`, PUBLIC_HEADERS, rows.map(publicRowCells));
  }

  const { cte, args, orderBy } = buildStudentsCte(query);
  const countRow = await queryOne(db, `${cte} SELECT COUNT(*) AS total FROM ranked WHERE rn = 1`, args);
  const total = Number(countRow?.total || 0);
  if (total > PUBLIC_CAP) {
    throw new HttpError(
      422,
      `${total} rows match. Narrow the filters to export ${PUBLIC_CAP} or fewer.`
    );
  }
  const rows = await queryAll(
    db,
    `${cte} SELECT
       enrollment_no, name, branch, batch, company, role,
       compensation_raw, comp_min_lpa, comp_max_lpa, comp_period,
       confidence, offer_type, post_date, total_offers, student_key
     FROM ranked WHERE rn = 1 ORDER BY ${orderBy}`,
    args
  );
  const data = rows.map(publicRowCells);
  return csvResponse(`placement-students-${todayIsoDate()}.csv`, PUBLIC_HEADERS, data);
}

export async function exportAdminPlacementsCsv(db) {
  const rows = await queryAll(
    db,
    `SELECT
       id, enrollment_no, name, branch, batch, company, role,
       compensation_raw, comp_min_lpa, comp_max_lpa, comp_period,
       confidence, compensation_source, offer_type, post_date,
       date_is_approximate, needs_check, created_at, updated_at
     FROM placements
     ORDER BY id ASC`
  );
  const data = rows.map((r) => [
    r.id, r.enrollment_no, r.name, r.branch, r.batch, r.company, r.role,
    r.compensation_raw, r.comp_min_lpa, r.comp_max_lpa, r.comp_period,
    r.confidence, r.compensation_source, r.offer_type, formatDateForCsv(r.post_date),
    r.date_is_approximate, r.needs_check, r.created_at, r.updated_at,
  ]);
  return csvResponse(`placements-admin-${todayIsoDate()}.csv`, ADMIN_HEADERS, data);
}
