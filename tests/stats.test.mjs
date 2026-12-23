import test from "node:test";
import assert from "node:assert/strict";
import { callApi, event, loginAdmin, makeTestDb, seedFixture } from "./helpers.mjs";
import { config as apiConfig } from "../netlify/functions/api.mjs";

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
    assert.ok(empty.json.charts);
    assert.ok(Array.isArray(empty.json.charts.over_time));
    assert.ok(Array.isArray(empty.json.charts.pay));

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

test("region config and cache headers follow public vs private policy", async () => {
  assert.deepEqual(apiConfig, { region: "sin" });
  const ctx = await makeTestDb();
  try {
    const pubRoutes = ["/meta", "/stats", "/students", "/students.csv", "/batches", "/companies", "/breakdown", "/charts", "/announcements"];
    for (const r of pubRoutes) {
      const res = await callApi(event("GET", r));
      assert.equal(res.status, 200, `${r} status`);
      assert.equal(res.headers["netlify-cdn-cache-control"], "public, durable, max-age=60, stale-while-revalidate=300", `${r} cdn cache`);
      assert.equal(res.headers["cache-control"], "public, max-age=0, must-revalidate", `${r} browser cache`);
      assert.equal(res.headers["cache-tag"], "placements", `${r} cache tag`);
    }

    const freshRes = await callApi(event("GET", "/stats", { query: { fresh: "1" } }));
    assert.equal(freshRes.headers["cache-control"], "no-store");
    assert.equal(freshRes.headers["cache-tag"], undefined);

    const health = await callApi(event("GET", "/health"));
    assert.equal(health.headers["cache-control"], "no-store");
    assert.equal(health.headers["cache-tag"], undefined);

    const token = await loginAdmin();
    const adminRoster = await callApi(event("GET", "/admin/roster", { headers: { authorization: `Bearer ${token}` } }));
    assert.equal(adminRoster.headers["cache-control"], "no-store");
    assert.equal(adminRoster.headers["cache-tag"], undefined);

    const agentUnauth = await callApi(event("GET", "/agent/whoami"));
    assert.equal(agentUnauth.status, 401);
    assert.equal(agentUnauth.headers["cache-control"], "no-store");
    assert.equal(agentUnauth.headers["cache-tag"], undefined);
  } finally {
    ctx.cleanup();
  }
});
