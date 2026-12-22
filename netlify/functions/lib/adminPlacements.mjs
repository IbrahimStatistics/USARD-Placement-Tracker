import { queryAll, queryOne } from "./db.mjs";
import { HttpError, ValidationError, clampPagination } from "./http.mjs";
import { studentKeySql } from "./identity.mjs";
import { parseCompensation } from "./compensation.mjs";
import {
  escapeLike,
  isValidBatch,
  normalizeBatch,
  normalizeBranch,
  normalizeEnrollmentDigits,
  normalizeFilter,
  normalizeNullableField,
  normalizeWhitespace,
  parsePostDate,
} from "./normalize.mjs";

const ALLOWED_FIELDS = new Set([
  "enrollment_no", "name", "branch", "batch", "company", "role",
  "compensation_raw", "confidence", "compensation_source", "offer_type",
  "post_date", "date_is_approximate", "needs_check",
]);
const VALID_OFFER_TYPES = new Set(["Full-time", "Internship", "PPO"]);
const SORT_MAP = {
  id: "id", name: "lower(trim(name))", enrollment_no: "enrollment_no",
  branch: "lower(trim(branch))", batch: "batch", company: "lower(trim(company))",
  role: "lower(coalesce(trim(role),''))", post_date: "post_date",
  comp_max_lpa: "comp_max_lpa", needs_check: "needs_check", updated_at: "updated_at",
};
const NULLABLE_SORTS = new Set(["enrollment_no", "branch", "batch", "role", "post_date", "comp_max_lpa"]);

function mapRow(r) {
  return {
    id: Number(r.id),
    student_key: r.student_key,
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
  };
}

export async function listAdminPlacements(db, query = {}) {
  const { limit, offset } = clampPagination(query);
  const conds = [];
  const args = [];
  const batch = normalizeFilter(query.batch);
  const branch = normalizeFilter(query.branch);
  const company = normalizeFilter(query.company);
  const q = normalizeFilter(query.q);
  const needsCheck = query.needs_check;

  if (batch) { conds.push("batch = ?"); args.push(batch); }
  if (branch) { conds.push("branch = ?"); args.push(branch); }
  if (company) { conds.push("lower(trim(company)) = lower(trim(?))"); args.push(company); }
  if (needsCheck === "1" || needsCheck === "true") { conds.push("needs_check = 1"); }
  else if (needsCheck === "0" || needsCheck === "false") { conds.push("needs_check = 0"); }
  if (q) {
    const like = `%${escapeLike(q.toLowerCase())}%`;
    conds.push(
      `(lower(trim(name)) LIKE ? ESCAPE '\\' OR lower(coalesce(enrollment_no,'')) LIKE ? ESCAPE '\\' OR lower(trim(company)) LIKE ? ESCAPE '\\' OR lower(coalesce(trim(role),'')) LIKE ? ESCAPE '\\')`
    );
    args.push(like, like, like, like);
  }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const sortKey = normalizeFilter(query.sort) || "updated_at";
  const dir = (normalizeFilter(query.dir) || "desc").toLowerCase() === "asc" ? "ASC" : "DESC";
  const expr = SORT_MAP[sortKey] || SORT_MAP.updated_at;
  const nullGuard = NULLABLE_SORTS.has(sortKey) ? `(${sortKey} IS NULL) ASC, ` : "";
  const sk = studentKeySql();

  const [countRow, rows] = await Promise.all([
    queryOne(db, `SELECT COUNT(*) AS total FROM placements ${where}`, args),
    queryAll(
      db,
      `SELECT id, ${sk} AS student_key, enrollment_no, name, branch, batch, company, role,
              compensation_raw, comp_min_lpa, comp_max_lpa, comp_period, confidence,
              compensation_source, offer_type, post_date, date_is_approximate, needs_check,
              created_at, updated_at
       FROM placements ${where}
       ORDER BY ${nullGuard}${expr} ${dir}, id DESC
       LIMIT ? OFFSET ?`,
      [...args, limit, offset]
    ),
  ]);
  return { items: rows.map(mapRow), total: Number(countRow?.total || 0), limit, offset };
}

