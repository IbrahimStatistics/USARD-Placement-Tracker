import test from "node:test";
import assert from "node:assert/strict";
import { callApi, event, loginAdmin, makeTestDb, seedFixture } from "./helpers.mjs";

test("stats counts, package policy, empty table, roster shares, and last_updated", async () => {
  const ctx = await makeTestDb();
  try {
    const empty = await callApi(event("GET", "/stats"));
    assert.equal(empty.status, 200);
    assert.equal(empty.json.total_offers, 0);
    assert.equal(empty.json.average_package, null);
    assert.equal(empty.json.verified_compensation_count, 0);
    assert.equal(empty.json.last_updated, null);
    assert.equal(empty.json.placement_share_available, false);

    await seedFixture(ctx.db, [
      { enrollment_no: "00119051721", name: "A", branch: "AI-ML", batch: "2023-27", company: "Co1", comp_min_lpa: 4, comp_max_lpa: 6, comp_period: "annual", needs_check: 0, post_date: "2026-01-01" },
      { enrollment_no: "00219051722", name: "B", branch: "AI-ML", batch: "2023-27", company: "Co1", comp_min_lpa: 8, comp_max_lpa: 12, comp_period: "annual", needs_check: 0, post_date: "2026-01-02" },
      { enrollment_no: null, name: "C", branch: "AI-DS", batch: "2023-27", company: "Co2", comp_min_lpa: 10, comp_max_lpa: 10, comp_period: "annual", needs_check: 0, post_date: "2026-01-03" },
      { enrollment_no: "00319051723", name: "D", branch: "IIoT", batch: "2023-27", company: "Co3", comp_min_lpa: 3, comp_max_lpa: 3, comp_period: "monthly", needs_check: 0 },
      { enrollment_no: "00419051724", name: "E", branch: "A&R", batch: "2023-27", company: "Co4", comp_min_lpa: 50, comp_max_lpa: 50, comp_period: "annual", needs_check: 1 },
    ]);

    const res = await callApi(event("GET", "/stats"));
    assert.equal(res.json.total_offers, 5);
    assert.equal(res.json.total_placed_students, 5);
    assert.equal(res.json.verified_compensation_count, 3);
    assert.equal(res.json.average_package, 8.33);
    assert.equal(res.json.median_package, 10);
    assert.equal(res.json.highest_package, 12);
    assert.equal(res.json.lowest_package, 4);
    assert.equal(res.json.placement_share_available, false);

    const token = await loginAdmin();
    await callApi(event("PUT", "/admin/roster", {
      headers: { authorization: `Bearer ${token}` },
      body: { rows: [{ batch: "2023-27", branch: "*", total_students: 10 }] },
    }));
    const withRoster = await callApi(event("GET", "/stats"));
    assert.equal(withRoster.json.placement_share_available, true);
    assert.equal(withRoster.json.placement_share_percentage, 50);

    const branchScoped = await callApi(event("GET", "/stats", { query: { branch: "AI-ML" } }));
    assert.equal(branchScoped.json.placement_share_available, false);

    const beforeTs = res.json.last_updated;
    const firstId = (await ctx.db.execute("SELECT MIN(id) AS id FROM placements")).rows[0].id;
    await new Promise((r) => setTimeout(r, 15));
    await callApi(event("PATCH", `/admin/placements/${firstId}`, {
      headers: { authorization: `Bearer ${token}` },
      body: { company: "Co1 Updated" },
    }));
    const afterStats = await callApi(event("GET", "/stats"));
    assert.notEqual(afterStats.json.last_updated, beforeTs);
  } finally {
    ctx.cleanup();
  }
});
