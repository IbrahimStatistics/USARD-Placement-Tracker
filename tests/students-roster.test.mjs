import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRosterIndex,
  importStudentRoster,
  listStudentRoster,
  loadRosterIndex,
  lookupRosterByName,
  matchRoster,
  normalizeNameForMatch,
  parseRosterCsv,
} from "../netlify/functions/lib/studentsRoster.mjs";
import { importWorkbookBuffer, REQUIRED_HEADERS, OPTIONAL_OFFER_TYPE_HEADER } from "../netlify/functions/lib/import.mjs";
import { callApi, event, loginAdmin, makeMultipartEvent, makeTestDb, makeWorkbookBuffer } from "./helpers.mjs";

const FULL_HEADERS = [...REQUIRED_HEADERS, OPTIONAL_OFFER_TYPE_HEADER];

const ROSTER_CSV = [
  "Enrollment No,Name,Branch,Batch",
  "119051721,Aarav Mehta,AI-ML,2023-27",
  "08119051722,Diya Sharma,AI-DS,2023-27",
  "08119051723,Rohan Verma,IIoT,2023-27",
  "08119051724,Rohan Verma,A&R,2023-27",
  "08119051725,Sneha Iyer,AI-ML,2022-26",
].join("\r\n");

test("roster CSV parsing normalises enrollment numbers and reports bad rows", async () => {
  const parsed = parseRosterCsv(ROSTER_CSV);
  assert.equal(parsed.total_rows, 5);
  assert.equal(parsed.rows.length, 5);
  assert.equal(parsed.rows[0].enrollment_no, "00119051721");
  assert.equal(parsed.rows[0].batch, "2023-27");
  assert.equal(parsed.rows[0].name_norm, "aarav mehta");
  assert.equal(parsed.errors.length, 0);

  // Header aliases and quoted fields.
  const aliased = parseRosterCsv('"Enrollment Number","Student Name","Programme","Batch"\r\n"08119051726","  Kabir   Nair ","IIoT","2022-26"');
  assert.equal(aliased.rows[0].name, "Kabir Nair");
  assert.equal(aliased.rows[0].batch, "2022-26");

  const broken = parseRosterCsv([
    "Enrollment No,Name,Branch,Batch",
    "abc,No Digits,AI-ML,2023-27",
    "08119051730,,AI-ML,2023-27",
    "08119051731,No Batch,AI-ML,",
    "08119051732,Wrong Batch,AI-ML,2023/27",
  ].join("\n"));
  assert.equal(broken.rows.length, 0);
  assert.equal(broken.errors.length, 4);

  try {
    parseRosterCsv("Name,Batch\nA,2023-27");
    assert.fail("expected a header error");
  } catch (err) {
    assert.match(err.errors[0].message, /Missing column\(s\): Enrollment No, Branch/);
  }
  assert.throws(() => parseRosterCsv(""), /empty/);

  assert.equal(normalizeNameForMatch("  R. K. Sharma  "), "r k sharma");
  assert.equal(normalizeNameForMatch("José  D'Souza"), "jose d souza");
});

test("roster import upserts, replaces, lists and deletes", async () => {
  const ctx = await makeTestDb();
  try {
    const first = await importStudentRoster(ctx.db, { csvText: ROSTER_CSV });
    assert.equal(first.written_rows, 5);
    assert.equal(first.roster_count, 5);
    assert.deepEqual(first.by_batch, [{ batch: "2023-27", students: 4 }, { batch: "2022-26", students: 1 }]);

    // Re-running with one changed branch updates instead of duplicating.
    const second = await importStudentRoster(ctx.db, {
      csvText: "Enrollment No,Name,Branch,Batch\n00119051721,Aarav Mehta,AI-DS,2023-27",
    });
    assert.equal(second.roster_count, 5);
    const list = await listStudentRoster(ctx.db, { q: "aarav" });
    assert.equal(list.total, 1);
    assert.equal(list.items[0].branch, "AI-DS");

    await assert.rejects(() => importStudentRoster(ctx.db, { csvText: "Enrollment No,Name,Branch,Batch\nx,Bad,AI-ML,2023-27" }));
    assert.equal((await listStudentRoster(ctx.db, {})).total, 5);

    const replaced = await importStudentRoster(ctx.db, {
      csvText: "Enrollment No,Name,Branch,Batch\n08119051799,Only Student,AI-ML,2021-25",
      mode: "replace",
    });
    assert.equal(replaced.roster_count, 1);
  } finally {
    ctx.cleanup();
  }
});

