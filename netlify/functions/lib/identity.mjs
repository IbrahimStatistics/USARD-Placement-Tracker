const ASCII_WS_TRIM_RE = /^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g;
const SQL_ASCII_WS_CHARS = "char(32)||char(9)||char(10)||char(13)||char(12)||char(11)";

export function normalizeStudentName(name) {
  if (name === null || name === undefined) return "";
  return String(name).replace(ASCII_WS_TRIM_RE, "").toLowerCase();
}

export function normalizedNameSql(column = "name") {
  return `lower(trim(${column}, ${SQL_ASCII_WS_CHARS}))`;
}

export function buildStudentKey(enrollmentNo, name) {
  const enr = enrollmentNo === null || enrollmentNo === undefined ? "" : String(enrollmentNo).trim();
  if (enr.length > 0) return `enr:${enr}`;
  return `name:${normalizeStudentName(name)}`;
}

export function studentKeySql(enrollmentCol = "enrollment_no", nameCol = "name") {
  return `CASE WHEN ${enrollmentCol} IS NOT NULL AND trim(${enrollmentCol}) <> '' THEN 'enr:' || ${enrollmentCol} ELSE 'name:' || ${normalizedNameSql(nameCol)} END`;
}

export function parseStudentKey(raw) {
  if (typeof raw !== "string") return null;
  if (raw.length === 0 || raw.length > 240) return null;
  if (raw.startsWith("enr:")) {
    const value = raw.slice(4).trim();
    if (!value || /[\x00-\x1f]/.test(value)) return null;
    return { kind: "enr", value };
  }
  if (raw.startsWith("name:")) {
    const value = normalizeStudentName(raw.slice(5));
    if (!value || /[\x00-\x1f]/.test(value)) return null;
    return { kind: "name", value };
  }
  return null;
}
