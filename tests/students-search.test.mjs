import test from "node:test";
import assert from "node:assert/strict";

import { exportStudentsCsv } from "../netlify/functions/lib/exportCsv.mjs";
import { listStudents, searchStudentRows } from "../netlify/functions/lib/students.mjs";

// Rows as the ranked CTE would return them: one per placement, rn 1 is the newest offer.
const ROWS = [
  {
    student_key: "enr:11219051724",
    enrollment_no: "11219051724",
    name: "Kartik Vashishtha",
    branch: "IIoT",
    batch: "2023-27",
    company: "DeltaX",
    role: "Associate Product Engineer",
    compensation_raw: "7 LPA",
    comp_min_lpa: 7,
    comp_max_lpa: 7,
    comp_period: "annual",
    confidence: "High",
    compensation_source: "Poster",
    offer_type: "Full-time",
    post_date: "2026-12-25",
    date_is_approximate: 0,
    needs_check: 0,
    total_offers: 1,
    placement_id: 101,
    rn: 1,
  },
  {
    student_key: "enr:03819051623",
    enrollment_no: "03819051623",
    name: "Saurav Bhardwaj",
    branch: "AI-ML",
    batch: "2023-27",
    company: "Accenture",
    role: null,
    compensation_raw: "Not found",
    comp_min_lpa: null,
    comp_max_lpa: null,
    comp_period: "unknown",
    confidence: null,
    compensation_source: null,
    offer_type: "Full-time",
    post_date: "2026-12-17",
    date_is_approximate: 0,
    needs_check: 0,
    total_offers: 2,
    placement_id: 102,
    rn: 1,
  },
  {
    student_key: "enr:03819051623",
    enrollment_no: "03819051623",
    name: "Saurav Bhardwaj",
    branch: "AI-ML",
    batch: "2023-27",
    company: "Infosys",
    role: "Trainee Engineer",
    compensation_raw: "3.6 LPA",
    comp_min_lpa: 3.6,
    comp_max_lpa: 3.6,
    comp_period: "annual",
    confidence: "Medium",
    compensation_source: "Report",
    offer_type: "Full-time",
    post_date: "2026-10-01",
    date_is_approximate: 0,
    needs_check: 0,
    total_offers: 2,
    placement_id: 103,
    rn: 2,
  },
  {
    student_key: "enr:00112233445",
    enrollment_no: "00112233445",
    name: "Nishtha Malhotra",
    branch: "A&R",
    batch: "2022-26",
    company: "Biomimicry Technologies",
    role: "IoT Trainee",
    compensation_raw: "Not found",
    comp_min_lpa: null,
    comp_max_lpa: null,
    comp_period: "unknown",
    confidence: null,
    compensation_source: null,
    offer_type: null,
    post_date: "2026-12-18",
    date_is_approximate: 0,
    needs_check: 0,
    total_offers: 1,
    placement_id: 104,
    rn: 1,
  },
];

function fakeDb(rows) {
  const calls = [];
  return {
    calls,
    async execute(request) {
      calls.push(request);
      return { rows: typeof rows === "function" ? rows(request) : rows };
    },
  };
}

test("search keeps the response shape the frontend reads", async () => {
  const db = fakeDb(ROWS);
  const res = await listStudents(db, { q: "vashishta", limit: "25", offset: "0" });
  assert.deepEqual(Object.keys(res).sort(), [
    "items",
    "limit",
    "offset",
    "total",
    "total_offers",
    "total_students",
  ]);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].name, "Kartik Vashishtha");
  assert.equal(res.items[0].student_key, "enr:11219051724");
  assert.equal(res.total, 1);
  assert.equal(res.total_students, 1);
  assert.equal(res.total_offers, 1);
  assert.equal(res.limit, 25);
  assert.equal(res.offset, 0);
});

test("a typo in the search returns the close match", async () => {
  const db = fakeDb(ROWS);
  const res = await listStudents(db, { q: "vashishta" });
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].name, "Kartik Vashishtha");
});

test("a company typo returns every student at that company", async () => {
  const db = fakeDb(ROWS);
  const res = await listStudents(db, { q: "accentrue" });
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].company, "Accenture");
  assert.equal(res.total_offers, 1);
});

