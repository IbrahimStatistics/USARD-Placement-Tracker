import test from "node:test";
import assert from "node:assert/strict";
import { callApi, event, makeTestDb, seedFixture } from "./helpers.mjs";

test("students list grouping, filters, escaped search, sorts, paging, and student detail", async () => {
  const ctx = await makeTestDb();
  try {
    await seedFixture(ctx.db, [
      { enrollment_no: "00119051721", name: "Alice", branch: "AI-ML", batch: "2023-27", company: "Acme", role: "50%_Dev", comp_min_lpa: 8, comp_max_lpa: 10, comp_period: "annual", post_date: "2026-01-10", offer_type: "Full-time" },
      { enrollment_no: "00119051721", name: "Alice", branch: "AI-ML", batch: "2023-27", company: "Beta", role: "ML", comp_min_lpa: 6, comp_max_lpa: 6, comp_period: "annual", post_date: "2026-01-10", offer_type: "Internship" },
      { enrollment_no: null, name: "Nistha Jha", branch: "AI-DS", batch: "2022-26", company: "Gamma", role: null, post_date: null, offer_type: "Full-time" },
      { enrollment_no: "00219051722", name: "Bob", branch: "IIoT", batch: "2022-26", company: "Acme", role: "Tester", comp_min_lpa: 4, comp_max_lpa: 5, comp_period: "annual", post_date: "2025-12-01", offer_type: "Full-time" },
    ]);

    const all = await callApi(event("GET", "/students", { query: { sort: "name", dir: "asc" } }));
    assert.equal(all.status, 200);
    assert.equal(all.json.total, 3);
    assert.equal(all.json.items[0].name, "Alice");
    assert.equal(all.json.items[0].company, "Beta");
    assert.equal(all.json.items[0].total_offers, 2);

    const byCo = await callApi(event("GET", "/students", { query: { company: "acme" } }));
    assert.equal(byCo.json.total, 2);
    assert.equal(byCo.json.items.find((x) => x.name === "Alice").total_offers, 2);

    const multi = await callApi(event("GET", "/students", { query: { multi_only: "1" } }));
    assert.equal(multi.json.total, 1);
    assert.equal(multi.json.items[0].name, "Alice");

    const esc = await callApi(event("GET", "/students", { query: { q: "50%_" } }));
    assert.equal(esc.json.total, 1);
    assert.equal(esc.json.items[0].name, "Alice");

    const nullSort = await callApi(event("GET", "/students", { query: { sort: "post_date", dir: "asc" } }));
    assert.equal(nullSort.json.items[2].name, "Nistha Jha");

    const badLimit = await callApi(event("GET", "/students", { query: { limit: "101" } }));
    assert.equal(badLimit.status, 422);

    const detailEnr = await callApi(event("GET", "/student", { query: { key: "enr:00119051721" } }));
    assert.equal(detailEnr.status, 200);
    assert.equal(detailEnr.json.offers.length, 2);

    const detailName = await callApi(event("GET", "/student", { query: { key: "name:  NISTHA JHA " } }));
    assert.equal(detailName.status, 200);
    assert.equal(detailName.json.name, "Nistha Jha");

    assert.equal((await callApi(event("GET", "/student", { query: { key: "enr:99999999999" } }))).status, 404);
    assert.equal((await callApi(event("GET", "/student", { query: { key: "badkey" } }))).status, 404);
    assert.equal((await callApi(event("GET", "/student/enr:00119051721"))).status, 404);
  } finally {
    ctx.cleanup();
  }
});
