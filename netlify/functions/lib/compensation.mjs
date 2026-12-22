import { normalizeWhitespace } from "./normalize.mjs";

const UNKNOWN = Object.freeze({ min: null, max: null, period: "unknown" });

export const MISSING_COMPENSATION_TOKENS = new Set([
  "-",
  "--",
  "n/a",
  "na",
  "none",
  "null",
  "not found",
  "not stated",
  "unknown",
  "tbd",
  "undisclosed",
]);

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function isMissingCompensationToken(raw) {
  const clean = normalizeWhitespace(raw);
  if (clean === null) return true;
  return MISSING_COMPENSATION_TOKENS.has(clean.toLowerCase());
}

const CURRENCY = "(?:(?:rs\\.?|inr|₹)\\s*)?";
const NUM = "(\\d{1,3}(?:,\\d{2,3})*(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)";
const SEP = "(?:\\s*(?:-|–|—|\\bto\\b)\\s*)";

const ANNUAL_RANGE_RE = new RegExp(
  `^${CURRENCY}${NUM}(?:\\s*lpa)?${SEP}${CURRENCY}${NUM}\\s*lpa$`,
  "i"
);
const ANNUAL_SINGLE_RE = new RegExp(`^${CURRENCY}${NUM}\\s*lpa$`, "i");

const MONTH_UNIT = "(?:/\\s*|\\s+)(?:per\\s+month|month|mon|mo)";
const MONTHLY_TOKEN = `${CURRENCY}${NUM}\\s*(k)?`;
const MONTHLY_RANGE_RE = new RegExp(
  `^${MONTHLY_TOKEN}${SEP}${MONTHLY_TOKEN}\\s*${MONTH_UNIT}$`,
  "i"
);
const MONTHLY_SINGLE_RE = new RegExp(`^${MONTHLY_TOKEN}\\s*${MONTH_UNIT}$`, "i");

function parseNumber(str) {
  const n = Number(str.replace(/,/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function toAnnualLpaFromMonthly(numStr, hasK) {
  const n = parseNumber(numStr);
  if (n === null) return null;
  if (hasK) return (n * 1000 * 12) / 100000;
  if (n < 1000) return null;
  return (n * 12) / 100000;
}

export function parseCompensation(raw) {
  const clean = normalizeWhitespace(raw);
  if (clean === null) return { ...UNKNOWN };
  if (MISSING_COMPENSATION_TOKENS.has(clean.toLowerCase())) return { ...UNKNOWN };

  const aRange = clean.match(ANNUAL_RANGE_RE);
  if (aRange) {
    const a = parseNumber(aRange[1]);
    const b = parseNumber(aRange[2]);
    if (a === null || b === null || a > b) return { ...UNKNOWN };
    return { min: round2(a), max: round2(b), period: "annual" };
  }

  const aSingle = clean.match(ANNUAL_SINGLE_RE);
  if (aSingle) {
    const a = parseNumber(aSingle[1]);
    if (a === null) return { ...UNKNOWN };
    const r = round2(a);
    return { min: r, max: r, period: "annual" };
  }

  const mRange = clean.match(MONTHLY_RANGE_RE);
  if (mRange) {
    const a = toAnnualLpaFromMonthly(mRange[1], Boolean(mRange[2]));
    const b = toAnnualLpaFromMonthly(mRange[3], Boolean(mRange[4]));
    if (a === null || b === null || a > b) return { ...UNKNOWN };
    return { min: round2(a), max: round2(b), period: "monthly" };
  }

  const mSingle = clean.match(MONTHLY_SINGLE_RE);
  if (mSingle) {
    const a = toAnnualLpaFromMonthly(mSingle[1], Boolean(mSingle[2]));
    if (a === null) return { ...UNKNOWN };
    const r = round2(a);
    return { min: r, max: r, period: "monthly" };
  }

  return { ...UNKNOWN };
}
