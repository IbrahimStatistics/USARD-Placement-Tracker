import test from "node:test";
import assert from "node:assert/strict";
import { mintToken, resetRateLimit } from "../netlify/functions/lib/auth.mjs";
import { TEST_PASSWORD, callApi, event, loginAdmin, makeTestDb } from "./helpers.mjs";

test("admin auth, throttling, 503 unconfigured, token tampering, and CRUD", async () => {
  const ctx = await makeTestDb();
  try {
    const protectedPaths = [
      ["GET", "/admin/placements"],
      ["POST", "/admin/placements"],
      ["GET", "/admin/placements.csv"],
      ["GET", "/admin/roster"],
      ["PUT", "/admin/roster"],
      ["GET", "/admin/announcements"],
      ["POST", "/admin/announcements"],
    ];
    for (const [m, p] of protectedPaths) {
      const r = await callApi(event(m, p));
      assert.equal(r.status, 401, `${m} ${p} should require auth`);
    }

    const savedSecret = process.env.SESSION_SECRET;
    process.env.SESSION_SECRET = "short";
    assert.equal((await callApi(event("POST", "/admin/login", { body: { password: TEST_PASSWORD } }))).status, 503);
    assert.equal((await callApi(event("GET", "/admin/placements"))).status, 503);
    process.env.SESSION_SECRET = savedSecret;

    for (let i = 0; i < 5; i++) {
      const bad = await callApi(event("POST", "/admin/login", {
        body: { password: "wrong" },
        headers: { "x-nf-client-connection-ip": "1.2.3.4" },
      }));
      assert.equal(bad.status, 401);
      assert.equal(bad.headers["www-authenticate"], "Bearer");
    }
    const throttled = await callApi(event("POST", "/admin/login", {
      body: { password: TEST_PASSWORD },
      headers: { "x-nf-client-connection-ip": "1.2.3.4" },
    }));
    assert.equal(throttled.status, 429);
    assert.ok(throttled.headers["retry-after"]);

    resetRateLimit();
    const token = await loginAdmin();
    const auth = { authorization: `Bearer ${token}` };

    const parts = token.split(".");
    const tampered = `v1.${Buffer.from(JSON.stringify({ sub: "admin", alg: "none", exp: 9999999999 })).toString("base64url")}.${parts[2]}`;
    assert.equal((await callApi(event("GET", "/admin/placements", { headers: { authorization: `Bearer ${tampered}` } }))).status, 401);
    assert.equal((await callApi(event("GET", "/admin/placements", { headers: { authorization: "Bearer garbage" } }))).status, 401);

    const oldNow = Date.now;
    Date.now = () => oldNow() - 50000 * 1000;
    const expired = mintToken().token;
    Date.now = oldNow;
    assert.equal((await callApi(event("GET", "/admin/placements", { headers: { authorization: `Bearer ${expired}` } }))).status, 401);

    const created = await callApi(event("POST", "/admin/placements", {
      headers: auth,
      body: { enrollment_no: "8119051723", name: "Ada", company: "TestCo", compensation_raw: "6 - 8 LPA", post_date: "2026-01-15" },
    }));
    assert.equal(created.status, 201);
    assert.equal(created.json.enrollment_no, "08119051723");
    assert.equal(created.json.comp_min_lpa, 6);
    assert.equal(created.json.comp_max_lpa, 8);
    assert.equal(created.json.comp_period, "annual");

    const id = created.json.id;
    assert.equal((await callApi(event("PATCH", `/admin/placements/${id}`, { headers: auth, body: {} }))).status, 422);
    assert.equal((await callApi(event("PATCH", `/admin/placements/${id}`, { headers: auth, body: { comp_min_lpa: 99 } }))).status, 422);
    assert.equal((await callApi(event("PATCH", `/admin/placements/99999`, { headers: auth, body: { company: "X" } }))).status, 404);

    await new Promise((r) => setTimeout(r, 15));
    const patched = await callApi(event("PATCH", `/admin/placements/${id}`, {
      headers: auth,
      body: { compensation_raw: "25K / month" },
    }));
    assert.equal(patched.status, 200);
    assert.equal(patched.json.comp_period, "monthly");
    assert.equal(patched.json.comp_max_lpa, 3);
    assert.equal(patched.json.created_at, created.json.created_at);
    assert.notEqual(patched.json.updated_at, created.json.updated_at);

    assert.equal((await callApi(event("DELETE", `/admin/placements/${id}`, { headers: auth }))).status, 204);
    assert.equal((await callApi(event("DELETE", `/admin/placements/${id}`, { headers: auth }))).status, 404);

    const rosPut = await callApi(event("PUT", "/admin/roster", {
      headers: auth,
      body: { rows: [{ batch: "2023-27", branch: "*", total_students: 120 }] },
    }));
    assert.equal(rosPut.status, 200);
    assert.equal(rosPut.json.items.length, 1);
    assert.equal((await callApi(event("DELETE", "/admin/roster", { headers: auth, query: { batch: "2023-27", branch: "*" } }))).status, 204);

    const ann = await callApi(event("POST", "/admin/announcements", {
      headers: auth,
      body: { title: "Notice", body: "Body text", published_on: "11-2026", batch: "2023-27" },
    }));
    assert.equal(ann.status, 201);
    assert.equal(ann.json.date_is_approximate, 1);
    assert.equal((await callApi(event("DELETE", `/admin/announcements/${ann.json.id}`, { headers: auth }))).status, 204);
  } finally {
    ctx.cleanup();
  }
});
