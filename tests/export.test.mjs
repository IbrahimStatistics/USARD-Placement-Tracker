import test from "node:test";
import assert from "node:assert/strict";
import { callApi, event, loginAdmin, makeTestDb, seedFixture } from "./helpers.mjs";

test("public and admin CSV exports enforce headers, BOM, escaping, auth, and 5000 cap", async () => {
  const ctx = await makeTestDb();
  try {
    await seedFixture(ctx.db, [
      { enrollment_no: "00119051721", name: 'Alice, "A"', branch: "AI-ML", batch: "2023-27", company: "Acme\nCorp", role: "Dev", compensation_raw: "6 LPA", comp_min_lpa: 6, comp_max_lpa: 6, comp_period: "annual", confidence: "High", offer_type: "Full-time", post_date: "2026-01-14" },
      { enrollment_no: "00119051721", name: 'Alice, "A"', branch: "AI-ML", batch: "2023-27", company: "Beta", role: "ML", compensation_raw: "8 LPA", comp_min_lpa: 8, comp_max_lpa: 8, comp_period: "annual", confidence: "High", offer_type: "PPO", post_date: "2026-02-01" },
    ]);

    const pub = await callApi(event("GET", "/students.csv"));
    assert.equal(pub.status, 200);
    assert.ok(pub.body.startsWith("\uFEFF"));
    assert.match(pub.headers["content-disposition"], /placement-students-\d{4}-\d{2}-\d{2}\.csv/);
    const lines = pub.body.slice(1).trimEnd().split("\r\n");
    assert.equal(lines.length, 2);
    assert.equal(lines[0], "enrollment_no,name,branch,batch,company,role,compensation_raw,comp_min_lpa,comp_max_lpa,comp_period,confidence,offer_type,post_date,total_offers,student_key");
    assert.ok(lines[1].includes('"Alice, ""A"""'));
    assert.ok(lines[1].includes("01-02-2026"));

    assert.equal((await callApi(event("GET", "/admin/placements.csv"))).status, 401);
    const token = await loginAdmin();
    const adm = await callApi(event("GET", "/admin/placements.csv", { headers: { authorization: `Bearer ${token}` } }));
    assert.equal(adm.status, 200);
    assert.ok(adm.body.startsWith("\uFEFF"));
    assert.match(adm.headers["content-disposition"], /placements-admin-\d{4}-\d{2}-\d{2}\.csv/);
    assert.ok(adm.body.includes('"Acme\nCorp"'));

    const bigBatch = Array.from({ length: 5001 }, (_, i) => ({
      sql: "INSERT INTO placements (enrollment_no, name, company) VALUES (?, ?, 'BigCo')",
      args: [String(20000000000 + i), `Bulk ${i}`],
    }));
    await ctx.db.batch(bigBatch, "write");
    const overCap = await callApi(event("GET", "/students.csv"));
    assert.equal(overCap.status, 422);
    assert.match(overCap.json.detail, /5002 rows match/);
  } finally {
    ctx.cleanup();
  }
});