test("matching: exactly one name match fills, nothing else is assumed", () => {
  const index = buildRosterIndex([
    { enrollment_no: "00119051721", name: "Aarav Mehta", name_norm: "aarav mehta", branch: "AI-ML", batch: "2023-27" },
    { enrollment_no: "08119051723", name: "Rohan Verma", name_norm: "rohan verma", branch: "IIoT", batch: "2023-27" },
    { enrollment_no: "08119051724", name: "Rohan Verma", name_norm: "rohan verma", branch: "A&R", batch: "2023-27" },
  ]);

  const matched = matchRoster(index, { name: "aarav  MEHTA" });
  assert.equal(matched.status, "matched");
  assert.equal(matched.source, "name");
  assert.equal(matched.enrollment_no, "00119051721");
  assert.equal(matched.batch, "2023-27");
  assert.equal(matched.branch, "AI-ML");

  const unmatched = matchRoster(index, { name: "Nobody At All" });
  assert.equal(unmatched.status, "unmatched");
  assert.equal(unmatched.enrollment_no, null);
  assert.equal(unmatched.batch, null);

  const ambiguous = matchRoster(index, { name: "Rohan Verma" });
  assert.equal(ambiguous.status, "ambiguous");
  assert.equal(ambiguous.enrollment_no, null);
  assert.equal(ambiguous.candidates.length, 2);

  // A branch already in the row can settle a shared name, because it leaves one candidate.
  const narrowed = matchRoster(index, { name: "Rohan Verma", branch: "IIoT" });
  assert.equal(narrowed.status, "matched");
  assert.equal(narrowed.enrollment_no, "08119051723");

  // A supplied enrollment number is never replaced; the roster only fills the blanks.
  const byEnrollment = matchRoster(index, { name: "Aarav Mehta", enrollment_no: "08119051723" });
  assert.equal(byEnrollment.status, "matched");
  assert.equal(byEnrollment.enrollment_no, null);
  assert.equal(byEnrollment.branch, "IIoT");

  const given = matchRoster(index, { name: "Aarav Mehta", enrollment_no: "00119051721", batch: "2023-27", branch: "AI-ML" });
  assert.equal(given.status, "given");

  const stranger = matchRoster(index, { name: "New Student", enrollment_no: "08119059999" });
  assert.equal(stranger.status, "not_in_roster");

  assert.equal(matchRoster({ byName: new Map(), byEnrollment: new Map(), total: 0 }, { name: "X" }).status, "unmatched");
});

test("import preview shows the roster match and fills only confident rows", async () => {
  const ctx = await makeTestDb();
  try {
    await importStudentRoster(ctx.db, { csvText: ROSTER_CSV });
    const index = await loadRosterIndex(ctx.db);
    assert.equal(index.total, 5);

    const rows = [
      ["", "Aarav Mehta", "", "", "Alpha Corp", "Engineer", "6 LPA", "High", "Src", "10-01-2026", "Full-time"],
      ["", "Rohan Verma", "", "", "Beta Corp", "Engineer", "6 LPA", "High", "Src", "11-01-2026", "Full-time"],
      ["", "Totally Unknown", "", "", "Gamma Corp", "Engineer", "6 LPA", "High", "Src", "12-01-2026", "Full-time"],
      ["08119051725", "Sneha Iyer", "AI-ML", "2022-26", "Delta Corp", "Engineer", "6 LPA", "High", "Src", "13-01-2026", "Full-time"],
    ];
    const buf = await makeWorkbookBuffer(FULL_HEADERS, rows);
    const dry = await importWorkbookBuffer({ db: ctx.db, buffer: buf, filename: "p.xlsx", dryRun: true, rosterIndex: index });

    assert.equal(dry.roster_checked, true);
    assert.equal(dry.roster_matched_rows, 1);
    assert.equal(dry.roster_ambiguous_rows, 1);
    assert.equal(dry.roster_unmatched_rows, 1);
    assert.equal(dry.roster_given_rows, 1);

    const preview = dry.preview;
    assert.equal(preview[0].match_status, "matched");
    assert.equal(preview[0].enrollment_no, "00119051721");
    assert.equal(preview[0].batch, "2023-27");
    assert.equal(preview[1].match_status, "ambiguous");
    assert.equal(preview[1].enrollment_no, null);
    assert.equal(preview[1].batch, null);
    assert.equal(preview[2].match_status, "unmatched");
    assert.equal(preview[2].enrollment_no, null);
    assert.deepEqual(dry.roster_unmatched, [{ row: 4, name: "Totally Unknown" }]);
    assert.equal(dry.roster_ambiguous[0].candidates.length, 2);

    const committed = await importWorkbookBuffer({ db: ctx.db, buffer: buf, filename: "p.xlsx", dryRun: false, rosterIndex: index });
    assert.equal(committed.inserted_rows, 4);
    const stored = await ctx.db.execute("SELECT name, enrollment_no, batch FROM placements ORDER BY name");
    const byName = Object.fromEntries(stored.rows.map((r) => [r.name, { enrollment_no: r.enrollment_no, batch: r.batch }]));
    assert.equal(byName["Aarav Mehta"].enrollment_no, "00119051721");
    assert.equal(byName["Aarav Mehta"].batch, "2023-27");
    assert.equal(byName["Totally Unknown"].enrollment_no, null);
    assert.equal(byName["Totally Unknown"].batch, null);

    // Without a roster index nothing is inferred and no extra query runs.
    const noRoster = await importWorkbookBuffer({ db: ctx.db, buffer: buf, filename: "p.xlsx", dryRun: true });
    assert.equal(noRoster.roster_checked, false);
    assert.equal(noRoster.roster_matched_rows, 0);
    assert.equal(noRoster.preview[0].enrollment_no, null);
  } finally {
    ctx.cleanup();
  }
});

