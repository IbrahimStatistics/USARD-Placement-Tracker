import test from "node:test";
import assert from "node:assert/strict";
import { formatDash, formatDate, formatLpa, formatPercent, formatRelativeAge } from "../public/js/format.js";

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
  const now = Date.UTC(2026, 11, 23);
  assert.equal(formatRelativeAge("2026-12-23", 0, now), "Today");
  assert.equal(formatRelativeAge("2026-12-22", 0, now), "1 day ago");
  assert.equal(formatRelativeAge("2026-12-21", 0, now), "2 days ago");
  assert.equal(formatRelativeAge("2026-12-02", 0, now), "3 weeks ago");
  assert.equal(formatRelativeAge("2026-10-01", 1, now), "2 months ago");
});
