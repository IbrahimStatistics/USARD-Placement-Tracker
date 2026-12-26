async function loadCreateClient(url) {
  if (url.startsWith("libsql://") || url.startsWith("https://")) {
    const mod = await import("@libsql/client/web");
    return mod.createClient;
  }
  const mod = await import("@libsql/client");
  return mod.createClient;
}

export const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS placements (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    enrollment_no         TEXT,
    name                  TEXT NOT NULL,
    branch                TEXT,
    batch                 TEXT,
    company               TEXT NOT NULL,
    role                  TEXT,
    compensation_raw      TEXT,
    comp_min_lpa          REAL,
    comp_max_lpa          REAL,
    comp_period           TEXT,
    confidence            TEXT,
    compensation_source   TEXT,
    offer_type            TEXT,
    post_date             TEXT,
    date_is_approximate   INTEGER NOT NULL DEFAULT 0,
    needs_check           INTEGER NOT NULL DEFAULT 0,
    created_at            TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (trim(name) <> ''),
    CHECK (trim(company) <> ''),
    CHECK (comp_period IS NULL OR comp_period IN ('annual','monthly','unknown')),
    CHECK (comp_min_lpa IS NULL OR comp_min_lpa >= 0),
    CHECK (comp_max_lpa IS NULL OR comp_max_lpa >= 0),
    CHECK (comp_min_lpa IS NULL OR comp_max_lpa IS NULL OR comp_min_lpa <= comp_max_lpa),
    CHECK (offer_type IS NULL OR offer_type IN ('Full-time','Internship','PPO'))
  )`,
  `CREATE INDEX IF NOT EXISTS ix_placements_enrollment   ON placements(enrollment_no)`,
  `CREATE INDEX IF NOT EXISTS ix_placements_company      ON placements(company)`,
  `CREATE INDEX IF NOT EXISTS ix_placements_company_ci   ON placements(lower(trim(company)))`,
  `CREATE INDEX IF NOT EXISTS ix_placements_name_ci      ON placements(lower(trim(name)))`,
  `CREATE INDEX IF NOT EXISTS ix_placements_role_ci      ON placements(lower(coalesce(trim(role),'')))`,
  `CREATE INDEX IF NOT EXISTS ix_placements_batch        ON placements(batch)`,
  `CREATE INDEX IF NOT EXISTS ix_placements_branch       ON placements(branch)`,
  `CREATE INDEX IF NOT EXISTS ix_placements_post_date    ON placements(post_date)`,
  `CREATE INDEX IF NOT EXISTS ix_placements_offer_type   ON placements(offer_type)`,
  `CREATE INDEX IF NOT EXISTS ix_placements_comp_period  ON placements(comp_period)`,
  `CREATE INDEX IF NOT EXISTS ix_placements_comp_max     ON placements(comp_max_lpa)`,
  `CREATE INDEX IF NOT EXISTS ix_placements_batch_branch ON placements(batch, branch)`,
  `CREATE INDEX IF NOT EXISTS ix_placements_student_rep  ON placements(enrollment_no, post_date DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS ix_placements_needs_check  ON placements(needs_check)`,
  `CREATE INDEX IF NOT EXISTS ix_placements_updated_at   ON placements(updated_at)`,
  `CREATE TABLE IF NOT EXISTS announcements (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    title                TEXT NOT NULL,
    body                 TEXT NOT NULL,
    published_on         TEXT NOT NULL,
    date_is_approximate  INTEGER NOT NULL DEFAULT 0,
    batch                TEXT,
    created_at           TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at           TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (trim(title) <> ''),
    CHECK (trim(body) <> ''),
    CHECK (batch IS NULL OR batch GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]')
  )`,
  `CREATE INDEX IF NOT EXISTS ix_announcements_published ON announcements(published_on DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS ix_announcements_batch     ON announcements(batch)`,
  `CREATE TABLE IF NOT EXISTS roster_totals (
    batch          TEXT NOT NULL,
    branch         TEXT NOT NULL,
    total_students INTEGER NOT NULL CHECK (total_students > 0),
    updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (batch, branch)
  )`,
  `CREATE TABLE IF NOT EXISTS company_logos (
    file         TEXT PRIMARY KEY,
    content_type TEXT NOT NULL,
    bytes        BLOB NOT NULL,
    byte_size    INTEGER NOT NULL CHECK (byte_size > 0),
    updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (file GLOB '[a-z0-9]*')
  )`,
  `CREATE INDEX IF NOT EXISTS ix_company_logos_updated_at ON company_logos(updated_at)`,
  // Company -> logo file mapping. This used to be public/logos/manifest.json, which needed a
  // commit and a deploy for every new company. The table is the source of truth now and is
  // served at /logos/manifest.json by the api function.
  `CREATE TABLE IF NOT EXISTS company_logo_map (
    company    TEXT PRIMARY KEY,
    file       TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (trim(company) <> ''),
    CHECK (file GLOB '[a-z0-9]*')
  )`,
  `CREATE INDEX IF NOT EXISTS ix_company_logo_map_file       ON company_logo_map(file)`,
  `CREATE INDEX IF NOT EXISTS ix_company_logo_map_updated_at ON company_logo_map(updated_at)`,
  // Per-student roster. Batch/branch totals (roster_totals) only give the denominators for
  // placement percentages; this table is what lets an import fill Enrollment No and Batch
  // from a name instead of guessing them. Seeded from a CSV the admin uploads.
  `CREATE TABLE IF NOT EXISTS students_roster (
    enrollment_no TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    name_norm     TEXT NOT NULL,
    branch        TEXT,
    batch         TEXT,
    updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (trim(enrollment_no) <> ''),
    CHECK (trim(name) <> ''),
    CHECK (batch IS NULL OR batch GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]')
  )`,
  `CREATE INDEX IF NOT EXISTS ix_students_roster_name_norm    ON students_roster(name_norm)`,
  `CREATE INDEX IF NOT EXISTS ix_students_roster_batch_branch ON students_roster(batch, branch)`,
  `CREATE TABLE IF NOT EXISTS agent_tokens (
    id            TEXT PRIMARY KEY,
    label         TEXT NOT NULL,
    token_prefix  TEXT NOT NULL,
    token_hash    TEXT NOT NULL UNIQUE,
    scope         TEXT NOT NULL DEFAULT 'import',
    created_at    TEXT NOT NULL,
    last_used_at  TEXT,
    revoked_at    TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS ix_agent_tokens_hash ON agent_tokens(token_hash)`,
  `CREATE TABLE IF NOT EXISTS agent_import_log (
    id             TEXT PRIMARY KEY,
    batch_id       TEXT NOT NULL,
    ts             TEXT NOT NULL,
    mode           TEXT NOT NULL,
    source         TEXT NOT NULL,
    note           TEXT,
    via            TEXT NOT NULL DEFAULT 'agent',
    token_id       TEXT,
    token_label    TEXT NOT NULL,
    total_rows     INTEGER NOT NULL,
    valid_rows     INTEGER NOT NULL,
    invalid_rows   INTEGER NOT NULL,
    duplicate_rows INTEGER NOT NULL,
    inserted_rows  INTEGER NOT NULL,
    errors_json    TEXT,
    FOREIGN KEY (token_id) REFERENCES agent_tokens(id)
  )`,
  `CREATE INDEX IF NOT EXISTS ix_agent_import_log_ts ON agent_import_log(ts DESC)`,
];

let cachedClient = null;
let cachedKey = "";
let customClient = null;

function resolveDbConfig() {
  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  if (!tursoUrl || tursoUrl.startsWith("file:")) {
    const url = tursoUrl || process.env.LOCAL_DB_URL?.trim() || "file:local.db";
    return { url, authToken: undefined };
  }
  return { url: tursoUrl, authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined };
}

export function setDbClient(client) {
  customClient = client;
}

export function resetDbClient() {
  customClient = null;
  if (cachedClient?.close) {
    try { cachedClient.close(); } catch { /* ignore */ }
  }
  cachedClient = null;
  cachedKey = "";
}

export async function getDb() {
  if (customClient) return customClient;
  const cfg = resolveDbConfig();
  const key = `${cfg.url}|${cfg.authToken || ""}`;
  if (cachedClient && cachedKey === key) return cachedClient;
  const createClient = await loadCreateClient(cfg.url);
  cachedClient = createClient(cfg);
  cachedKey = key;
  return cachedClient;
}

export async function migrate(db) {
  const client = db || (await getDb());
  for (const sql of SCHEMA_STATEMENTS) {
    await client.execute(sql);
  }
}

export async function ensureDb() {
  return getDb();
}

export async function queryAll(db, sql, args = []) {
  const res = await db.execute({ sql, args });
  return res.rows.map((row) => ({ ...row }));
}

export async function queryOne(db, sql, args = []) {
  const rows = await queryAll(db, sql, args);
  return rows[0] || null;
}
