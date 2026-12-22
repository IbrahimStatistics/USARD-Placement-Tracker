import test from "node:test";
import assert from "node:assert/strict";
import { formatDash, formatDate, formatLpa, formatPercent } from "../public/js/format.js";

test("formats dates, dashes, LPA, and percentages", () => {
  assert.equal(formatDate("2026-01-14", 0), "14-01-2026");
  assert.equal(formatDate("2026-11-01", 1), "11-2026");
  assert.equal(formatDate(null), null);
  assert.match(formatDash(null), /—/);
  assert.equal(formatLpa(8), "8 LPA");
  assert.equal(formatLpa(4.25), "4.25 LPA");
  assert.equal(formatLpa(null), null);
  assert.equal(formatPercent(50), "50%");
  assert.equal(formatPercent(33.33), "33.33%");
});
