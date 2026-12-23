import { queryAll } from "./db.mjs";
import { studentKeySql } from "./identity.mjs";
import { normalizeFilter } from "./normalize.mjs";

function compareText(a, b) {
  return String(a).localeCompare(String(b), "en", { sensitivity: "base" });
}

/**
 * The placement chronology: every drive, grouped by its post date, newest first.
 * Month-only dates are stored as the first of the month with date_is_approximate = 1,
 * so they sort to the start of their month without any special casing here.
 */
export async function getPlacementTimeline(db, query = {}) {
  const batch = normalizeFilter(query.batch);
  const branch = normalizeFilter(query.branch);
  const conds = ["p.post_date IS NOT NULL", "trim(p.post_date) <> ''"];
  const args = [];
  if (batch) { conds.push("p.batch = ?"); args.push(batch); }
  if (branch) { conds.push("p.branch = ?"); args.push(branch); }

  const rows = await queryAll(
    db,
    `SELECT p.post_date           AS post_date,
            p.date_is_approximate AS date_is_approximate,
            p.company             AS company,
            p.name                AS name,
            p.enrollment_no       AS enrollment_no,
            p.branch              AS branch,
            ${studentKeySql("p.enrollment_no", "p.name")} AS student_key
       FROM placements p
      WHERE ${conds.join(" AND ")}
      ORDER BY p.post_date DESC,
               lower(trim(p.company)) ASC,
               lower(trim(p.name)) ASC`,
    args
  );

  const groups = new Map();
  const companyKeys = new Set();
  const studentKeys = new Set();

  for (const row of rows) {
    const date = row.post_date;
    const companyKey = String(row.company).trim().toLowerCase();
    companyKeys.add(companyKey);
    studentKeys.add(row.student_key);

    let group = groups.get(date);
    if (!group) {
      group = {
        date,
        is_approximate: Number(row.date_is_approximate) === 1 ? 1 : 0,
        drives: new Map(),
      };
      groups.set(date, group);
    }

    let drive = group.drives.get(companyKey);
    if (!drive) {
      drive = {
        company: String(row.company).trim(),
        branches: new Set(),
        seen: new Set(),
        students: [],
      };
      group.drives.set(companyKey, drive);
    }

    if (row.branch) drive.branches.add(String(row.branch).trim());
    if (!drive.seen.has(row.student_key)) {
      drive.seen.add(row.student_key);
      drive.students.push({
        name: row.name,
        enrollment_no: row.enrollment_no,
        student_key: row.student_key,
      });
    }
  }

  const outGroups = [];
  for (const group of groups.values()) {
    const drives = [...group.drives.values()]
      .map((drive) => ({
        company: drive.company,
        students_count: drive.students.length,
        branches: [...drive.branches].sort(compareText),
        students: drive.students,
      }))
      .sort((a, b) => b.students_count - a.students_count || compareText(a.company, b.company));
    outGroups.push({ date: group.date, is_approximate: group.is_approximate, drives });
  }

  return {
    totals: {
      companies: companyKeys.size,
      offers: rows.length,
      students: studentKeys.size,
    },
    groups: outGroups,
  };
}
