import test from "node:test";
import assert from "node:assert/strict";
import {
  escapeLike,
  normalizeEnrollmentDigits,
  normalizeEnrollmentNo,
  normalizeNullableField,
  normalizeWhitespace,
  parsePostDate,
} from "../netlify/functions/lib/normalize.mjs";

test("collapses whitespace and maps Not found to null", () => {
  assert.equal(normalizeWhitespace("  Aarav   Mehta\t "), "Aarav Mehta");
  assert.equal(normalizeWhitespace("   "), null);
  assert.equal(normalizeNullableField("Not found"), null);
  assert.equal(normalizeNullableField("  NOT   FOUND "), null);
  assert.equal(normalizeNullableField("AI-ML"), "AI-ML");
});

test("normalizes enrollment digits with 9/10-digit left padding", () => {
  assert.equal(normalizeEnrollmentNo(8119051723), "8119051723");
  assert.deepEqual(normalizeEnrollmentDigits(""), { value: null, warning: null, error: null });
  assert.deepEqual(normalizeEnrollmentDigits("Not found"), { value: null, warning: null, error: null });
  assert.deepEqual(normalizeEnrollmentDigits("08119051723"), { value: "08119051723", warning: null, error: null });

  const ten = normalizeEnrollmentDigits("8119051723");
  assert.equal(ten.value, "08119051723");
  assert.match(ten.warning, /8119051723.*08119051723/);
  assert.equal(ten.error, null);

  const nine = normalizeEnrollmentDigits("119051723");
  assert.equal(nine.value, "00119051723");
  assert.ok(nine.warning);
  assert.equal(nine.error, null);

  assert.ok(normalizeEnrollmentDigits("12345678").error);
  assert.ok(normalizeEnrollmentDigits("123456789012").error);
  assert.ok(normalizeEnrollmentDigits("0811905172A").error);
});

test("escapes LIKE wildcards", () => {
  assert.equal(escapeLike("50%_\\x"), "50\\%\\_\\\\x");
});

test("parses post dates strictly", () => {
  assert.deepEqual(parsePostDate("5-2-2026"), { date: "2026-02-05", approximate: 0, error: null });
  assert.deepEqual(parsePostDate("14-01-2026"), { date: "2026-01-14", approximate: 0, error: null });
  assert.deepEqual(parsePostDate("11-2026"), { date: "2026-11-01", approximate: 1, error: null });
  assert.deepEqual(parsePostDate(new Date(Date.UTC(2025, 4, 9))), { date: "2025-05-09", approximate: 0, error: null });
  assert.ok(parsePostDate("31-02-2025").error);
  assert.ok(parsePostDate("13-2025").error);
});