test("word order and partial words work", async () => {
  const db = fakeDb(ROWS);
  for (const q of ["vashishtha kartik", "vashis", "kart"]) {
    const res = await listStudents(db, { q });
    assert.equal(res.items[0]?.name, "Kartik Vashishtha", `query ${q}`);
  }
});

test("enrollment search matches a partial number", async () => {
  const db = fakeDb(ROWS);
  const res = await listStudents(db, { q: "9051724" });
  assert.equal(res.items[0]?.enrollment_no, "11219051724");
});

test("an unmatched query returns the empty response, not an error", async () => {
  const db = fakeDb(ROWS);
  const res = await listStudents(db, { q: "zzzz" });
  assert.deepEqual(res.items, []);
  assert.equal(res.total, 0);
  assert.equal(res.total_offers, 0);
});

test("the other filters still reach SQL and are not dropped by the search path", async () => {
  const db = fakeDb(ROWS);
  await listStudents(db, {
    q: "vashishta",
    batch: "2023-27",
    branch: "IIoT",
    company: "DeltaX",
    offer_type: "Full-time",
    multi_only: "1",
  });
  assert.equal(db.calls.length, 1);
  const { sql, args } = db.calls[0];
  assert.match(sql, /p\.batch = \?/);
  assert.match(sql, /p\.branch = \?/);
  assert.match(sql, /lower\(trim\(p\.company\)\) = lower\(trim\(\?\)\)/);
  assert.match(sql, /p\.offer_type = \?/);
  assert.match(sql, /st\.total_offers > 1/);
  assert.ok(args.includes("2023-27"));
  assert.ok(args.includes("IIoT"));
  assert.ok(args.includes("DeltaX"));
  assert.ok(args.includes("Full-time"));
  // The search itself is scored in JS, not pushed into a strict LIKE.
  assert.doesNotMatch(sql, /LIKE/);
});

test("paging slices the ranked matches and keeps the totals", async () => {
  const db = fakeDb(ROWS);
  const page1 = await listStudents(db, { q: "a", limit: "2", offset: "0" });
  const page2 = await listStudents(db, { q: "a", limit: "2", offset: "2" });
  assert.equal(page1.items.length, 2);
  assert.equal(page1.total, page1.total_students);
  assert.ok(page1.total_students >= 2);
  assert.equal(page1.limit, 2);
  assert.equal(page2.offset, 2);
  assert.equal(
    new Set([...page1.items, ...page2.items].map((s) => s.student_key)).size,
    Math.min(page1.total_students, 4)
  );
});

test("an over-long query is rejected on both paths", async () => {
  const db = fakeDb(ROWS);
  await assert.rejects(() => listStudents(db, { q: "x".repeat(121) }), (err) => {
    assert.equal(err.status, 422);
    assert.equal(err.errors?.[0]?.field, "q");
    return true;
  });
});

test("searchStudentRows returns every match, unpaged", async () => {
  const db = fakeDb(ROWS);
  const result = await searchStudentRows(db, { q: "a" });
  assert.ok(result.rows.length >= 2);
  assert.equal(result.totalStudents, result.rows.length);
});

test("CSV export uses the same fuzzy search as the list", async () => {
  const db = fakeDb(ROWS);
  const res = await exportStudentsCsv(db, { q: "vashishta" });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers["content-disposition"], /placement-students-.*\.csv/);
  const lines = res.body.replace(/^\uFEFF/, "").trim().split("\r\n");
  assert.match(lines[0], /^enrollment_no,name,branch,batch,company,role,/);
  assert.equal(lines.length, 2);
  assert.match(lines[1], /Kartik Vashishtha/);
});

test("CSV export without a search keeps the strict SQL path", async () => {
  const db = fakeDb((request) =>
    /COUNT\(\*\) AS total/.test(request.sql)
      ? [{ total: 1 }]
      : [{ enrollment_no: "1", name: "A", branch: null, batch: null, company: "C", role: null, total_offers: 1, student_key: "enr:1" }]
  );
  const res = await exportStudentsCsv(db, {});
  assert.equal(res.statusCode, 200);
  assert.equal(db.calls.length, 2);
  assert.match(db.calls[0].sql, /COUNT\(\*\) AS total/);
  assert.match(db.calls[1].sql, /FROM ranked WHERE rn = 1/);
});
