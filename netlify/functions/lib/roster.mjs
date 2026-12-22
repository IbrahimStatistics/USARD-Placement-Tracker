import { queryAll } from "./db.mjs";
import { HttpError, ValidationError } from "./http.mjs";
import { isValidBatch, normalizeWhitespace } from "./normalize.mjs";

export async function listRoster(db) {
  const rows = await queryAll(
    db,
    `SELECT batch, branch, total_students, updated_at
     FROM roster_totals
     ORDER BY batch DESC, (branch = '*') DESC, lower(trim(branch)) ASC`
  );
  return {
    items: rows.map((r) => ({
      batch: r.batch,
      branch: r.branch,
      total_students: Number(r.total_students),
      updated_at: r.updated_at,
    })),
  };
}

export async function upsertRoster(db, body) {
  if (!Array.isArray(body?.rows) || body.rows.length === 0) {
    throw new ValidationError([{ field: "rows", message: "rows must be a non-empty array" }]);
  }
  const errors = [];
  const cleanRows = [];
  body.rows.forEach((row, idx) => {
    const batch = normalizeWhitespace(row?.batch);
    const branch = normalizeWhitespace(row?.branch);
    const total = Number(row?.total_students);
    if (!batch || !isValidBatch(batch)) {
      errors.push({ field: `rows[${idx}].batch`, message: "Batch must match YYYY-YY" });
    }
    if (!branch) {
      errors.push({ field: `rows[${idx}].branch`, message: "Branch is required (use * for whole batch)" });
    }
    if (!Number.isInteger(total) || total <= 0) {
      errors.push({ field: `rows[${idx}].total_students`, message: "total_students must be a positive integer" });
    }
    if (batch && isValidBatch(batch) && branch && Number.isInteger(total) && total > 0) {
      cleanRows.push({ batch, branch, total_students: total });
    }
  });
  if (errors.length > 0) throw new ValidationError(errors);

  const stmts = cleanRows.map((r) => ({
    sql: `INSERT INTO roster_totals (batch, branch, total_students, updated_at)
          VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
          ON CONFLICT (batch, branch) DO UPDATE SET
            total_students = excluded.total_students,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
    args: [r.batch, r.branch, r.total_students],
  }));
  await db.batch(stmts, "write");
  return listRoster(db);
}

export async function deleteRoster(db, query) {
  const batch = normalizeWhitespace(query?.batch);
  const branch = normalizeWhitespace(query?.branch);
  if (!batch || !branch) {
    throw new ValidationError([{ field: "batch", message: "Both batch and branch query parameters are required" }]);
  }
  const res = await db.execute({
    sql: "DELETE FROM roster_totals WHERE batch = ? AND branch = ?",
    args: [batch, branch],
  });
  if (!res.rowsAffected) throw new HttpError(404, "Roster total not found");
}
