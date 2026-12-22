import test from "node:test";
import assert from "node:assert/strict";
import { callApi, event, makeTestDb, seedFixture } from "./helpers.mjs";

test("charts returns all five series with fixed pay bands and filters", async () => {
  const ctx = await makeTestDb();
  try {
    await seedFixture(ctx.db, [
      { enrollment_no: "00119051721", name: "A", branch: "AI-ML", batch: "2023-27", company: "Alpha", role: "Dev", comp_min_lpa: 3, comp_max_lpa: 3.5, comp_period: "annual", post_date: "2026-02-01" },
      { enrollment_no: "00219051722", name: "B", branch: "AI-ML", batch: "2023-27", company: "Alpha", role: null, comp_min_lpa: 12, comp_max_lpa: 15, comp_period: "annual", post_date: "2026-01-01" },
      { enrollment_no: "00319051723", name: "C", branch: "IIoT", batch: "2022-26", company: "Solo", role: "QA", comp_min_lpa: 3, comp_max_lpa: 3, comp_period: "monthly", post_date: "2025-12-01" },
    ]);

    const res = await callApi(event("GET", "/charts"));
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.over_time.map((x) => x.period), ["2025-12", "2026-01", "2026-02"]);
    assert.deepEqual(res.json.pay.map((b) => b.bucket), ["< 4", "4 to 6", "6 to 8", "8 to 12", "12 to 20", "20 +", "not stated"]);
    assert.equal(res.json.pay.reduce((a, b) => a + b.offers, 0), 3);
    assert.equal(res.json.pay[0].offers, 1);
    assert.equal(res.json.pay[4].offers, 1);
    assert.equal(res.json.pay[6].offers, 1);
    assert.deepEqual(res.json.repeat_recruiters, [{ company: "Alpha", offers: 2, batches: 1 }]);
    assert.ok(res.json.roles.some((r) => r.role === null && r.offers === 1));

    const filtered = await callApi(event("GET", "/charts", { query: { batch: "2023-27" } }));
    assert.equal(filtered.json.pay.reduce((a, b) => a + b.offers, 0), 2);
    assert.equal(filtered.json.over_time.length, 2);
  } finally {
    ctx.cleanup();
  }
});
