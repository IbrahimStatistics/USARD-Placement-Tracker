import ExcelJS from "exceljs";
import { HttpError, ValidationError } from "./http.mjs";
import { buildStudentKey, studentKeySql } from "./identity.mjs";
import { matchRoster } from "./studentsRoster.mjs";
import { isMissingCompensationToken, parseCompensation } from "./compensation.mjs";
import {
  isValidBatch, normalizeBatch, normalizeBranch, normalizeEnrollmentDigits,
  normalizeNullableField, normalizeWhitespace, parsePostDate,
} from "./normalize.mjs";

export const REQUIRED_HEADERS = [
  "Enrollment No", "Name", "Branch", "Batch", "Company", "Role",
  "Expected Compensation", "Confidence", "Compensation Source", "Post Date",
];
export const OPTIONAL_OFFER_TYPE_HEADER = "Offer Type";
const VALID_CONFIDENCE = new Set(["High", "Medium-High", "Medium", "Low-Medium", "Low"]);
const VALID_OFFER_TYPES = new Set(["Full-time", "Internship", "PPO"]);
const MAX_ERRORS = 200;
const MAX_BYTES = 10 * 1024 * 1024;
const PREVIEW_LIMIT = 50;

function cellValue(raw) {
  if (raw === null || raw === undefined || raw instanceof Date) return raw ?? null;
  if (typeof raw === "object") {
    if (Array.isArray(raw.richText)) return raw.richText.map((t) => t.text ?? "").join("");
    if ("result" in raw) return raw.result ?? null;
    if ("text" in raw) return raw.text ?? null;
    return String(raw);
  }
  return raw;
}

function isRowEmpty(row, colCount) {
  for (let c = 1; c <= colCount; c++) {
    const v = cellValue(row.getCell(c).value);
    if (v instanceof Date || (v !== null && v !== undefined && String(v).trim() !== "")) return false;
  }
  return true;
}

function readHeaders(row) {
  const raw = [];
  const last = Math.max(row.cellCount || 0, REQUIRED_HEADERS.length);
  for (let c = 1; c <= last; c++) {
    const v = cellValue(row.getCell(c).value);
    raw.push(v === null || v === undefined ? "" : String(v).trim());
  }
  while (raw.length > REQUIRED_HEADERS.length && raw[raw.length - 1] === "") raw.pop();
  return raw;
}

function headersMatch(actual) {
  const baseOk = REQUIRED_HEADERS.every((h, i) => actual[i] === h);
  if (actual.length === REQUIRED_HEADERS.length) return baseOk;
  return actual.length === REQUIRED_HEADERS.length + 1 && baseOk && actual[REQUIRED_HEADERS.length] === OPTIONAL_OFFER_TYPE_HEADER;
}

function pushError(errors, counter, row, column, value, message) {
  counter.total += 1;
  if (errors.length < MAX_ERRORS) errors.push({ row, column, value: value ?? null, message });
}