function validatePlacementFields(input, { partial }) {
  const keys = Object.keys(input || {});
  if (partial && keys.length === 0) {
    throw new ValidationError([{ field: "body", message: "Request body cannot be empty" }]);
  }
  const errors = [];
  for (const k of keys) {
    if (!ALLOWED_FIELDS.has(k)) errors.push({ field: k, message: `Field "${k}" is not allowed` });
  }
  const out = {};

  if ("enrollment_no" in input) {
    const r = normalizeEnrollmentDigits(input.enrollment_no);
    if (r.error) errors.push({ field: "enrollment_no", message: r.error });
    else out.enrollment_no = r.value;
  }
  if (!partial || "name" in input) {
    const name = normalizeWhitespace(input.name);
    if (!name) errors.push({ field: "name", message: "Name is required" });
    else out.name = name;
  }
  if ("branch" in input) out.branch = normalizeBranch(input.branch);
  if ("batch" in input) {
    const batch = normalizeBatch(input.batch);
    if (batch !== null && !isValidBatch(batch)) {
      errors.push({ field: "batch", message: `Batch "${batch}" must match YYYY-YY` });
    } else out.batch = batch;
  }
  if (!partial || "company" in input) {
    const company = normalizeWhitespace(input.company);
    if (!company) errors.push({ field: "company", message: "Company is required" });
    else out.company = company;
  }
  if ("role" in input) {
    const r = normalizeNullableField(input.role);
    out.role = r && /^not\s+stated$/i.test(r) ? null : r;
  }
  if ("compensation_raw" in input) {
    const raw = normalizeWhitespace(input.compensation_raw);
    const parsed = parseCompensation(raw);
    out.compensation_raw = raw;
    out.comp_min_lpa = parsed.min;
    out.comp_max_lpa = parsed.max;
    out.comp_period = parsed.period;
  }
  if ("confidence" in input) {
    const c = normalizeWhitespace(input.confidence);
    out.confidence = c && /^none$/i.test(c) ? null : c;
  }
  if ("compensation_source" in input) {
    const s = normalizeNullableField(input.compensation_source);
    out.compensation_source = s === "-" ? null : s;
  }
  if ("offer_type" in input) {
    const ot = normalizeWhitespace(input.offer_type);
    if (!ot) out.offer_type = null;
    else if (!VALID_OFFER_TYPES.has(ot)) {
      errors.push({ field: "offer_type", message: `Offer Type "${ot}" must be Full-time, Internship, or PPO` });
    } else out.offer_type = ot;
  }
  if ("post_date" in input) {
    if (input.post_date === null || input.post_date === "") {
      out.post_date = null;
    } else {
      const dr = parsePostDate(input.post_date, { allowIso: true });
      if (dr.error) errors.push({ field: "post_date", message: dr.error });
      else {
        out.post_date = dr.date;
        if (dr.approximate === 1) out.date_is_approximate = 1;
      }
    }
  }
  if ("date_is_approximate" in input) out.date_is_approximate = input.date_is_approximate ? 1 : 0;
  if ("needs_check" in input) out.needs_check = input.needs_check ? 1 : 0;

  if (errors.length > 0) throw new ValidationError(errors);
  return out;
}

export async function createAdminPlacement(db, body) {
  const data = validatePlacementFields(body, { partial: false });
  const defaults = {
    enrollment_no: null, branch: null, batch: null, role: null,
    compensation_raw: null, comp_min_lpa: null, comp_max_lpa: null, comp_period: "unknown",
    confidence: null, compensation_source: null, offer_type: null, post_date: null,
    date_is_approximate: 0, needs_check: 0,
  };
  const merged = { ...defaults, ...data };
  const cols = Object.keys(merged);
  const res = await db.execute({
    sql: `INSERT INTO placements (${cols.join(", ")}, created_at, updated_at)
          VALUES (${cols.map(() => "?").join(", ")}, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
    args: cols.map((c) => merged[c]),
  });
  const sk = studentKeySql();
  const row = await queryOne(db, `SELECT *, ${sk} AS student_key FROM placements WHERE id = ?`, [Number(res.lastInsertRowid)]);
  return mapRow(row);
}

export async function updateAdminPlacement(db, id, body) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId < 1) throw new HttpError(404, "Placement not found");
  const existing = await queryOne(db, "SELECT id FROM placements WHERE id = ?", [numId]);
  if (!existing) throw new HttpError(404, "Placement not found");

  const data = validatePlacementFields(body, { partial: true });
  const cols = Object.keys(data);
  const sets = [...cols.map((c) => `${c} = ?`), "updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')"];
  await db.execute({
    sql: `UPDATE placements SET ${sets.join(", ")} WHERE id = ?`,
    args: [...cols.map((c) => data[c]), numId],
  });
  const sk = studentKeySql();
  const row = await queryOne(db, `SELECT *, ${sk} AS student_key FROM placements WHERE id = ?`, [numId]);
  return mapRow(row);
}

export async function deleteAdminPlacement(db, id) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId < 1) throw new HttpError(404, "Placement not found");
  const res = await db.execute({ sql: "DELETE FROM placements WHERE id = ?", args: [numId] });
  if (!res.rowsAffected) throw new HttpError(404, "Placement not found");
}
