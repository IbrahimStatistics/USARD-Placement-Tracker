import test from "node:test";
import assert from "node:assert/strict";
import { resetAgentRateLimit } from "../netlify/functions/lib/agent.mjs";
import { callApi, event, loginAdmin, makeMultipartEvent, makeTestDb } from "./helpers.mjs";

const THREE_ROWS = [
  {
    enrollment_no: "01519051723", name: "Aman Kumar", branch: "IIoT", batch: "2023-27",
    company: "Fujitec", role: "Not stated", expected_compensation: "Not found",
    confidence: "None", compensation_source: "IPU notice 22-12-2026", post_date: "22-12-2026", offer_type: "Full-time",
  },
  {
    enrollment_no: "1619051723", name: "Riya Verma", branch: "AI-ML", batch: "2023-27",
    company: "Fujitec", post_date: "11-2026",
  },
  {
    enrollment_no: "01719051723", name: "Karan Singh", branch: "AI-DS", batch: "2023-27",
    company: "Fujitec", expected_compensation: "6 - 8 LPA", confidence: "High", post_date: "22-12-2026",
  },
];

test("agent tokens, whoami, import pipeline, limits, revocation, scopes, and web runner", async () => {
  const ctx = await makeTestDb();
  try {
    resetAgentRateLimit();
    const adminTok = await loginAdmin();
    const adminAuth = { authorization: `Bearer ${adminTok}` };

    assert.equal((await callApi(event("POST", "/agent/import", { body: { mode: "dry_run", source: "x", rows: THREE_ROWS } }))).status, 401);
    assert.equal((await callApi(event("POST", "/agent/import", { headers: { authorization: "Bearer usr_fake_made_up_token_00000000000000" }, body: { mode: "dry_run", source: "x", rows: THREE_ROWS } }))).status, 401);

    const created = await callApi(event("POST", "/admin/agent/tokens", { headers: adminAuth, body: { label: "Test Importer" } }));
    assert.equal(created.status, 201);
    assert.ok(created.json.token.startsWith("usr_"));
    assert.equal(created.json.token_prefix, created.json.token.slice(0, 8));
    const agentAuth = { authorization: `Bearer ${created.json.token}` };

    const listTok = await callApi(event("GET", "/admin/agent/tokens", { headers: adminAuth }));
    assert.equal(listTok.status, 200);
    assert.equal(listTok.json.items[0].token, undefined);
    assert.equal(listTok.json.items[0].token_hash, undefined);

    const who = await callApi(event("GET", "/agent/whoami", { headers: agentAuth }));
    assert.equal(who.status, 200);
    assert.equal(who.json.token_label, "Test Importer");
    assert.equal(who.json.scope, "import");

    assert.equal((await callApi(event("DELETE", "/agent/import", { headers: agentAuth }))).status, 403);
    assert.equal((await callApi(event("POST", "/agent/import", { headers: agentAuth, body: { mode: "dry_run", source: "s", action: "delete", rows: THREE_ROWS } }))).status, 403);
    assert.equal((await callApi(makeMultipartEvent("/agent/import", { filename: "x.xlsx", buffer: Buffer.from("x"), headers: agentAuth }))).status, 415);

    const dry1 = await callApi(event("POST", "/agent/import", { headers: agentAuth, body: { mode: "dry_run", source: "https://example.edu/n.pdf", note: "3 rows", rows: THREE_ROWS } }));
    assert.equal(dry1.status, 200);
    assert.equal(dry1.json.insertable_rows, 3);
    assert.equal(dry1.json.inserted_rows, 0);
    assert.ok(dry1.json.warnings.length >= 2);

    const com = await callApi(event("POST", "/agent/import", { headers: agentAuth, body: { mode: "commit", source: "https://example.edu/n.pdf", note: "3 rows", rows: THREE_ROWS } }));
    assert.equal(com.status, 200);
    assert.equal(com.json.inserted_rows, 3);

    const dry2 = await callApi(event("POST", "/agent/import", { headers: agentAuth, body: { mode: "dry_run", source: "https://example.edu/n.pdf", rows: THREE_ROWS } }));
    assert.equal(dry2.status, 200);
    assert.equal(dry2.json.duplicate_rows, 3);
    assert.equal(dry2.json.insertable_rows, 0);

    assert.equal((await callApi(event("POST", "/agent/import", { headers: agentAuth, body: { mode: "dry_run", rows: THREE_ROWS } }))).status, 422);

    const rows501 = Array.from({ length: 501 }, (_, i) => ({ enrollment_no: String(10000000000 + i), name: `S${i}`, company: "Co", post_date: "22-12-2026" }));
    assert.equal((await callApi(event("POST", "/agent/import", { headers: agentAuth, body: { mode: "dry_run", source: "s", rows: rows501 } }))).status, 422);

    const bigBody = JSON.stringify({ mode: "dry_run", source: "s", note: "a", rows: [{ enrollment_no: "00119051721", name: "X".repeat(1024 * 1024 + 10), company: "Co", post_date: "22-12-2026" }] });
    assert.equal((await callApi(event("POST", "/agent/import", { headers: { ...agentAuth, "content-type": "application/json" }, body: bigBody }))).status, 413);

    const webDry = await callApi(event("POST", "/admin/agent/import", { headers: adminAuth, body: { mode: "dry_run", source: "https://example.edu/web.pdf", note: "web run", rows: THREE_ROWS } }));
    assert.equal(webDry.status, 200);
    assert.equal(webDry.json.duplicate_rows, 3);

    const logRes = await callApi(event("GET", "/admin/agent/log", { headers: adminAuth }));
    assert.equal(logRes.status, 200);
    assert.ok(logRes.json.items.some((i) => i.token_label === "admin (web)" && i.via === "web"));
    assert.ok(logRes.json.items.some((i) => i.token_label === "Test Importer" && i.via === "agent"));

    const rev = await callApi(event("POST", `/admin/agent/tokens/${created.json.id}/revoke`, { headers: adminAuth }));
    assert.equal(rev.status, 200);
    assert.ok(rev.json.revoked_at);
    assert.equal((await callApi(event("GET", "/agent/whoami", { headers: agentAuth }))).status, 401);
  } finally {
    ctx.cleanup();
  }
});