export function validateRawPlacementRow(raw, rowNum, opts, errors, errCounter, warnings) {
  const { hasOfferType = true, requireEnrollment = false, blankOfferTypeIsNull = false, allowIsoDate = false } = opts;
  const enrRes = normalizeEnrollmentDigits(raw.enrollment_no);
  if (requireEnrollment && !enrRes.error && enrRes.value === null) {
    pushError(errors, errCounter, rowNum, "Enrollment No", raw.enrollment_no, "Enrollment No is required");
  } else if (enrRes.error) {
    pushError(errors, errCounter, rowNum, "Enrollment No", raw.enrollment_no, enrRes.error);
  }
  if (enrRes.warning) warnings.push({ row: rowNum, column: "Enrollment No", value: String(raw.enrollment_no ?? ""), message: enrRes.warning });

  const name = normalizeWhitespace(raw.name);
  if (!name) pushError(errors, errCounter, rowNum, "Name", raw.name, "Name is required");

  const branch = normalizeBranch(raw.branch);
  const batch = normalizeBatch(raw.batch);
  if (batch !== null && !isValidBatch(batch)) {
    pushError(errors, errCounter, rowNum, "Batch", raw.batch, `Batch "${batch}" must match YYYY-YY`);
  }

  const company = normalizeWhitespace(raw.company);
  if (!company) pushError(errors, errCounter, rowNum, "Company", raw.company, "Company is required");

  const roleClean = normalizeNullableField(raw.role);
  const role = roleClean && /^not\s+stated$/i.test(roleClean) ? null : roleClean;

  const compensation_raw = normalizeWhitespace(raw.expected_compensation);
  const parsedComp = parseCompensation(compensation_raw);
  let needs_check = 0;
  let _unparsedComp = false;
  if (parsedComp.period === "unknown" && !isMissingCompensationToken(compensation_raw)) {
    needs_check = 1;
    _unparsedComp = true;
    warnings.push({ row: rowNum, column: "Expected Compensation", value: compensation_raw, message: `Unrecognized compensation format "${compensation_raw}"; flagged for review` });
  }

  const confClean = normalizeWhitespace(raw.confidence);
  let confidence = null;
  if (confClean && !/^none$/i.test(confClean)) {
    confidence = confClean;
    if (!VALID_CONFIDENCE.has(confClean)) {
      warnings.push({ row: rowNum, column: "Confidence", value: confClean, message: `Unexpected confidence value "${confClean}"; stored verbatim` });
    }
  }

  const srcClean = normalizeNullableField(raw.compensation_source);
  const compensation_source = srcClean === "-" ? null : srcClean;

  const dateRes = parsePostDate(raw.post_date, { allowIso: allowIsoDate });
  if (dateRes.error) {
    pushError(errors, errCounter, rowNum, "Post Date", raw.post_date instanceof Date ? raw.post_date.toISOString() : raw.post_date, dateRes.error);
  } else if (dateRes.approximate === 1) {
    warnings.push({ row: rowNum, column: "Post Date", value: String(raw.post_date ?? ""), message: "Month-only date stored as first of month (approximate)" });
  }

  let offer_type = null;
  if (hasOfferType) {
    const otClean = normalizeWhitespace(raw.offer_type);
    if (!otClean) offer_type = blankOfferTypeIsNull ? null : "Full-time";
    else if (VALID_OFFER_TYPES.has(otClean)) offer_type = otClean;
    else pushError(errors, errCounter, rowNum, "Offer Type", otClean, `Offer Type "${otClean}" must be Full-time, Internship, or PPO`);
  }

  if (errCounter.total > errCounter.beforeRow) return null;
  return {
    row: rowNum, student_key: buildStudentKey(enrRes.value, name),
    enrollment_no: enrRes.value, name, branch, batch, company, role,
    compensation_raw, comp_min_lpa: parsedComp.min, comp_max_lpa: parsedComp.max, comp_period: parsedComp.period,
    confidence, compensation_source, offer_type,
    post_date: dateRes.date, date_is_approximate: dateRes.approximate, needs_check, _unparsedComp,
  };
}

/**
 * Fill Enrollment No and Batch from the roster, and only from the roster. A row whose name
 * matches exactly one roster entry gets the enrollment number and batch filled in; a name
 * that matches nothing or more than one stays blank and is reported as unmatched or
 * ambiguous, so the preview shows a human what was inferred before anything is committed.
 * Fields the workbook already carries are never overwritten.
 */
export function applyRosterMatch(row, index) {
  if (!index) return row;
  const match = matchRoster(index, {
    name: row.name,
    enrollment_no: row.enrollment_no,
    branch: row.branch,
    batch: row.batch,
  });
  if (match.status === "matched") {
    if (!row.enrollment_no && match.enrollment_no) row.enrollment_no = match.enrollment_no;
    if (!row.batch && match.batch) row.batch = match.batch;
    if (!row.branch && match.branch) row.branch = match.branch;
    row.student_key = buildStudentKey(row.enrollment_no, row.name);
  }
  row.match_status = match.status;
  row.match_source = match.source;
  row.match_candidates = match.candidates;
  row.match_note = match.status === "matched"
    ? `Filled from roster by ${match.source === "name" ? "name" : "enrollment number"}`
    : match.status === "ambiguous"
      ? `Name matches ${match.candidates.length} roster entries; left blank`
      : match.status === "unmatched"
        ? "No roster match; enrollment and batch left blank"
        : match.status === "not_in_roster"
          ? "Enrollment number is not in the roster"
          : "Enrollment number already on the roster";
  return row;
}

function rosterCounts(rows) {
  const counts = { matched: 0, given: 0, unmatched: 0, ambiguous: 0, not_in_roster: 0 };
  for (const r of rows) if (r.match_status && counts[r.match_status] !== undefined) counts[r.match_status] += 1;
  return counts;
}

function dupKey(r) {
  return `${r.student_key}|${r.company.trim().toLowerCase()}|${(r.role || "").trim().toLowerCase()}|${r.post_date ?? "\0NULL"}`;
}

function summarizeGroups(rows, field) {
  const map = new Map();
  for (const r of rows) map.set(r[field] ?? null, (map.get(r[field] ?? null) || 0) + 1);
  return [...map.entries()]
    .map(([val, count]) => ({ [field]: val, rows: count }))
    .sort((a, b) => (a[field] === null ? 1 : b[field] === null ? -1 : String(b[field]).localeCompare(String(a[field]))));
}

