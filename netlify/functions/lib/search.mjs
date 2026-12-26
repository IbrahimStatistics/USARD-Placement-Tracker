// Fuzzy-tolerant matching for the public student search.
//
// The search used to be a single SQL LIKE '%q%' per column, so it only found text that
// appeared verbatim and in order. These helpers keep the exact and prefix hits at the top
// and add close matches underneath: tokens in any order, partial words, and small typos
// (edit distance, transpositions count as one edit).
//
// Everything here is pure and dependency-free, so the API can score a few hundred rows in
// memory per request and the ranking rules can be tested without a database.

const MAX_QUERY_TOKENS = 8;

// Lower score = better match. A row's score is the average of its query tokens' best
// field scores, so exact and prefix hits always sort above substring and fuzzy ones.
const TIER_EXACT_FIELD = 0;
const TIER_EXACT_TOKEN = 0.15;
const TIER_PREFIX = 0.4;
const TIER_SUBSTRING = 0.7;
const TIER_FUZZY_BASE = 1.2;
const TIER_FUZZY_STEP = 0.35;

// Role matches are a weaker signal than a name or company match.
const FIELD_WEIGHTS = { name: 1, company: 1, role: 1.25 };

// Enrollment numbers stay exact-ish: digits only ever match as exact, prefix or substring.
const ENROLLMENT_EXACT = 0;
const ENROLLMENT_PREFIX = 0.2;
const ENROLLMENT_SUBSTRING = 0.5;
const MIN_ENROLLMENT_QUERY_DIGITS = 2;

export function normalizeSearchText(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function searchTokens(value) {
  const normalized = normalizeSearchText(value);
  if (!normalized) return [];
  return normalized.split(" ").filter(Boolean).slice(0, MAX_QUERY_TOKENS);
}

export function isNumericToken(token) {
  return /^[0-9]+$/.test(token);
}

// How many single-character edits a token may absorb. Short tokens get none: fuzzy
// matching on three letters matches almost everything.
export function maxEditDistanceFor(token) {
  const len = token.length;
  if (len < 4) return 0;
  if (len < 7) return 1;
  return 2;
}

// Optimal string alignment distance (Levenshtein plus adjacent transpositions) with an
// early exit once the distance is known to exceed `max`.
export function editDistance(a, b, max = Infinity) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prevPrev = null;
  let prev = new Array(b.length + 1);
  let curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, prevPrev[j - 2] + 1);
      }
      curr[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return max + 1;
    const recycled = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = recycled || new Array(b.length + 1);
  }
  return prev[b.length];
}

function scoreTokenAgainstTokens(token, fieldTokens, allowFuzzy) {
  let best = Infinity;
  for (const fieldToken of fieldTokens) {
    if (fieldToken === token) return TIER_EXACT_TOKEN;
    if (fieldToken.startsWith(token)) {
      if (TIER_PREFIX < best) best = TIER_PREFIX;
      continue;
    }
    if (fieldToken.includes(token)) {
      if (TIER_SUBSTRING < best) best = TIER_SUBSTRING;
      continue;
    }
    if (!allowFuzzy) continue;
    const max = maxEditDistanceFor(token);
    if (max === 0 || Math.abs(fieldToken.length - token.length) > max) continue;
    const distance = editDistance(token, fieldToken, max);
    if (distance > 0 && distance <= max) {
      const score = TIER_FUZZY_BASE + (distance - 1) * TIER_FUZZY_STEP;
      if (score < best) best = score;
    }
  }
  return best;
}

function scoreTokenAgainstEnrollment(token, enrollmentDigits) {
  if (!enrollmentDigits || !isNumericToken(token) || token.length < MIN_ENROLLMENT_QUERY_DIGITS) {
    return Infinity;
  }
  if (enrollmentDigits === token) return ENROLLMENT_EXACT;
  if (enrollmentDigits.startsWith(token)) return ENROLLMENT_PREFIX;
  if (enrollmentDigits.includes(token)) return ENROLLMENT_SUBSTRING;
  return Infinity;
}

// Returns a relevance score for one placement row, or null when the query does not match.
export function scoreRow(row, query) {
  const queryText = normalizeSearchText(query);
  if (!queryText) return null;

  const name = normalizeSearchText(row.name);
  const company = normalizeSearchText(row.company);
  const role = normalizeSearchText(row.role);
  const enrollment = normalizeSearchText(row.enrollment_no).replace(/ /g, "");

  // A query that is the whole name or company is the best possible hit.
  if (queryText === name || queryText === company) return TIER_EXACT_FIELD;
  if (enrollment && queryText.replace(/ /g, "") === enrollment) return TIER_EXACT_FIELD;

  const tokens = searchTokens(queryText);
  if (tokens.length === 0) return null;

  const fields = [
    { tokens: name ? name.split(" ") : [], weight: FIELD_WEIGHTS.name },
    { tokens: company ? company.split(" ") : [], weight: FIELD_WEIGHTS.company },
    { tokens: role ? role.split(" ") : [], weight: FIELD_WEIGHTS.role },
  ];

  let total = 0;
  for (const token of tokens) {
    let best = scoreTokenAgainstEnrollment(token, enrollment);
    for (const field of fields) {
      const score = scoreTokenAgainstTokens(token, field.tokens, !isNumericToken(token));
      if (score < Infinity) {
        const weighted = score * field.weight;
        if (weighted < best) best = weighted;
      }
    }
    // Every token has to match something, otherwise the row is not a hit.
    if (best === Infinity) return null;
    total += best;
  }
  return total / tokens.length;
}

function rowKey(row) {
  if (row.student_key !== undefined && row.student_key !== null) return row.student_key;
  if (row.enrollment_no) return `enr:${row.enrollment_no}`;
  return `name:${normalizeSearchText(row.name)}`;
}

function rowRank(row) {
  const rn = Number(row.rn);
  return Number.isFinite(rn) ? rn : 1;
}

// Filters and ranks placement rows for a search query. Expects rows already ordered by the
// caller's sort; ties keep that order (Array#sort is stable), so the chosen sort column
// still breaks relevance ties.
//
// One row is returned per student: the latest offer among the rows that matched, which is
// the same row the old LIKE filter would have shown. total_offers counts every matched
// placement row, matching the pre-existing counts.
export function rankStudentRows(rows, query) {
  const scored = [];
  for (const row of rows) {
    const score = scoreRow(row, query);
    if (score === null) continue;
    scored.push({ row, score });
  }

  const bestByStudent = new Map();
  for (const item of scored) {
    const key = rowKey(item.row);
    const current = bestByStudent.get(key);
    if (!current || rowRank(item.row) < rowRank(current.row)) {
      bestByStudent.set(key, item);
    }
  }

  const chosen = Array.from(bestByStudent.values());
  chosen.sort((a, b) => a.score - b.score);

  return {
    rows: chosen.map((item) => item.row),
    totalStudents: chosen.length,
    totalOffers: scored.length,
  };
}