test("admin students-roster endpoints: auth, CSV upload, lookup, list, delete", async () => {
  const ctx = await makeTestDb();
  try {
    assert.equal((await callApi(event("GET", "/admin/students-roster"))).status, 401);
    assert.equal((await callApi(event("GET", "/admin/students-roster/lookup", { query: { name: "Aarav" } }))).status, 401);
    assert.equal((await callApi(makeMultipartEvent("/admin/students-roster", { filename: "r.csv", buffer: Buffer.from(ROSTER_CSV) }))).status, 401);

    const token = await loginAdmin();
    const auth = { authorization: `Bearer ${token}` };

    const uploaded = await callApi(makeMultipartEvent("/admin/students-roster", {
      filename: "roster.csv", buffer: Buffer.from(ROSTER_CSV), fields: { mode: "upsert" }, headers: auth,
    }));
    assert.equal(uploaded.status, 200);
    assert.equal(uploaded.json.written_rows, 5);
    assert.equal(uploaded.json.roster_count, 5);

    const listed = await callApi(event("GET", "/admin/students-roster", { headers: auth, query: { q: "rohan" } }));
    assert.equal(listed.status, 200);
    assert.equal(listed.json.total, 2);

    const hit = await callApi(event("GET", "/admin/students-roster/lookup", { headers: auth, query: { name: "aarav mehta" } }));
    assert.equal(hit.status, 200);
    assert.equal(hit.json.status, "matched");
    assert.equal(hit.json.candidates[0].enrollment_no, "00119051721");

    const ambiguous = await callApi(event("GET", "/admin/students-roster/lookup", { headers: auth, query: { name: "Rohan Verma" } }));
    assert.equal(ambiguous.json.status, "ambiguous");

    const jsonRows = await callApi(event("POST", "/admin/students-roster", {
      headers: auth,
      body: { rows: [{ enrollment_no: "08119051750", name: "JSON Student", branch: "AI-ML", batch: "2023-27" }] },
    }));
    assert.equal(jsonRows.status, 200);
    assert.equal(jsonRows.json.roster_count, 6);

    const removed = await callApi(event("DELETE", "/admin/students-roster", { headers: auth, query: { batch: "2022-26" } }));
    assert.equal(removed.status, 204);

    const badCsv = await callApi(makeMultipartEvent("/admin/students-roster", {
      filename: "bad.csv", buffer: Buffer.from("Enrollment No,Name\n1,A"), headers: auth,
    }));
    assert.equal(badCsv.status, 422);
    assert.deepEqual(badCsv.json.expected, ["Enrollment No", "Name", "Branch", "Batch"]);
  } finally {
    ctx.cleanup();
  }
});
