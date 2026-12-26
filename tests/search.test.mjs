import test from "node:test";
import assert from "node:assert/strict";

import {
  editDistance,
  maxEditDistanceFor,
  normalizeSearchText,
  rankStudentRows,
  scoreRow,
} from "../netlify/functions/lib/search.mjs";

function row(overrides) {
  return {
    student_key: "enr:1",
    enrollment_no: "11219051724",
    name: "Kartik Vashishtha",
    branch: "IIoT",
    batch: "2023-27",
    company: "DeltaX",
    role: "Associate Product Engineer",
    total_offers: 1,
    placement_id: 1,
    rn: 1,
    ...overrides,
  };
}

test("normalizeSearchText folds case, punctuation and accents", () => {
  assert.equal(normalizeSearchText("  Kartik  Vashishtha "), "kartik vashishtha");
  assert.equal(normalizeSearchText("Ernst & Young"), "ernst young");
  assert.equal(normalizeSearchText("José"), "jose");
  assert.equal(normalizeSearchText(null), "");
});

test("editDistance counts a transposition as one edit", () => {
  assert.equal(editDistance("vashishta", "vashishtha"), 1);
  assert.equal(editDistance("accentrue", "accenture"), 1);
  assert.equal(editDistance("accentur", "accenture"), 1);
  assert.equal(editDistance("infosys", "infosys"), 0);
  assert.equal(editDistance("tcs", "tca"), 1);
});

test("maxEditDistanceFor refuses fuzzy matching on short tokens", () => {
  assert.equal(maxEditDistanceFor("tcs"), 0);
  assert.equal(maxEditDistanceFor("ey"), 0);
  assert.equal(maxEditDistanceFor("tcsx"), 1);
  assert.equal(maxEditDistanceFor("vashishta"), 2);
});

test("a small typo in a surname still matches", () => {
  assert.notEqual(scoreRow(row({ name: "Kartik Vashishtha" }), "vashishta"), null);
  assert.notEqual(scoreRow(row({ name: "Kartik Vashishtha" }), "kartik vashishta"), null);
});

test("a small typo or transposition in a company still matches", () => {
  const accenture = row({ name: "Saurav Bhardwaj", company: "Accenture" });
  assert.notEqual(scoreRow(accenture, "accentur"), null);
  assert.notEqual(scoreRow(accenture, "accentrue"), null);
  assert.notEqual(scoreRow(accenture, "accenturre"), null);
});

test("word order does not matter", () => {
  const target = row({ name: "Kartik Vashishtha" });
  assert.notEqual(scoreRow(target, "vashishtha kartik"), null);
  assert.notEqual(scoreRow(target, "kartik vashishtha"), null);
});

test("a partial surname or first name matches", () => {
  const target = row({ name: "Kartik Vashishtha" });
  assert.notEqual(scoreRow(target, "vashis"), null);
  assert.notEqual(scoreRow(target, "kart"), null);
});

test("enrollment numbers match exactly or partially, never fuzzily", () => {
  const target = row({ enrollment_no: "11219051724" });
  assert.equal(scoreRow(target, "11219051724"), 0);
  assert.notEqual(scoreRow(target, "1121905"), null);
  assert.notEqual(scoreRow(target, "9051724"), null);
  // One digit off is not an enrollment hit; a partial number is.
  assert.equal(scoreRow(target, "11219051725"), null);
});

test("short tokens do not fuzzy match", () => {
  const target = row({ company: "TCS", name: "Aman Kumar" });
  assert.equal(scoreRow(target, "tca"), null);
  assert.notEqual(scoreRow(target, "tc"), null);
});

test("role matches still work and rank below name and company matches", () => {
  const byRole = row({ student_key: "enr:2", name: "Aman Kumar", company: "Winsol", role: "AI Analyst" });
  const byCompany = row({ student_key: "enr:3", name: "Nishtha Malhotra", company: "Analyst Corp", role: null });
  const roleScore = scoreRow(byRole, "analyst");
  const companyScore = scoreRow(byCompany, "analyst");
  assert.notEqual(roleScore, null);
  assert.notEqual(companyScore, null);
  assert.ok(companyScore < roleScore);
});

test("every token must match, so unrelated queries return nothing", () => {
  const target = row({});
  assert.equal(scoreRow(target, "zzzz"), null);
  assert.equal(scoreRow(target, "kartik infosys"), null);
});

test("exact and prefix hits score better than substring and fuzzy hits", () => {
  const query = "vashishta";
  const exact = scoreRow(row({ name: "Vashishta" }), query);
  const prefix = scoreRow(row({ name: "Vashishta Rao" }), "vashis");
  const substring = scoreRow(row({ name: "Kartik Vashishtha" }), "shisht");
  const fuzzy = scoreRow(row({ name: "Kartik Vashishtha" }), query);
  assert.ok(exact < prefix);
  assert.ok(prefix < substring);
  assert.ok(substring < fuzzy);
});

test("rankStudentRows orders by relevance and keeps the caller's order on ties", () => {
  const rows = [
    row({ student_key: "enr:1", name: "Kartik Vashishtha", company: "DeltaX", rn: 1, placement_id: 3 }),
    row({ student_key: "enr:2", name: "Vashishta Rao", company: "Infosys", rn: 1, placement_id: 2 }),
    row({ student_key: "enr:3", name: "Aman Kumar", company: "Winsol", rn: 1, placement_id: 1 }),
  ];
  const result = rankStudentRows(rows, "vashishta");
  assert.deepEqual(result.rows.map((r) => r.student_key), ["enr:2", "enr:1"]);
  assert.equal(result.totalStudents, 2);
  assert.equal(result.totalOffers, 2);
});

test("rankStudentRows keeps one row per student and counts every matched offer", () => {
  const rows = [
    row({ student_key: "enr:1", company: "DeltaX", post_date: "2026-12-25", rn: 1, placement_id: 9 }),
    row({ student_key: "enr:1", company: "DeltaX Labs", post_date: "2026-11-02", rn: 2, placement_id: 4 }),
    row({ student_key: "enr:1", company: "Infosys", post_date: "2026-10-01", rn: 3, placement_id: 1 }),
  ];
  const result = rankStudentRows(rows, "deltax");
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].rn, 1);
  assert.equal(result.totalStudents, 1);
  assert.equal(result.totalOffers, 2);
});

test("rankStudentRows returns nothing for an empty query", () => {
  const result = rankStudentRows([row({})], "   ");
  assert.deepEqual(result.rows, []);
  assert.equal(result.totalStudents, 0);
  assert.equal(result.totalOffers, 0);
});
