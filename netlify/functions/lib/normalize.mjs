const NOT_FOUND_RE = /^not\s+found$/i;
const BATCH_RE = /^\d{4}-\d{2}$/;

export function normalizeWhitespace(v) {
  if (v === null || v === undefined) return null;
  const collapsed = String(v).replace(/[\s\u00A0]+/g, " ").trim();
  return collapsed.length > 0 ? collapsed : null;
}

export function normalizeNullableField(v) {
  const clean = normalizeWhitespace(v);
  if (clean === null) return null;
  if (NOT_FOUND_RE.test(clean)) return null;
  return clean;
}

export function rawCellToEnrollmentString(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") {
    if (!Number.isFinite(v) || !Number.isInteger(v)) return String(v).trim();
    return v.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 0 });
  }
  const str = String(v).trim();
  if (!str) return null;
  if (/^\d+\.0+$/.test(str)) return str.split(".")[0];
  return str;
}

export function normalizeEnrollmentNo(v) {
  const str = rawCellToEnrollmentString(v);
  if (str === null || NOT_FOUND_RE.test(str)) return null;
  return str;
}

export function normalizeEnrollmentDigits(v) {
  const str = normalizeEnrollmentNo(v);
  if (str === null) return { value: null, warning: null, error: null };
  if (!/^[0-9]+$/.test(str)) {
    return {
      value: null,
      warning: null,
      error: `Enrollment No "${str}" must contain only ASCII digits`,
    };
  }
  if (str.length === 11) return { value: str, warning: null, error: null };
  if (str.length === 9 || str.length === 10) {
    const padded = str.padStart(11, "0");
    return {
      value: padded,
      warning: `Enrollment No "${str}" left-padded to "${padded}"`,
      error: null,
    };
  }
  return {
    value: null,
    warning: null,
    error: `Enrollment No "${str}" must be 9 to 11 digits (got ${str.length})`,
  };
}

export function normalizeBranch(v) {
  return normalizeNullableField(v);
}

export function normalizeBatch(v) {
  return normalizeNullableField(v);
}

export function normalizeFilter(v) {
  return normalizeWhitespace(v);
}

export function escapeLike(v) {
  return String(v).replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

export function isValidBatch(v) {
  return typeof v === "string" && BATCH_RE.test(v);
}

function isRealCalendarDate(year, month, day) {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

export function parsePostDate(v, { allowIso = false } = {}) {
  if (v === null || v === undefined) return { date: null, approximate: 0, error: "Post Date is required" };
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    const y = v.getUTCFullYear();
    const m = v.getUTCMonth() + 1;
    const d = v.getUTCDate();
    if (!isRealCalendarDate(y, m, d)) return { date: null, approximate: 0, error: "Invalid Excel date" };
    return { date: `${y}-${pad2(m)}-${pad2(d)}`, approximate: 0, error: null };
  }
  const clean = normalizeWhitespace(v);
  if (!clean) return { date: null, approximate: 0, error: "Post Date is empty" };

  if (allowIso) {
    const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) {
      const [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
      if (!isRealCalendarDate(y, m, d)) return { date: null, approximate: 0, error: `Invalid date "${clean}"` };
      return { date: `${y}-${pad2(m)}-${pad2(d)}`, approximate: 0, error: null };
    }
  }

  const dmy = clean.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (dmy) {
    const [d, m, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
    if (!isRealCalendarDate(y, m, d)) return { date: null, approximate: 0, error: `Invalid date "${clean}"` };
    return { date: `${y}-${pad2(m)}-${pad2(d)}`, approximate: 0, error: null };
  }

  const my = clean.match(/^(\d{2})-(\d{4})$/);
  if (my) {
    const [m, y] = [Number(my[1]), Number(my[2])];
    if (y < 1900 || y > 2100 || m < 1 || m > 12) {
      return { date: null, approximate: 0, error: `Invalid month-year date "${clean}"` };
    }
    return { date: `${y}-${pad2(m)}-01`, approximate: 1, error: null };
  }

  return {
    date: null,
    approximate: 0,
    error: `Invalid date "${clean}" (expected DD-MM-YYYY, D-M-YYYY, or MM-YYYY)`,
  };
}
