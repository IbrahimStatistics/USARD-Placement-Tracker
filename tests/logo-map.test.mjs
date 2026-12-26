import test from "node:test";
import assert from "node:assert/strict";
import {
  buildManifest,
  deleteLogoMapEntry,
  listLogoMap,
  manifestResponse,
  seedLogoMap,
  setLogoMapEntries,
} from "../netlify/functions/lib/logoMap.mjs";
import { writeLogo } from "../netlify/functions/lib/logos.mjs";
import {
  companyLogoHtml,
  loadLogoManifest,
  resetLogoManifestCache,
  sanitizeLogoManifest,
} from "../public/js/components/logos.js";
import { callApi, event, loginAdmin, makeTestDb } from "./helpers.mjs";

test("company_logo_map round-trips: set, change, remove, and case-insensitive company names", async () => {
  const ctx = await makeTestDb();
  try {
    await setLogoMapEntries(ctx.db, { items: [{ company: "TCS", file: "tcs.webp" }] });
    let listing = await listLogoMap(ctx.db);
    assert.equal(listing.count, 1);
    assert.equal(listing.items[0].company, "TCS");
    assert.equal(listing.items[0].file, "tcs.webp");

    // Changing the file keeps one row, and a different spelling of the same company does not
    // create a second row that the frontend would never read.
    await setLogoMapEntries(ctx.db, { items: [{ company: "tcs", file: "tcs.png" }] });
    listing = await listLogoMap(ctx.db);
    assert.equal(listing.count, 1);
    assert.equal(listing.items[0].company, "TCS");
    assert.equal(listing.items[0].file, "tcs.png");

    assert.deepEqual(await buildManifest(ctx.db), { TCS: "tcs.png" });

    // Uploaded-but-unmapped and mapped-but-not-uploaded are both reported.
    await writeLogo(ctx.db, "tcs.png", Buffer.from("RIFFxxxxWEBP"));
    await writeLogo(ctx.db, "extra.webp", Buffer.from("RIFFyyyyWEBP"));
    listing = await listLogoMap(ctx.db);
    assert.deepEqual(listing.unmapped_files, ["extra.webp"]);
    assert.deepEqual(listing.missing_files, []);

    await deleteLogoMapEntry(ctx.db, { company: "tcs" });
    assert.equal((await listLogoMap(ctx.db)).count, 0);
    await assert.rejects(() => deleteLogoMapEntry(ctx.db, { company: "tcs" }));

    // Unsafe file names and empty companies are refused, and nothing is written.
    await assert.rejects(() => setLogoMapEntries(ctx.db, { items: [{ company: "Bad", file: "../evil.webp" }] }));
    await assert.rejects(() => setLogoMapEntries(ctx.db, { items: [{ company: "", file: "ok.webp" }] }));
    await assert.rejects(() => setLogoMapEntries(ctx.db, { items: [] }));
    assert.equal((await listLogoMap(ctx.db)).count, 0);

    // A null file removes the mapping through the same endpoint shape.
    await setLogoMapEntries(ctx.db, { items: [{ company: "Zeta", file: "zeta.webp" }] });
    await setLogoMapEntries(ctx.db, { items: [{ company: "Zeta", file: null }] });
    assert.equal((await listLogoMap(ctx.db)).count, 0);
  } finally {
    ctx.cleanup();
  }
});

test("seeding from the old static manifest is idempotent and never reverts an admin edit", async () => {
  const ctx = await makeTestDb();
  try {
    const manifest = { Accenture: "accenture.webp", "L&T": "l-and-t.webp", Bad: "../nope.webp" };
    const first = await seedLogoMap(ctx.db, manifest);
    assert.equal(first.valid_entries, 2);
    assert.equal(first.inserted, 2);
    assert.equal(first.skipped.length, 1);

    const second = await seedLogoMap(ctx.db, manifest);
    assert.equal(second.inserted, 0);
    assert.equal(second.already_present, 2);
    assert.equal(second.total_mappings, 2);

    await setLogoMapEntries(ctx.db, { items: [{ company: "Accenture", file: "accenture.svg" }] });
    await seedLogoMap(ctx.db, manifest);
    assert.deepEqual(await buildManifest(ctx.db), {
      Accenture: "accenture.svg",
      "L&T": "l-and-t.webp",
    });
  } finally {
    ctx.cleanup();
  }
});

