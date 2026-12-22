import test from "node:test";
import assert from "node:assert/strict";
import { donutChartSvg, horizontalBarsSvg, linearScale, lineChartSvg, niceMax } from "../public/js/charts/svg.js";

test("chart scales and SVG builders produce geometry and avoid NaN on empty series", () => {
  assert.equal(niceMax(0), 1);
  assert.equal(niceMax(7), 10);
  assert.equal(niceMax(23), 50);
  assert.equal(linearScale(5, 10, 200), 100);
  assert.equal(linearScale(5, 0, 200), 0);

  const emptyLine = lineChartSvg({ rows: [], periodKey: "period", valueKey: "offers", ariaLabel: "Empty" });
  assert.doesNotMatch(emptyLine, /NaN/);
  assert.match(emptyLine, /No data/);

  const line = lineChartSvg({
    rows: [{ period: "2026-01", offers: 5 }, { period: "2026-02", offers: 10 }],
    periodKey: "period",
    valueKey: "offers",
    ariaLabel: "Line",
  });
  assert.match(line, /<path class="chart-line" d="M/);
  assert.doesNotMatch(line, /NaN/);

  const bars = horizontalBarsSvg({
    rows: [{ role: "Dev", offers: 8 }, { role: null, offers: 2 }],
    labelKey: "role",
    valueKey: "offers",
    ariaLabel: "Bars",
  });
  assert.match(bars, /<rect class="chart-bar-accent"/);
  assert.match(bars, /Not stated/);
  assert.doesNotMatch(bars, /NaN/);

  const donut = donutChartSvg({
    rows: [{ branch: "AI-ML", offers: 10 }, { branch: "IIoT", offers: 5 }],
    labelKey: "branch",
    valueKey: "offers",
    ariaLabel: "Donut",
  });
  assert.match(donut, /stroke-dasharray=/);
  assert.doesNotMatch(donut, /NaN/);

  const emptyDonut = donutChartSvg({ rows: [], labelKey: "branch", valueKey: "offers", ariaLabel: "Empty" });
  assert.doesNotMatch(emptyDonut, /NaN/);
});