async function finalizeImport({ db, totalRows, validRows, errors, errCounter, warnings, dryRun, duplicatesMode, forceFailAfterValidate, rosterChecked = false }) {
  const existingRes = await db.execute(
    `SELECT id, ${studentKeySql()} AS sk, lower(trim(company)) AS co, lower(coalesce(trim(role),'')) AS ro, post_date FROM placements`
  );
  const existingMap = new Map();
  for (const er of existingRes.rows) {
    const k = `${er.sk}|${er.co}|${er.ro}|${er.post_date ?? "\0NULL"}`;
    if (!existingMap.has(k)) existingMap.set(k, Number(er.id));
  }
  const seenInFile = new Map();
  const duplicates = [];
  const toInsert = [];
  for (const r of validRows) {
    const k = dupKey(r);
    const existingId = existingMap.get(k) ?? null;
    const inFileRow = seenInFile.get(k) ?? null;
    if (existingId !== null || inFileRow !== null) {
      duplicates.push({ row: r.row, student_key: r.student_key, company: r.company, role: r.role, post_date: r.post_date, existing_id: existingId, in_file: inFileRow !== null });
      if (duplicatesMode === "include") toInsert.push(r);
    } else {
      seenInFile.set(k, r.row);
      toInsert.push(r);
    }
  }
  const counts = rosterChecked ? rosterCounts(validRows) : null;
  const report = {
    dry_run: Boolean(dryRun), duplicates_mode: duplicatesMode, message: "",
    roster_checked: Boolean(rosterChecked),
    roster_matched_rows: counts ? counts.matched : 0,
    roster_given_rows: counts ? counts.given : 0,
    roster_unmatched_rows: counts ? counts.unmatched : 0,
    roster_ambiguous_rows: counts ? counts.ambiguous : 0,
    roster_not_in_roster_rows: counts ? counts.not_in_roster : 0,
    roster_unmatched: rosterChecked
      ? validRows.filter((r) => r.match_status === "unmatched").map((r) => ({ row: r.row, name: r.name }))
      : [],
    roster_ambiguous: rosterChecked
      ? validRows.filter((r) => r.match_status === "ambiguous").map((r) => ({ row: r.row, name: r.name, candidates: r.match_candidates }))
      : [],
    total_rows: totalRows, valid_rows: validRows.length, invalid_rows: totalRows - validRows.length,
    duplicate_rows: duplicates.length, insertable_rows: toInsert.length, inserted_rows: 0,
    skipped_duplicate_rows: duplicatesMode === "skip" ? duplicates.length : 0,
    date_approximated_rows: validRows.filter((r) => r.date_is_approximate === 1).length,
    unparsed_compensation_rows: validRows.filter((r) => r._unparsedComp).length,
    total_errors: errCounter.total, errors, warnings, duplicates,
    preview: validRows.slice(0, PREVIEW_LIMIT).map(({ _unparsedComp, ...rest }) => rest),
    by_batch: summarizeGroups(validRows, "batch"), by_branch: summarizeGroups(validRows, "branch"),
  };
  if (dryRun) {
    const rosterNote = rosterChecked
      ? ` Roster: ${report.roster_matched_rows} filled, ${report.roster_unmatched_rows} unmatched, ${report.roster_ambiguous_rows} ambiguous.`
      : "";
    report.message = errCounter.total > 0
      ? `Dry run found ${errCounter.total} error(s) across ${report.invalid_rows} row(s). Fix them before importing.`
      : `Dry run complete: ${report.insertable_rows} row(s) ready to import, ${report.skipped_duplicate_rows} duplicate(s) skipped.${rosterNote}`;
    return report;
  }
  if (errCounter.total > 0) {
    throw new ValidationError(
      errors.map((e) => ({ field: e.column, message: `Row ${e.row}: ${e.message}` })),
      `Import aborted: ${errCounter.total} row error(s). Nothing was written.`, { ...report }
    );
  }
  if (toInsert.length > 0) {
    const sql = `INSERT INTO placements (enrollment_no, name, branch, batch, company, role, compensation_raw, comp_min_lpa, comp_max_lpa, comp_period, confidence, compensation_source, offer_type, post_date, date_is_approximate, needs_check) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    const stmts = toInsert.map((r) => ({
      sql,
      args: [r.enrollment_no, r.name, r.branch, r.batch, r.company, r.role, r.compensation_raw, r.comp_min_lpa, r.comp_max_lpa, r.comp_period, r.confidence, r.compensation_source, r.offer_type, r.post_date, r.date_is_approximate, r.needs_check],
    }));
    if (forceFailAfterValidate) stmts.push({ sql: "INSERT INTO placements (name, company) VALUES ('', '')", args: [] });
    try { await db.batch(stmts, "write"); } catch (err) {
      console.error("[import-rollback]", err?.message || err);
      throw new HttpError(500, "Import failed and was rolled back. Nothing was written.");
    }
    report.inserted_rows = toInsert.length;
  }
  const rosterNote = rosterChecked
    ? ` Roster: ${report.roster_matched_rows} filled, ${report.roster_unmatched_rows} unmatched, ${report.roster_ambiguous_rows} ambiguous.`
    : "";
  report.message = `Imported ${report.inserted_rows} row(s); skipped ${report.skipped_duplicate_rows} duplicate(s).${rosterNote}`;
  return report;
}

export async function importWorkbookBuffer({ db, buffer, filename = "upload.xlsx", dryRun = true, duplicatesMode = "skip", forceFailAfterValidate = false, rosterIndex = null }) {
  if (!String(filename).toLowerCase().endsWith(".xlsx")) throw new HttpError(415, "Only .xlsx Excel workbooks are accepted");
  if (!buffer || buffer.length === 0) throw new ValidationError([{ field: "file", message: "Uploaded file is empty" }]);
  if (buffer.length > MAX_BYTES) throw new HttpError(413, "Uploaded file exceeds the 10 MB limit");
  if (duplicatesMode !== "skip" && duplicatesMode !== "include") throw new ValidationError([{ field: "duplicates", message: 'duplicates must be "skip" or "include"' }]);

  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { throw new ValidationError([{ field: "file", message: "File could not be read as a valid .xlsx workbook" }]); }
  const sheet = wb.getWorksheet("Placed students") || wb.worksheets[0];
  if (!sheet) throw new ValidationError([{ field: "file", message: "Workbook contains no worksheets" }]);

  const actualHeaders = readHeaders(sheet.getRow(1));
  if (!headersMatch(actualHeaders)) {
    throw new ValidationError([{ field: "headers", message: "Workbook headers do not match the required template" }], "Header mismatch", { expected: REQUIRED_HEADERS, optional_last: OPTIONAL_OFFER_TYPE_HEADER, actual: actualHeaders });
  }
  const hasOfferType = actualHeaders.length === REQUIRED_HEADERS.length + 1;
  let lastDataRow = 1;
  for (let r = 2; r <= sheet.rowCount; r++) if (!isRowEmpty(sheet.getRow(r), actualHeaders.length)) lastDataRow = r;

  const errors = []; const warnings = []; const errCounter = { total: 0, beforeRow: 0 }; const validRows = []; let totalRows = 0;
  for (let r = 2; r <= lastDataRow; r++) {
    totalRows += 1; errCounter.beforeRow = errCounter.total;
    const row = sheet.getRow(r);
    if (isRowEmpty(row, actualHeaders.length)) { pushError(errors, errCounter, r, "Row", "", "Blank row in the middle of the sheet"); continue; }
    const g = (c) => cellValue(row.getCell(c).value);
    const parsed = validateRawPlacementRow(
      { enrollment_no: g(1), name: g(2), branch: g(3), batch: g(4), company: g(5), role: g(6), expected_compensation: g(7), confidence: g(8), compensation_source: g(9), post_date: g(10), offer_type: hasOfferType ? g(11) : null },
      r, { hasOfferType, requireEnrollment: false, blankOfferTypeIsNull: false, allowIsoDate: false }, errors, errCounter, warnings
    );
    if (parsed) validRows.push(rosterIndex ? applyRosterMatch(parsed, rosterIndex) : parsed);
  }
  return finalizeImport({
    db, totalRows, validRows, errors, errCounter, warnings, dryRun, duplicatesMode, forceFailAfterValidate,
    rosterChecked: Boolean(rosterIndex),
  });
}

export async function importJsonRows({ db, rows, dryRun = true }) {
  const errors = []; const warnings = []; const errCounter = { total: 0, beforeRow: 0 }; const validRows = [];
  for (let i = 0; i < rows.length; i++) {
    errCounter.beforeRow = errCounter.total;
    const item = rows[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      pushError(errors, errCounter, i + 1, "row", "", "Each row must be a JSON object");
      continue;
    }
    const parsed = validateRawPlacementRow(
      {
        enrollment_no: item.enrollment_no,
        name: item.name,
        branch: item.branch ?? null,
        batch: item.batch ?? null,
        company: item.company,
        role: item.role !== undefined ? item.role : "Not stated",
        expected_compensation: item.expected_compensation !== undefined ? item.expected_compensation : "Not found",
        confidence: item.confidence !== undefined ? item.confidence : "None",
        compensation_source: item.compensation_source ?? null,
        post_date: item.post_date,
        offer_type: item.offer_type !== undefined ? item.offer_type : null,
      },
      i + 1,
      { hasOfferType: true, requireEnrollment: true, blankOfferTypeIsNull: true, allowIsoDate: false },
      errors, errCounter, warnings
    );
    if (parsed) validRows.push(parsed);
  }
  return finalizeImport({ db, totalRows: rows.length, validRows, errors, errCounter, warnings, dryRun, duplicatesMode: "skip", forceFailAfterValidate: false });
}
