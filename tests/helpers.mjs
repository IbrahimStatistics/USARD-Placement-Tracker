import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { createClient } from "@libsql/client";
import { migrate, resetDbClient, setDbClient } from "../netlify/functions/lib/db.mjs";
import { resetRateLimit } from "../netlify/functions/lib/auth.mjs";
import { handler } from "../netlify/functions/api.mjs";

export const TEST_PASSWORD = "test-admin-password-123";
export const TEST_SECRET = "0123456789abcdef0123456789abcdef0123456789";

export async function makeTestDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usard-test-"));
  const dbPath = path.join(dir, "test.db");
  const client = createClient({ url: `file:${dbPath}` });
  await migrate(client);
  setDbClient(client);
  resetRateLimit();
  process.env.ADMIN_PASSWORD = TEST_PASSWORD;
  process.env.SESSION_SECRET = TEST_SECRET;
  return {
    db: client,
    dbPath,
    cleanup() {
      resetDbClient();
      try { client.close(); } catch { /* ignore */ }
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    },
  };
}

export async function seedFixture(db, rows) {
  const sql = `INSERT INTO placements (
    enrollment_no, name, branch, batch, company, role,
    compensation_raw, comp_min_lpa, comp_max_lpa, comp_period,
    confidence, compensation_source, offer_type, post_date,
    date_is_approximate, needs_check
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
  const stmts = rows.map((r) => ({
    sql,
    args: [
      r.enrollment_no ?? null,
      r.name,
      r.branch ?? null,
      r.batch ?? null,
      r.company,
      r.role ?? null,
      r.compensation_raw ?? null,
      r.comp_min_lpa ?? null,
      r.comp_max_lpa ?? null,
      r.comp_period ?? "unknown",
      r.confidence ?? null,
      r.compensation_source ?? null,
      r.offer_type ?? null,
      r.post_date ?? null,
      r.date_is_approximate ?? 0,
      r.needs_check ?? 0,
    ],
  }));
  if (stmts.length > 0) await db.batch(stmts, "write");
}

export function event(method, reqPath, { body, headers = {}, query = null, isBase64Encoded = false } = {}) {
  const qs = new URLSearchParams();
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null) qs.set(k, String(v));
    }
  }
  const qStr = qs.toString();
  const fullPath = reqPath.startsWith("/api") ? reqPath : `/api${reqPath}`;
  const rawUrl = `http://localhost:8888${fullPath}${qStr ? `?${qStr}` : ""}`;
  let serializedBody = "";
  const hdrs = { ...headers };
  if (body !== undefined) {
    if (Buffer.isBuffer(body)) {
      serializedBody = body.toString("base64");
      isBase64Encoded = true;
    } else if (typeof body === "string") {
      serializedBody = body;
    } else {
      serializedBody = JSON.stringify(body);
      if (!Object.keys(hdrs).some((k) => k.toLowerCase() === "content-type")) {
        hdrs["content-type"] = "application/json";
      }
    }
  }
  return { httpMethod: method, path: fullPath, rawUrl, headers: hdrs, body: serializedBody, isBase64Encoded };
}

export async function callApi(evt) {
  const res = await handler(evt);
  let json = null;
  if ((res.headers?.["content-type"] || "").includes("application/json") && res.body) {
    json = JSON.parse(res.body);
  }
  return { ...res, status: res.statusCode, json };
}

export async function loginAdmin(password = TEST_PASSWORD) {
  const res = await callApi(event("POST", "/admin/login", { body: { password } }));
  return res.json?.token;
}

export function makeMultipartEvent(reqPath, { filename, buffer, fields = {}, headers = {} }) {
  const boundary = "----usardTestBoundary77";
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  if (filename !== undefined) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`
    ));
    parts.push(buffer);
    parts.push(Buffer.from("\r\n"));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  const raw = Buffer.concat(parts);
  return event("POST", reqPath, {
    body: raw,
    headers: { ...headers, "content-type": `multipart/form-data; boundary=${boundary}` },
  });
}

export async function makeWorkbookBuffer(headers, rows, sheetName = "Placed students") {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  ws.addRow(headers);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
