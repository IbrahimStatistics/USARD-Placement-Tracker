import { queryAll, queryOne } from "./db.mjs";
import { HttpError, ValidationError } from "./http.mjs";
import {
  isValidBatch,
  normalizeBatch,
  normalizeBranch,
  normalizeEnrollmentDigits,
  normalizeWhitespace,
} from "./normalize.mjs";

/**
 * The per-student roster: enrollment number, name, branch, batch. It is what an import uses
 * to fill Enrollment No and Batch from a name, instead of leaving them blank or assuming a
 * batch. The CSV comes from the admin page; nothing about it is hard-coded.
 *
 * roster_totals (batch/branch counts) stays exactly as it was: it is only the denominator for
 * placement percentages.
 */
export const ROSTER_COLUMNS = ["Enrollment No", "Name", "Branch", "Batch"];

const HEADER_ALIASES = {
  enrollment_no: ["enrollment no", "enrollment number", "enrolment no", "enrolment number", "enrollment", "enrolment", "roll no", "roll number", "university roll no"],
  name: ["name", "student name", "student", "full name"],
  branch: ["branch", "programme", "program", "course", "department"],
  batch: ["batch", "batch (yyyy-yy)", "batch yyyy-yy", "passing batch", "graduating batch"],
};

const MAX_CSV_BYTES = 8 * 1024 * 1024;
const MAX_ROWS = 20000;
const CHUNK = 200;

export function normalizeNameForMatch(name) {
  const raw = String(name ?? "");
  const folded = typeof raw.normalize === "function" ? raw.normalize("NFKD") : raw;
  return folded
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function canonicalHeader(raw) {
  const clean = String(raw ?? "").replace(/^\uFEFF/, "").trim().toLowerCase().replace(/\s+/g, " ");
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.includes(clean)) return field;
  }
  return null;
}

/** A tiny RFC4180 reader: enough for a roster export, no dependency. */
export function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const src = String(text ?? "").replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === ",") { row.push(field); field = ""; continue; }
    if (ch === "\r") { continue; }
    if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; continue; }
    field += ch;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((cell) => String(cell).trim() !== ""));
}

/**
 * Parse the roster CSV into clean rows plus per-row errors.
 * Returns { headers, columnMap, rows, errors, total_rows }.
 */
export function parseRosterCsv(text) {
  const table = parseCsvRows(text);
  if (table.length === 0) {
    throw new ValidationError([{ field: "file", message: "The CSV file is empty" }], "The CSV file is empty");
  }
  const headerCells = table[0].map((h) => String(h).trim());
  const columnMap = {};
  headerCells.forEach((cell, idx) => {
    const field = canonicalHeader(cell);
    if (field && columnMap[field] === undefined) columnMap[field] = idx;
  });
  const missing = ROSTER_COLUMNS.filter((label) => {
    const key = Object.keys(HEADER_ALIASES).find((k) => HEADER_ALIASES[k].includes(label.toLowerCase()));
    return columnMap[key] === undefined;
  });
  if (missing.length > 0) {
    throw new ValidationError(
      [{ field: "headers", message: `Missing column(s): ${missing.join(", ")}. Expected ${ROSTER_COLUMNS.join(", ")}` }],
      "Roster CSV headers do not match the expected columns",
      { expected: ROSTER_COLUMNS, actual: headerCells }
    );
  }

  const dataRows = table.slice(1);
  if (dataRows.length > MAX_ROWS) {
    throw new HttpError(413, `Roster CSV has ${dataRows.length} rows; the limit is ${MAX_ROWS}`);
  }
  const rows = [];
  const errors = [];
  const seen = new Map();
  dataRows.forEach((cells, idx) => {
    const line = idx + 2; // 1-based, header is line 1
    const rawEnrollment = cells[columnMap.enrollment_no];
    const enr = normalizeEnrollmentDigits(rawEnrollment);
    const name = normalizeWhitespace(cells[columnMap.name]);
    const branch = normalizeBranch(cells[columnMap.branch]);
    const batch = normalizeBatch(cells[columnMap.batch]);
    if (enr.error) errors.push({ line, column: "Enrollment No", value: rawEnrollment ?? null, message: enr.error });
    if (!name) errors.push({ line, column: "Name", value: cells[columnMap.name] ?? null, message: "Name is required" });
    if (!batch) errors.push({ line, column: "Batch", value: cells[columnMap.batch] ?? null, message: "Batch is required (YYYY-YY)" });
    else if (!isValidBatch(batch)) errors.push({ line, column: "Batch", value: batch, message: `Batch "${batch}" must match YYYY-YY` });
    if (enr.error || !name || !batch || !isValidBatch(batch)) return;
    if (seen.has(enr.value)) {
      errors.push({ line, column: "Enrollment No", value: enr.value, message: `Duplicate enrollment number (already on line ${seen.get(enr.value)}); the later row wins` });
    }
    seen.set(enr.value, line);
    rows.push({ enrollment_no: enr.value, name, name_norm: normalizeNameForMatch(name), branch, batch, line });
  });
  return { headers: headerCells, columnMap, rows, errors, total_rows: dataRows.length };
}

