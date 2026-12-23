import test from "node:test";
import assert from "node:assert/strict";
import { OFFICIAL_2024_25, OFFICIAL_2025_26, OFFICIAL_REPORTS, officialAveragePackage, officialReportForBatch } from "../public/js/official-report.js";

test("both official reports are keyed to the batch that passed out in their session", () => {
  assert.equal(OFFICIAL_REPORTS.length, 2);
  assert.equal(officialReportForBatch("2021-25").session, "2024-25");
  assert.equal(officialReportForBatch("2022-26").session, "2025-26");
  assert.equal(officialReportForBatch("2023-27"), null);
  assert.equal(officialReportForBatch(""), null);
  assert.equal(officialReportForBatch(undefined), null);
});

test("2025-26 company rows match the report totals", () => {
  const companies = OFFICIAL_2025_26.companies;
  assert.equal(companies.length, 30);
  assert.equal(companies.reduce((acc, c) => acc + c.students, 0), OFFICIAL_2025_26.total_students);
  assert.equal(OFFICIAL_2025_26.total_students, 252);
});

test("2024-25 summary and branch table add up", () => {
  const report = OFFICIAL_2024_25;
  assert.equal(report.total_students, 501);
  assert.equal(report.participated_students, 251);
  assert.equal(report.placed_students, 115);
  assert.equal(report.branches.length, 4);
  assert.equal(report.branches.reduce((acc, b) => acc + b.students, 0), report.total_students);
  assert.equal(report.branches.reduce((acc, b) => acc + b.participated, 0), report.participated_students);
  assert.equal(report.branches.reduce((acc, b) => acc + b.placed, 0), report.placed_students);
  // 99 placement offers plus 11 PPOs is the 110 rows of the report's Table 4.
  assert.equal(report.offers + report.ppo, 110);
});

test("average package comes from a report only where one covers the batch", () => {
  const published = officialAveragePackage("2021-25");
  assert.equal(published.value, 6.11);
  assert.match(published.title, /2024-25 report/);

  const computed = officialAveragePackage("2022-26");
  assert.equal(computed.value, 6.66);
  assert.match(computed.note, /report figures/);

  assert.equal(officialAveragePackage("2023-27"), null);
  assert.equal(officialAveragePackage(""), null);
});

test("a branch average is official only where the report breaks it down", () => {
  assert.equal(officialAveragePackage("2021-25", "IIoT").value, 5.88);
  assert.equal(officialAveragePackage("2021-25", "A&R").value, 5.95);
  assert.match(officialAveragePackage("2021-25", "AI-DS").title, /AI & Data Science/);
  assert.match(officialAveragePackage("2021-25", "IIoT").note, /IIoT/);
  // The 2025-26 report publishes no branch figures, so a branch falls back to the site's rows.
  assert.equal(officialAveragePackage("2022-26", "IIoT"), null);
  assert.equal(officialAveragePackage("2021-25", "Unknown"), null);
});
