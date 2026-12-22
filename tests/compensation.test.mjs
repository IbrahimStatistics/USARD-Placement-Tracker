import test from "node:test";
import assert from "node:assert/strict";
import { parseCompensation, isMissingCompensationToken } from "../netlify/functions/lib/compensation.mjs";

test("parses annual LPA single values and ranges", () => {
  assert.deepEqual(parseCompensation("4.25 LPA"), { min: 4.25, max: 4.25, period: "annual" });
  assert.deepEqual(parseCompensation("8 LPA"), { min: 8, max: 8, period: "annual" });
  assert.deepEqual(parseCompensation("4.25 - 5.75 LPA"), { min: 4.25, max: 5.75, period: "annual" });
  assert.deepEqual(parseCompensation("4.25 LPA - 5.75 LPA"), { min: 4.25, max: 5.75, period: "annual" });
  assert.deepEqual(parseCompensation("3.0 – 3.6 lpa"), { min: 3, max: 3.6, period: "annual" });
  assert.deepEqual(parseCompensation("4 to 6 LPA"), { min: 4, max: 6, period: "annual" });
  assert.deepEqual(parseCompensation("Rs. 6.5 LPA"), { min: 6.5, max: 6.5, period: "annual" });
  assert.deepEqual(parseCompensation("INR 7.5 - 9.0 LPA"), { min: 7.5, max: 9, period: "annual" });
  assert.deepEqual(parseCompensation("₹12 LPA"), { min: 12, max: 12, period: "annual" });
  assert.deepEqual(parseCompensation("  4.5   LPA  "), { min: 4.5, max: 4.5, period: "annual" });
});

test("parses monthly stipends and annualizes to LPA", () => {
  assert.deepEqual(parseCompensation("25K / month"), { min: 3, max: 3, period: "monthly" });
  assert.deepEqual(parseCompensation("3K - 21K / month"), { min: 0.36, max: 2.52, period: "monthly" });
  assert.deepEqual(parseCompensation("25,000 / month"), { min: 3, max: 3, period: "monthly" });
  assert.deepEqual(parseCompensation("Rs 25,000 - 30,000 / month"), { min: 3, max: 3.6, period: "monthly" });
  assert.deepEqual(parseCompensation("25k per month"), { min: 3, max: 3, period: "monthly" });
  assert.deepEqual(parseCompensation("15,000 / mo"), { min: 1.8, max: 1.8, period: "monthly" });
  assert.deepEqual(parseCompensation("20K / mon"), { min: 2.4, max: 2.4, period: "monthly" });
});

test("refuses missing tokens, inverted ranges, and bare monthly values", () => {
  const refused = [
    null, undefined, "", "   ", "-", "--", "n/a", "NA", "none", "null",
    "Not found", "Not stated", "unknown", "TBD", "undisclosed",
    "25 / month", "500 / month", "6 - 4 LPA", "30K - 20K / month",
    "competitive salary", "25K",
  ];
  for (const raw of refused) {
    assert.deepEqual(parseCompensation(raw), { min: null, max: null, period: "unknown" }, `Expected refusal for ${JSON.stringify(raw)}`);
  }
  assert.equal(isMissingCompensationToken("Not stated"), true);
  assert.equal(isMissingCompensationToken("TBD"), true);
  assert.equal(isMissingCompensationToken("competitive"), false);
});
