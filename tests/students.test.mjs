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
    assert.equal(all.json.total_students, 3);
    assert.equal(all.json.total_offers, 4);
    assert.equal(all.json.items[0].name, "Alice");
    assert.equal(all.json.items[0].company, "Beta");
    assert.equal(all.json.items[0].total_offers, 2);

    const byCo = await callApi(event("GET", "/students", { query: { company: "acme" } }));
    assert.equal(byCo.json.total, 2);
    assert.equal(byCo.json.total_students, 2);
    assert.equal(byCo.json.total_offers, 2);
    assert.equal(byCo.json.items.find((x) => x.name === "Alice").total_offers, 2);

    const multi = await callApi(event("GET", "/students", { query: { multi_only: "1" } }));
    assert.equal(multi.json.total, 1);
    assert.equal(multi.json.total_students, 1);
    assert.equal(multi.json.total_offers, 2);
    assert.equal(multi.json.items[0].name, "Alice");

    const none = await callApi(event("GET", "/students", { query: { q: "no-such-student-xyz" } }));
    assert.equal(none.json.total_students, 0);
    assert.equal(none.json.total_offers, 0);

    const coList = await callApi(event("GET", "/companies"));
    assert.equal(coList.status, 200);
    const acme = coList.json.items.find((c) => c.company === "Acme");
    assert.deepEqual(acme.roles, ["50%_Dev", "Tester"]);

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

test("students list returns distinct total_students and filtered total_offers alongside total", async () => {
  const ctx = await makeTestDb();
  try {
    await seedFixture(ctx.db, [
      { enrollment_no: "00119051721", name: "Multi", branch: "AI-ML", batch: "2023-27", company: "CoA", role: "R1", post_date: "2026-01-01" },
      { enrollment_no: "00119051721", name: "Multi", branch: "AI-ML", batch: "2023-27", company: "CoB", role: "R2", post_date: "2026-01-02" },
      { enrollment_no: "00119051721", name: "Multi", branch: "AI-ML", batch: "2023-27", company: "CoC", role: "R3", post_date: "2026-01-03" },
      { enrollment_no: "00219051722", name: "Solo", branch: "AI-DS", batch: "2022-26", company: "CoA", role: "R4", post_date: "2025-05-01" },
    ]);
    const unfiltered = await callApi(event("GET", "/students"));
    assert.equal(unfiltered.json.total_students, 2);
    assert.equal(unfiltered.json.total_offers, 4);

    const batchFiltered = await callApi(event("GET", "/students", { query: { batch: "2023-27" } }));
    assert.equal(batchFiltered.json.total_students, 1);
    assert.equal(batchFiltered.json.total_offers, 3);

    const companyFiltered = await callApi(event("GET", "/students", { query: { company: "CoA" } }));
    assert.equal(companyFiltered.json.total_students, 2);
    assert.equal(companyFiltered.json.total_offers, 2);

    const empty = await callApi(event("GET", "/students", { query: { q: "nobody-here" } }));
    assert.equal(empty.json.total_students, 0);
    assert.equal(empty.json.total_offers, 0);
  } finally {
    ctx.cleanup();
  }
});
