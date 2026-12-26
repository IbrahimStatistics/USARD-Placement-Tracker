import crypto from "node:crypto";
import { queryAll, queryOne } from "./db.mjs";
import { HttpError, ValidationError, clampPagination, getHeader, getRawBodyBuffer } from "./http.mjs";
import { normalizeFilter, normalizeWhitespace } from "./normalize.mjs";
import { importJsonRows, importWorkbookBuffer } from "./import.mjs";
import { loadRosterIndex } from "./studentsRoster.mjs";

const MAX_AGENT_BODY_BYTES = 1024 * 1024;
const MAX_AGENT_ROWS = 500;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_CALLS = 60;
const TOKEN_RATE = new Map();
const FORBIDDEN_FIELDS = new Set(["action", "operation", "update", "delete", "roster", "announcements", "migrate"]);

function hashToken(raw) {
  return crypto.createHash("sha256").update(String(raw), "utf8").digest("hex");
}

function nowIso() {
  return new Date().toISOString();
}

function shortId(prefix, bytes = 10) {
  return `${prefix}_${crypto.randomBytes(bytes).toString("hex")}`;
}

export function resetAgentRateLimit() {
  TOKEN_RATE.clear();
}

function enforceTokenRateLimit(tokenId) {
  const now = Date.now();
  const list = (TOKEN_RATE.get(tokenId) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (list.length >= RATE_MAX_CALLS) {
    const retryAfter = Math.max(1, Math.ceil((list[0] + RATE_WINDOW_MS - now) / 1000));
    throw new HttpError(429, "Rate limit exceeded (60 calls per minute)", { "retry-after": String(retryAfter) });
  }
  list.push(now);
  TOKEN_RATE.set(tokenId, list);
}

export async function requireAgentToken(db, event) {
  const auth = getHeader(event, "authorization");
  if (!auth || typeof auth !== "string") throw new HttpError(401, "Unauthorized", { "www-authenticate": "Bearer" });
  const m = auth.match(/^Bearer (\S+)$/);
  const provided = m ? m[1] : "";
  if (!provided || !provided.startsWith("usr_") || provided.length < 20) {
    throw new HttpError(401, "Unauthorized", { "www-authenticate": "Bearer" });
  }
  const digestHex = hashToken(provided);
  const row = await queryOne(
    db,
    "SELECT id, label, token_prefix, token_hash, scope, created_at, last_used_at, revoked_at FROM agent_tokens WHERE token_hash = ?",
    [digestHex]
  );
  if (!row || !row.token_hash) throw new HttpError(401, "Unauthorized", { "www-authenticate": "Bearer" });
  const got = Buffer.from(digestHex, "hex");
  const expected = Buffer.from(String(row.token_hash), "hex");
  if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected) || row.revoked_at) {
    throw new HttpError(401, "Unauthorized", { "www-authenticate": "Bearer" });
  }
  enforceTokenRateLimit(row.id);
  return row;
}

export async function touchAgentToken(db, tokenId) {
  const ts = nowIso();
  await db.execute({ sql: "UPDATE agent_tokens SET last_used_at = ? WHERE id = ?", args: [ts, tokenId] });
  return ts;
}

export async function agentWhoami(db, event) {
  const tok = await requireAgentToken(db, event);
  const lastUsed = await touchAgentToken(db, tok.id);
  return {
    token_label: tok.label,
    scope: tok.scope,
    created_at: tok.created_at,
    last_used_at: lastUsed,
  };
}

function formatAgentMessages(list) {
  return (list || []).map((x) => ({
    row: x.row,
    field: x.column || x.field || "row",
    message: x.message,
  }));
}