/**
 * Upsert (default) or replace the roster from a CSV.
 * `mode: "replace"` deletes every row first, for a clean re-seed from a fresh export.
 */
export async function importStudentRoster(db, { csvText, mode = "upsert", buffer = null } = {}) {
  const text = csvText !== null && csvText !== undefined ? String(csvText) : buffer ? Buffer.from(buffer).toString("utf8") : "";
  if (Buffer.byteLength(text, "utf8") > MAX_CSV_BYTES) {
    throw new HttpError(413, "Roster CSV is larger than the 8 MB limit");
  }
  if (!["upsert", "replace"].includes(mode)) {
    throw new ValidationError([{ field: "mode", message: 'mode must be "upsert" or "replace"' }]);
  }
  const parsed = parseRosterCsv(text);
  if (parsed.errors.some((e) => !/Duplicate enrollment/.test(e.message))) {
    throw new ValidationError(
      parsed.errors.map((e) => ({ field: e.column, message: `Line ${e.line}: ${e.message}` })),
      `Roster not saved: ${parsed.errors.length} row error(s). Nothing was written.`,
      { total_rows: parsed.total_rows, errors: parsed.errors }
    );
  }
  if (parsed.rows.length === 0) {
    throw new ValidationError([{ field: "file", message: "The CSV has no usable rows" }]);
  }

  if (mode === "replace") await db.execute("DELETE FROM students_roster");

  const statements = parsed.rows.map((r) => ({
    sql: `INSERT INTO students_roster (enrollment_no, name, name_norm, branch, batch, updated_at)
          VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
          ON CONFLICT (enrollment_no) DO UPDATE SET
            name       = excluded.name,
            name_norm  = excluded.name_norm,
            branch     = excluded.branch,
            batch      = excluded.batch,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
    args: [r.enrollment_no, r.name, r.name_norm, r.branch, r.batch],
  }));
  for (let i = 0; i < statements.length; i += CHUNK) {
    await db.batch(statements.slice(i, i + CHUNK), "write");
  }

  const summary = await rosterSummary(db);
  return {
    mode,
    total_rows: parsed.total_rows,
    valid_rows: parsed.rows.length,
    invalid_rows: parsed.total_rows - parsed.rows.length,
    written_rows: parsed.rows.length,
    errors: parsed.errors,
    ...summary,
  };
}

export async function rosterSummary(db) {
  const [total, batches, branches] = await Promise.all([
    queryOne(db, "SELECT COUNT(*) AS c FROM students_roster"),
    queryAll(db, "SELECT batch, COUNT(*) AS c FROM students_roster GROUP BY batch ORDER BY batch DESC"),
    queryAll(db, "SELECT branch, COUNT(*) AS c FROM students_roster GROUP BY branch ORDER BY branch ASC"),
  ]);
  return {
    roster_count: Number(total?.c || 0),
    by_batch: batches.map((r) => ({ batch: r.batch, students: Number(r.c) })),
    by_branch: branches.map((r) => ({ branch: r.branch, students: Number(r.c) })),
  };
}

export async function listStudentRoster(db, query = {}) {
  const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
  const offset = Math.max(Number(query.offset) || 0, 0);
  const q = normalizeWhitespace(query.q);
  const batch = normalizeWhitespace(query.batch);
  const branch = normalizeWhitespace(query.branch);
  const conds = [];
  const args = [];
  if (q) {
    conds.push("(name LIKE ? OR enrollment_no LIKE ? OR name_norm LIKE ?)");
    const like = `%${q}%`;
    args.push(like, like, `%${normalizeNameForMatch(q)}%`);
  }
  if (batch) { conds.push("batch = ?"); args.push(batch); }
  if (branch) { conds.push("branch = ?"); args.push(branch); }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const [countRow, rows] = await Promise.all([
    queryOne(db, `SELECT COUNT(*) AS c FROM students_roster ${where}`, args),
    queryAll(
      db,
      `SELECT enrollment_no, name, branch, batch, updated_at
       FROM students_roster ${where}
       ORDER BY batch DESC, branch ASC, name ASC
       LIMIT ? OFFSET ?`,
      [...args, limit, offset]
    ),
  ]);
  return {
    total: Number(countRow?.c || 0),
    limit,
    offset,
    items: rows.map((r) => ({
      enrollment_no: r.enrollment_no,
      name: r.name,
      branch: r.branch ?? null,
      batch: r.batch ?? null,
      updated_at: r.updated_at,
    })),
    ...(await rosterSummary(db)),
  };
}

export async function deleteStudentRoster(db, query = {}) {
  const enrollment = normalizeWhitespace(query.enrollment_no);
  const batch = normalizeWhitespace(query.batch);
  if (enrollment) {
    const res = await db.execute({ sql: "DELETE FROM students_roster WHERE enrollment_no = ?", args: [enrollment] });
    if (!res.rowsAffected) throw new HttpError(404, "Roster student not found");
    return;
  }
  if (batch) {
    const res = await db.execute({ sql: "DELETE FROM students_roster WHERE batch = ?", args: [batch] });
    if (!res.rowsAffected) throw new HttpError(404, "No roster rows for that batch");
    return;
  }
  throw new ValidationError([{ field: "batch", message: "Pass ?batch=YYYY-YY to clear a batch, or ?enrollment_no=... for one student" }]);
}

/** Build the lookup used by an import. Pure: the same function serves tests and callers. */
export function buildRosterIndex(rows) {
  const byName = new Map();
  const byEnrollment = new Map();
  for (const row of rows) {
    const enrollment = normalizeWhitespace(row.enrollment_no);
    if (!enrollment) continue;
    const entry = {
      enrollment_no: enrollment,
      name: normalizeWhitespace(row.name) || "",
      branch: normalizeWhitespace(row.branch),
      batch: normalizeWhitespace(row.batch),
    };
    byEnrollment.set(enrollment, entry);
    const key = row.name_norm || normalizeNameForMatch(entry.name);
    if (!key) continue;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(entry);
  }
  return { byName, byEnrollment, total: byEnrollment.size };
}

export async function loadRosterIndex(db) {
  const rows = await queryAll(
    db,
    "SELECT enrollment_no, name, name_norm, branch, batch FROM students_roster"
  );
  return buildRosterIndex(rows);
}

function sameText(a, b) {
  if (!a || !b) return false;
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

/**
 * Match one incoming placement row against the roster.
 *
 * Statuses:
 *  - matched        a roster row was found and at least one blank field is filled from it
 *  - given          enrollment was supplied and it is on the roster; nothing to infer
 *  - not_in_roster  enrollment was supplied but no roster row carries it (kept as given)
 *  - unmatched      no enrollment and no name match; nothing is inferred
 *  - ambiguous      no enrollment and more than one roster row carries that name; nothing is inferred
 */
export function matchRoster(index, { name, enrollment_no, branch, batch } = {}) {
  const givenEnrollment = normalizeWhitespace(enrollment_no);
  const givenBranch = normalizeWhitespace(branch);
  const givenBatch = normalizeWhitespace(batch);

  if (givenEnrollment) {
    const hit = index?.byEnrollment?.get(givenEnrollment) || null;
    if (!hit) {
      return { status: "not_in_roster", source: null, enrollment_no: null, branch: null, batch: null, candidates: [] };
    }
    const fills = {};
    if (!givenBranch && hit.branch) fills.branch = hit.branch;
    if (!givenBatch && hit.batch) fills.batch = hit.batch;
    return {
      status: Object.keys(fills).length > 0 ? "matched" : "given",
      source: Object.keys(fills).length > 0 ? "enrollment" : null,
      enrollment_no: null,
      ...fills,
      candidates: [],
    };
  }

  const key = normalizeNameForMatch(name);
  const all = (key && index?.byName?.get(key)) || [];
  let candidates = all;
  if (candidates.length > 1 && givenBranch) {
    const narrowed = candidates.filter((c) => sameText(c.branch, givenBranch));
    if (narrowed.length > 0) candidates = narrowed;
  }
  if (candidates.length > 1 && givenBatch) {
    const narrowed = candidates.filter((c) => sameText(c.batch, givenBatch));
    if (narrowed.length > 0) candidates = narrowed;
  }

  if (candidates.length === 1) {
    const hit = candidates[0];
    const fills = { enrollment_no: hit.enrollment_no };
    if (!givenBranch && hit.branch) fills.branch = hit.branch;
    if (!givenBatch && hit.batch) fills.batch = hit.batch;
    return { status: "matched", source: "name", ...fills, candidates: [] };
  }
  if (candidates.length > 1) {
    return {
      status: "ambiguous",
      source: null,
      enrollment_no: null,
      branch: null,
      batch: null,
      candidates: candidates.map((c) => ({ enrollment_no: c.enrollment_no, name: c.name, branch: c.branch, batch: c.batch })),
    };
  }
  return { status: "unmatched", source: null, enrollment_no: null, branch: null, batch: null, candidates: [] };
}

/** Admin-side single-name lookup, used by the Add placement form. */
export async function lookupRosterByName(db, name) {
  const key = normalizeNameForMatch(name);
  if (!key) return { status: "unmatched", candidates: [] };
  const rows = await queryAll(
    db,
    "SELECT enrollment_no, name, branch, batch FROM students_roster WHERE name_norm = ? ORDER BY enrollment_no ASC LIMIT 20",
    [key]
  );
  if (rows.length === 1) {
    return {
      status: "matched",
      candidates: [{ enrollment_no: rows[0].enrollment_no, name: rows[0].name, branch: rows[0].branch, batch: rows[0].batch }],
    };
  }
  if (rows.length > 1) {
    return {
      status: "ambiguous",
      candidates: rows.map((r) => ({ enrollment_no: r.enrollment_no, name: r.name, branch: r.branch, batch: r.batch })),
    };
  }
  return { status: "unmatched", candidates: [] };
}
