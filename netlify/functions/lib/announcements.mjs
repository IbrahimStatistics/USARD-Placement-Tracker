import { queryAll, queryOne } from "./db.mjs";
import { HttpError, ValidationError, clampPagination } from "./http.mjs";
import { escapeLike, isValidBatch, normalizeBatch, normalizeFilter, normalizeWhitespace, parsePostDate } from "./normalize.mjs";

function mapRow(r) {
  return {
    id: Number(r.id),
    title: r.title,
    body: r.body,
    published_on: r.published_on,
    date_is_approximate: Number(r.date_is_approximate || 0),
    batch: r.batch ?? null,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

export async function listAnnouncements(db, query = {}, { includeSearch = false } = {}) {
  const { limit, offset } = clampPagination(query);
  const conds = [];
  const args = [];
  const batch = normalizeFilter(query.batch);
  if (batch) { conds.push("batch = ?"); args.push(batch); }
  if (includeSearch) {
    const q = normalizeFilter(query.q);
    if (q) {
      const like = `%${escapeLike(q.toLowerCase())}%`;
      conds.push("(lower(title) LIKE ? ESCAPE '\\' OR lower(body) LIKE ? ESCAPE '\\')");
      args.push(like, like);
    }
  }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const [countRow, rows] = await Promise.all([
    queryOne(db, `SELECT COUNT(*) AS total FROM announcements ${where}`, args),
    queryAll(
      db,
      `SELECT id, title, body, published_on, date_is_approximate, batch, created_at, updated_at
       FROM announcements ${where}
       ORDER BY published_on DESC, id DESC
       LIMIT ? OFFSET ?`,
      [...args, limit, offset]
    ),
  ]);
  return { items: rows.map(mapRow), total: Number(countRow?.total || 0), limit, offset };
}

function validateAnnouncement(input, { partial = false } = {}) {
  const allowed = new Set(["title", "body", "published_on", "date_is_approximate", "batch"]);
  const errors = [];
  const keys = Object.keys(input || {});
  if (partial && keys.length === 0) {
    throw new ValidationError([{ field: "body", message: "At least one field must be provided" }]);
  }
  for (const k of keys) {
    if (!allowed.has(k)) errors.push({ field: k, message: `Unknown field "${k}"` });
  }
  const out = {};
  if (!partial || "title" in input) {
    const title = normalizeWhitespace(input.title);
    if (!title) errors.push({ field: "title", message: "Title is required" });
    else out.title = title;
  }
  if (!partial || "body" in input) {
    const rawBody = input.body === null || input.body === undefined ? "" : String(input.body).trim();
    if (!rawBody) errors.push({ field: "body", message: "Body is required" });
    else out.body = rawBody;
  }
  if (!partial || "published_on" in input) {
    const res = parsePostDate(input.published_on, { allowIso: true });
    if (res.error) errors.push({ field: "published_on", message: res.error });
    else {
      out.published_on = res.date;
      if (res.approximate === 1) out.date_is_approximate = 1;
    }
  }
  if ("date_is_approximate" in input) {
    out.date_is_approximate = input.date_is_approximate ? 1 : 0;
  } else if (!partial && out.date_is_approximate === undefined) {
    out.date_is_approximate = 0;
  }
  if ("batch" in input) {
    const batch = normalizeBatch(input.batch);
    if (batch !== null && !isValidBatch(batch)) {
      errors.push({ field: "batch", message: `Batch "${batch}" must match YYYY-YY` });
    } else out.batch = batch;
  } else if (!partial) {
    out.batch = null;
  }
  if (errors.length > 0) throw new ValidationError(errors);
  return out;
}

export async function createAnnouncement(db, body) {
  const data = validateAnnouncement(body, { partial: false });
  const res = await db.execute({
    sql: `INSERT INTO announcements (title, body, published_on, date_is_approximate, batch, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
    args: [data.title, data.body, data.published_on, data.date_is_approximate, data.batch],
  });
  const row = await queryOne(db, "SELECT * FROM announcements WHERE id = ?", [Number(res.lastInsertRowid)]);
  return mapRow(row);
}

export async function updateAnnouncement(db, id, body) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId < 1) throw new HttpError(404, "Announcement not found");
  const existing = await queryOne(db, "SELECT id FROM announcements WHERE id = ?", [numId]);
  if (!existing) throw new HttpError(404, "Announcement not found");

  const data = validateAnnouncement(body, { partial: true });
  const cols = Object.keys(data);
  const sets = [...cols.map((c) => `${c} = ?`), "updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')"];
  await db.execute({
    sql: `UPDATE announcements SET ${sets.join(", ")} WHERE id = ?`,
    args: [...cols.map((c) => data[c]), numId],
  });
  const row = await queryOne(db, "SELECT * FROM announcements WHERE id = ?", [numId]);
  return mapRow(row);
}

export async function deleteAnnouncement(db, id) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId < 1) throw new HttpError(404, "Announcement not found");
  const res = await db.execute({ sql: "DELETE FROM announcements WHERE id = ?", args: [numId] });
  if (!res.rowsAffected) throw new HttpError(404, "Announcement not found");
}