async function writeImportLog(db, { batchId, mode, source, note, via, tokenId, tokenLabel, totalRows, validRows, invalidRows, duplicateRows, insertedRows, errors, warnings }) {
  const id = shortId("agl", 10);
  const ts = nowIso();
  const payload = JSON.stringify({ errors: errors || [], warnings: warnings || [] });
  await db.execute({
    sql: `INSERT INTO agent_import_log (id, batch_id, ts, mode, source, note, via, token_id, token_label, total_rows, valid_rows, invalid_rows, duplicate_rows, inserted_rows, errors_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [id, batchId, ts, mode, source, note || null, via, tokenId || null, tokenLabel, totalRows, validRows, invalidRows, duplicateRows, insertedRows, payload],
  });
}

function validateEnvelope(body) {
  for (const k of Object.keys(body || {})) {
    if (FORBIDDEN_FIELDS.has(k)) throw new HttpError(403, "Scope does not allow this");
  }
  const mode = body.mode;
  if (mode !== "dry_run" && mode !== "commit") {
    throw new ValidationError([{ field: "mode", message: 'mode must be "dry_run" or "commit"' }]);
  }
  const source = normalizeWhitespace(body.source);
  if (!source) {
    throw new ValidationError([{ field: "source", message: "source is required and cannot be empty" }]);
  }
  const rawNote = body.note === undefined || body.note === null ? null : String(body.note).trim();
  if (rawNote && rawNote.length > 500) {
    throw new ValidationError([{ field: "note", message: "note must be 500 characters or fewer" }]);
  }
  return { mode, source, note: rawNote || null };
}

export async function runJsonImport(db, { event, body, via, token }) {
  if (event) {
    const rawBuf = getRawBodyBuffer(event);
    if (rawBuf.length > MAX_AGENT_BODY_BYTES) throw new HttpError(413, "Request body exceeds the 1 MB limit");
  }
  const { mode, source, note } = validateEnvelope(body);
  if (!Array.isArray(body.rows) || body.rows.length === 0) {
    throw new ValidationError([{ field: "rows", message: "rows must contain between 1 and 500 entries" }]);
  }
  if (body.rows.length > MAX_AGENT_ROWS) {
    throw new ValidationError([{ field: "rows", message: `Too many rows (${body.rows.length}). Split the batch to 500 rows or fewer.` }]);
  }

  const batchId = shortId("agb", 10);
  const dryRun = mode === "dry_run";
  let report;
  try {
    report = await importJsonRows({ db, rows: body.rows, dryRun });
  } catch (err) {
    if (err instanceof ValidationError && err.extra?.total_rows !== undefined) {
      const r = err.extra;
      const errs = formatAgentMessages(r.errors);
      const warns = formatAgentMessages(r.warnings);
      await writeImportLog(db, {
        batchId, mode, source, note, via,
        tokenId: token?.id || null, tokenLabel: token ? token.label : "admin (web)",
        totalRows: r.total_rows, validRows: r.valid_rows, invalidRows: r.invalid_rows,
        duplicateRows: r.duplicate_rows, insertedRows: 0, errors: errs, warnings: warns,
      });
      if (token) await touchAgentToken(db, token.id);
      throw new ValidationError(errs.map((e) => ({ field: e.field, message: `Row ${e.row}: ${e.message}` })), err.detail, {
        batch_id: batchId, mode, total_rows: r.total_rows, valid_rows: r.valid_rows,
        invalid_rows: r.invalid_rows, duplicate_rows: r.duplicate_rows,
        insertable_rows: r.insertable_rows, inserted_rows: 0,
        total_errors: r.total_errors, errors: errs, warnings: warns,
      });
    }
    throw err;
  }

  const errs = formatAgentMessages(report.errors);
  const warns = formatAgentMessages(report.warnings);
  await writeImportLog(db, {
    batchId, mode, source, note, via,
    tokenId: token?.id || null, tokenLabel: token ? token.label : "admin (web)",
    totalRows: report.total_rows, validRows: report.valid_rows, invalidRows: report.invalid_rows,
    duplicateRows: report.duplicate_rows, insertedRows: report.inserted_rows, errors: errs, warnings: warns,
  });
  if (token) await touchAgentToken(db, token.id);

  return {
    batch_id: batchId,
    mode,
    total_rows: report.total_rows,
    valid_rows: report.valid_rows,
    invalid_rows: report.invalid_rows,
    duplicate_rows: report.duplicate_rows,
    insertable_rows: report.insertable_rows,
    inserted_rows: report.inserted_rows,
    total_errors: report.total_errors,
    errors: errs,
    warnings: warns,
  };
}

export async function runWebWorkbookImport(db, { buffer, filename, mode, source, note }) {
  const env = validateEnvelope({ mode, source, note });
  const batchId = shortId("agb", 10);
  const dryRun = env.mode === "dry_run";
  let report;
  try {
    const rosterIndex = await loadRosterIndex(db);
    report = await importWorkbookBuffer({
      db, buffer, filename, dryRun, duplicatesMode: "skip",
      rosterIndex: rosterIndex.total > 0 ? rosterIndex : null,
    });
  } catch (err) {
    if (err instanceof ValidationError && err.extra?.total_rows !== undefined) {
      const r = err.extra;
      const errs = formatAgentMessages(r.errors);
      const warns = formatAgentMessages(r.warnings);
      await writeImportLog(db, {
        batchId, mode: env.mode, source: env.source, note: env.note, via: "web",
        tokenId: null, tokenLabel: "admin (web)",
        totalRows: r.total_rows, validRows: r.valid_rows, invalidRows: r.invalid_rows,
        duplicateRows: r.duplicate_rows, insertedRows: 0, errors: errs, warnings: warns,
      });
      throw new ValidationError(errs.map((e) => ({ field: e.field, message: `Row ${e.row}: ${e.message}` })), err.detail, {
        batch_id: batchId, mode: env.mode, total_rows: r.total_rows, valid_rows: r.valid_rows,
        invalid_rows: r.invalid_rows, duplicate_rows: r.duplicate_rows,
        insertable_rows: r.insertable_rows, inserted_rows: 0,
        total_errors: r.total_errors, errors: errs, warnings: warns,
      });
    }
    throw err;
  }
  const errs = formatAgentMessages(report.errors);
  const warns = formatAgentMessages(report.warnings);
  await writeImportLog(db, {
    batchId, mode: env.mode, source: env.source, note: env.note, via: "web",
    tokenId: null, tokenLabel: "admin (web)",
    totalRows: report.total_rows, validRows: report.valid_rows, invalidRows: report.invalid_rows,
    duplicateRows: report.duplicate_rows, insertedRows: report.inserted_rows, errors: errs, warnings: warns,
  });
  return {
    batch_id: batchId, mode: env.mode, total_rows: report.total_rows, valid_rows: report.valid_rows,
    invalid_rows: report.invalid_rows, duplicate_rows: report.duplicate_rows,
    insertable_rows: report.insertable_rows, inserted_rows: report.inserted_rows,
    total_errors: report.total_errors, errors: errs, warnings: warns,
  };
}

export async function listAgentTokens(db) {
  const rows = await queryAll(
    db,
    "SELECT id, label, token_prefix, scope, created_at, last_used_at, revoked_at FROM agent_tokens ORDER BY created_at DESC"
  );
  return { items: rows };
}

export async function createAgentToken(db, body) {
  const label = normalizeWhitespace(body?.label);
  if (!label) throw new ValidationError([{ field: "label", message: "Label is required" }]);
  if (label.length > 60) throw new ValidationError([{ field: "label", message: "Label must be 60 characters or fewer" }]);
  const fullToken = `usr_${crypto.randomBytes(32).toString("base64url")}`;
  const id = shortId("agt", 8);
  const prefix = fullToken.slice(0, 8);
  const digest = hashToken(fullToken);
  const createdAt = nowIso();
  await db.execute({
    sql: "INSERT INTO agent_tokens (id, label, token_prefix, token_hash, scope, created_at) VALUES (?, ?, ?, ?, 'import', ?)",
    args: [id, label, prefix, digest, createdAt],
  });
  return { id, label, token_prefix: prefix, scope: "import", created_at: createdAt, token: fullToken };
}

export async function revokeAgentToken(db, id) {
  const existing = await queryOne(db, "SELECT id, label, token_prefix, scope, created_at, last_used_at, revoked_at FROM agent_tokens WHERE id = ?", [id]);
  if (!existing) throw new HttpError(404, "Token not found");
  const revokedAt = existing.revoked_at || nowIso();
  if (!existing.revoked_at) {
    await db.execute({ sql: "UPDATE agent_tokens SET revoked_at = ? WHERE id = ?", args: [revokedAt, id] });
  }
  return { ...existing, revoked_at: revokedAt };
}

export async function listAgentLog(db, query = {}) {
  const { limit, offset } = clampPagination(query);
  const conds = [];
  const args = [];
  const mode = normalizeFilter(query.mode);
  const tokenFilter = normalizeFilter(query.token_id);
  if (mode === "dry_run" || mode === "commit") { conds.push("mode = ?"); args.push(mode); }
  if (tokenFilter === "web") { conds.push("via = 'web'"); }
  else if (tokenFilter) { conds.push("token_id = ?"); args.push(tokenFilter); }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const [countRow, rows] = await Promise.all([
    queryOne(db, `SELECT COUNT(*) AS total FROM agent_import_log ${where}`, args),
    queryAll(
      db,
      `SELECT id, batch_id, ts, mode, source, note, via, token_id, token_label,
              total_rows, valid_rows, invalid_rows, duplicate_rows, inserted_rows, errors_json
       FROM agent_import_log ${where} ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`,
      [...args, limit, offset]
    ),
  ]);
  const items = rows.map((r) => {
    let parsed = { errors: [], warnings: [] };
    try { if (r.errors_json) parsed = JSON.parse(r.errors_json); } catch { /* ignore */ }
    return {
      ...r, total_rows: Number(r.total_rows), valid_rows: Number(r.valid_rows),
      invalid_rows: Number(r.invalid_rows), duplicate_rows: Number(r.duplicate_rows),
      inserted_rows: Number(r.inserted_rows), errors: parsed.errors || [], warnings: parsed.warnings || [],
    };
  });
  return { items, total: Number(countRow?.total || 0), limit, offset };
}
