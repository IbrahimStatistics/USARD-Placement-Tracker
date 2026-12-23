import test from "node:test";
import assert from "node:assert/strict";
import { callApi, event, makeTestDb, seedFixture } from "./helpers.mjs";

test("placement timeline groups by date, newest first, and counts distinct students", async () => {
  const ctx = await makeTestDb();
  try {
    const empty = await callApi(event("GET", "/timeline"));
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.json.groups, []);
    assert.deepEqual(empty.json.totals, { companies: 0, offers: 0, students: 0 });

    await seedFixture(ctx.db, [
      { enrollment_no: "00000000001", name: "Aman Kumar", branch: "IIoT", batch: "2023-27", company: "Fujitec", post_date: "2026-12-22" },
      { enrollment_no: "00000000002", name: "Ansh Kumar", branch: "IIoT", batch: "2023-27", company: "Fujitec", post_date: "2026-12-22" },
      { enrollment_no: null, name: "Zara Khan", branch: "AI-ML", batch: "2023-27", company: "Acme", post_date: "2026-12-22" },
      { enrollment_no: "00000000001", name: "Aman Kumar", branch: "IIoT", batch: "2023-27", company: "Fujitec", post_date: "2026-12-22", role: "Second role" },
      { enrollment_no: "00000000001", name: "Aman Kumar", branch: "IIoT", batch: "2023-27", company: "BigCo", post_date: "2026-12-01", date_is_approximate: 1 },
      { enrollment_no: "00000000001", name: "Aman Kumar", branch: "IIoT", batch: "2023-27", company: "Fujitec", post_date: "2026-11-15" },
    ]);

    const res = await callApi(event("GET", "/timeline"));
    assert.equal(res.status, 200);

    const dates = res.json.groups.map((g) => g.date);
    assert.deepEqual(dates, ["2026-12-22", "2026-12-01", "2026-11-15"]);
    assert.equal(res.json.groups[1].is_approximate, 1);
    assert.equal(res.json.groups[0].is_approximate, 0);

    const [fujitec, acme] = res.json.groups[0].drives;
    assert.equal(fujitec.company, "Fujitec");
    assert.equal(fujitec.students_count, 2, "two offers for the same student at one company count once");
    assert.deepEqual(fujitec.branches, ["IIoT"]);
    assert.equal(fujitec.students.length, 2);
    assert.equal(acme.company, "Acme");
    assert.equal(acme.students_count, 1);
    assert.equal(acme.students[0].student_key, "name:zara khan");

    assert.deepEqual(res.json.totals, { companies: 3, offers: 6, students: 3 });

    const headers = res.headers || {};
    assert.match(String(headers["cache-control"] || ""), /public/);
  } finally {
    ctx.cleanup();
  }
});