test("GET /logos/manifest.json serves the mapping with the static file's cache contract", async () => {
  const ctx = await makeTestDb();
  try {
    const empty = await callApi(event("GET", "/logos/manifest.json"));
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.json, {});
    assert.equal(empty.headers["cache-control"], "public, max-age=0, must-revalidate");
    assert.match(empty.headers["netlify-cdn-cache-control"], /max-age=60/);

    await setLogoMapEntries(ctx.db, {
      items: [
        { company: "TCS", file: "tcs.webp" },
        { company: "Accenture", file: "accenture.webp" },
      ],
    });
    const res = await callApi(event("GET", "/logos/manifest.json"));
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { Accenture: "accenture.webp", TCS: "tcs.webp" });
    assert.ok(res.headers.etag);

    const revalidated = await callApi(event("GET", "/logos/manifest.json", { headers: { "if-none-match": res.headers.etag } }));
    assert.equal(revalidated.status, 304);
    assert.equal(revalidated.body, "");

    const head = await callApi(event("HEAD", "/logos/manifest.json"));
    assert.equal(head.status, 200);
    assert.equal(head.body, "");

    // A mapping change changes the ETag, so a revalidating browser picks it up immediately.
    await setLogoMapEntries(ctx.db, { items: [{ company: "TCS", file: "tcs.png" }] });
    const changed = await callApi(event("GET", "/logos/manifest.json"));
    assert.notEqual(changed.headers.etag, res.headers.etag);
    assert.equal(changed.json.TCS, "tcs.png");

    assert.equal((await callApi(event("POST", "/logos/manifest.json"))).status, 405);
  } finally {
    ctx.cleanup();
  }
});

test("admin logo-map endpoints require the admin token", async () => {
  const ctx = await makeTestDb();
  try {
    assert.equal((await callApi(event("GET", "/admin/logo-map"))).status, 401);
    assert.equal((await callApi(event("PUT", "/admin/logo-map", { body: { items: [{ company: "A", file: "a.webp" }] } }))).status, 401);
    assert.equal((await callApi(event("DELETE", "/admin/logo-map", { query: { company: "A" } }))).status, 401);

    const token = await loginAdmin();
    const auth = { authorization: `Bearer ${token}` };

    const saved = await callApi(event("PUT", "/admin/logo-map", {
      headers: auth,
      body: { items: [{ company: "Winsol Hybrid Power", file: "winsol-hybrid-power.webp" }] },
    }));
    assert.equal(saved.status, 200);
    assert.equal(saved.json.count, 1);

    const listed = await callApi(event("GET", "/admin/logo-map", { headers: auth }));
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.json.items.map((i) => i.company), ["Winsol Hybrid Power"]);

    const bad = await callApi(event("PUT", "/admin/logo-map", { headers: auth, body: { items: [{ company: "X", file: "Not Safe.png" }] } }));
    assert.equal(bad.status, 422);

    const removed = await callApi(event("DELETE", "/admin/logo-map", { headers: auth, query: { company: "Winsol Hybrid Power" } }));
    assert.equal(removed.status, 200);
    assert.equal((await callApi(event("GET", "/admin/logo-map", { headers: auth })).then((r) => r.json.count)), 0);
  } finally {
    ctx.cleanup();
  }
});

test("the frontend fetches the mapping once, and initials survive a missing entry or a failed fetch", async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  try {
    resetLogoManifestCache();
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      return {
        ok: true,
        status: 200,
        headers: { get: () => "application/json" },
        json: async () => ({ TCS: "tcs.webp", Broken: "not a file.png" }),
      };
    };
    const [a, b] = await Promise.all([loadLogoManifest(), loadLogoManifest()]);
    const c = await loadLogoManifest();
    assert.equal(calls.length, 1);
    assert.equal(a, b);
    assert.equal(c, a);
    assert.deepEqual(c, { TCS: "tcs.webp" });
    assert.match(companyLogoHtml("TCS", c), /src="\/logos\/tcs\.webp"/);
    assert.doesNotMatch(companyLogoHtml("Broken", c), /<img/);
    assert.match(companyLogoHtml("Broken", c), /company-logo-initials/);
    assert.match(companyLogoHtml("Never Heard Of It", c), /company-logo-initials/);

    // A failed fetch must not break the grid, and must not be cached as a permanent failure.
    resetLogoManifestCache();
    let attempts = 0;
    globalThis.fetch = async () => {
      attempts += 1;
      throw new Error("offline");
    };
    assert.deepEqual(await loadLogoManifest(), {});
    assert.deepEqual(await loadLogoManifest(), {});
    assert.equal(attempts, 2);
    assert.match(companyLogoHtml("TCS", await loadLogoManifest()), /company-logo-initials/);
  } finally {
    globalThis.fetch = realFetch;
    resetLogoManifestCache();
  }
});

test("sanitizeLogoManifest drops unusable values instead of rendering a bad image URL", () => {
  assert.deepEqual(sanitizeLogoManifest({ A: "a.webp", B: "b.png", C: "../c.webp", D: 42, "": "x.webp" }), {
    A: "a.webp",
    B: "b.png",
  });
  assert.deepEqual(sanitizeLogoManifest(null), {});
  assert.deepEqual(sanitizeLogoManifest(["nope"]), {});
  assert.doesNotMatch(companyLogoHtml("X", { X: "javascript:alert(1)" }), /<img/);
});

test("manifestResponse answers 304 without touching the body", async () => {
  const ctx = await makeTestDb();
  try {
    await setLogoMapEntries(ctx.db, { items: [{ company: "A", file: "a.webp" }] });
    const first = await manifestResponse(ctx.db, {});
    const again = await manifestResponse(ctx.db, { ifNoneMatch: first.headers.etag });
    assert.equal(first.statusCode, 200);
    assert.equal(again.statusCode, 304);
    assert.equal(again.body, "");
  } finally {
    ctx.cleanup();
  }
});
