import test from "node:test";
import assert from "node:assert/strict";
import { slugifyCompany } from "../scripts/fetch-logos.mjs";
import { companyInitials, companyLogoHtml } from "../public/js/components/logos.js";
import {
  MAX_LOGOS_PER_UPLOAD,
  isSafeLogoFile,
  listLogos,
  logoContentType,
  readLogo,
  uploadLogos,
  writeLogo,
} from "../netlify/functions/lib/logos.mjs";
import { callApi, event, loginAdmin, makeTestDb } from "./helpers.mjs";

test("slugifyCompany produces clean filenames matching spec examples", () => {
  assert.equal(slugifyCompany("Ernst & Young"), "ernst-and-young");
  assert.equal(slugifyCompany("L&T"), "l-and-t");
  assert.equal(slugifyCompany("Info Edge India Ltd"), "info-edge-india-ltd");
  assert.equal(slugifyCompany("TVS Motor Company"), "tvs-motor-company");
});

test("companyLogoHtml uses manifest image or initials fallback with no remote URLs", () => {
  assert.equal(companyInitials("Ernst & Young"), "EY");
  assert.equal(companyInitials("L&T"), "LT");
  assert.equal(companyInitials("Infosys"), "I");

  const withLogo = companyLogoHtml("L&T", { "L&T": "l-and-t.webp" });
  assert.match(withLogo, /src="\/logos\/l-and-t\.webp"/);
  assert.match(withLogo, /width="28" height="28"/);
  assert.match(withLogo, /loading="lazy"/);
  assert.match(withLogo, /decoding="async"/);

  const missing = companyLogoHtml("Unknown Corp", { "L&T": "l-and-t.webp" });
  assert.doesNotMatch(missing, /<img/);
  assert.match(missing, /company-logo-initials/);
  assert.match(missing, />UC</);

  const tile = companyLogoHtml("L&T", { "L&T": "l-and-t.webp" }, 36);
  assert.match(tile, /company-logo-plate--tile/);
  assert.match(tile, /width="36" height="36"/);

  const dialog = companyLogoHtml("Unknown Corp", {}, 44);
  assert.match(dialog, /company-logo-plate--lg/);
  assert.match(dialog, /company-logo-initials/);
  assert.doesNotMatch(dialog, /font-size:15px/);
});

test("logo file names are restricted to slugged image files", () => {
  assert.equal(isSafeLogoFile("l-and-t.webp"), true);
  assert.equal(isSafeLogoFile("high-technext-engineering-and-telecom.webp"), true);
  assert.equal(isSafeLogoFile("osttra.png"), true);
  assert.equal(isSafeLogoFile("../secrets.webp"), false);
  assert.equal(isSafeLogoFile("logos/osttra.webp"), false);
  assert.equal(isSafeLogoFile("osttra.exe"), false);
  assert.equal(isSafeLogoFile("Osttra.webp"), false);
  assert.equal(isSafeLogoFile(""), false);
  assert.equal(isSafeLogoFile(undefined), false);
  assert.equal(logoContentType("a.webp"), "image/webp");
  assert.equal(logoContentType("a.svg"), "image/svg+xml");
});

test("logos round-trip through the company_logos table and reject bad input", async () => {
  const ctx = await makeTestDb();
  try {
    const bytes = Buffer.from("RIFFxxxxWEBP");
    await writeLogo(ctx.db, "osttra.webp", bytes);

    const read = await readLogo(ctx.db, "osttra.webp");
    assert.equal(read.bytes.toString(), bytes.toString());
    assert.equal(read.contentType, "image/webp");
    assert.match(read.etag, /^"\d+-\d{4}-\d{2}-\d{2}T/);

    assert.equal(await readLogo(ctx.db, "missing.webp"), null);
    await assert.rejects(() => readLogo(ctx.db, "../evil.webp"));

    const listing = await listLogos(ctx.db);
    assert.equal(listing.count, 1);
    assert.equal(listing.files[0].name, "osttra.webp");
    assert.equal(listing.files[0].bytes, bytes.length);

    // Re-uploading the same name replaces the row instead of adding one.
    await writeLogo(ctx.db, "osttra.webp", Buffer.from("RIFFyyyyWEBP"));
    const again = await listLogos(ctx.db);
    assert.equal(again.count, 1);
    assert.equal((await readLogo(ctx.db, "osttra.webp")).bytes.toString(), "RIFFyyyyWEBP");

    await assert.rejects(() => writeLogo(ctx.db, "../nope.webp", bytes));
    await assert.rejects(() => writeLogo(ctx.db, "empty.webp", Buffer.alloc(0)));
    await assert.rejects(() => writeLogo(ctx.db, "big.webp", Buffer.alloc(65 * 1024)));
  } finally {
    ctx.cleanup();
  }
});

test("uploadLogos stores valid files and reports the rejects", async () => {
  const ctx = await makeTestDb();
  try {
    const result = await uploadLogos(ctx.db, {
      files: [
        { name: "l-and-t.webp", data: Buffer.from("abc").toString("base64") },
        { name: "../nope.webp", data: Buffer.from("abc").toString("base64") },
        { name: "empty.webp", data: "" },
      ],
    });
    assert.equal(result.stored_count, 1);
    assert.equal(result.stored[0].name, "l-and-t.webp");
    assert.equal(result.rejected_count, 2);
    assert.deepEqual(
      result.rejected.map((r) => r.reason),
      ["unsafe file name", "empty file"]
    );
    assert.ok(await readLogo(ctx.db, "l-and-t.webp"));

    await assert.rejects(() => uploadLogos(ctx.db, { files: [] }));
    await assert.rejects(() =>
      uploadLogos(ctx.db, {
        files: Array.from({ length: MAX_LOGOS_PER_UPLOAD + 1 }, (_, i) => ({
          name: `logo-${i}.webp`,
          data: Buffer.from("abc").toString("base64"),
        })),
      })
    );
  } finally {
    ctx.cleanup();
  }
});

test("GET /logos/<file> serves the bytes, the content type and the immutable CDN cache", async () => {
  const ctx = await makeTestDb();
  try {
    const bytes = Buffer.from("RIFFxxxxWEBP");
    await writeLogo(ctx.db, "osttra.webp", bytes);

    const hit = await callApi(event("GET", "/logos/osttra.webp"));
    assert.equal(hit.status, 200);
    assert.equal(hit.headers["content-type"], "image/webp");
    assert.equal(hit.headers["netlify-cdn-cache-control"], "public, max-age=31536000, immutable");
    assert.equal(hit.headers["x-content-type-options"], "nosniff");
    assert.ok(hit.headers.etag);
    assert.equal(hit.isBase64Encoded, true);
    assert.equal(Buffer.from(hit.body, "base64").toString(), bytes.toString());

    // Conditional request against the same ETag answers 304 with no body.
    const fresh = await callApi(event("GET", "/logos/osttra.webp", { headers: { "if-none-match": hit.headers.etag } }));
    assert.equal(fresh.status, 304);
    assert.equal(fresh.body, "");

    // HEAD answers the headers with no body.
    const head = await callApi(event("HEAD", "/logos/osttra.webp"));
    assert.equal(head.status, 200);
    assert.equal(head.body, "");
    assert.equal(head.headers["content-type"], "image/webp");

    // A name that was never uploaded answers 404 with the short cache, so the tile falls
    // back to initials and a later upload shows up quickly.
    const miss = await callApi(event("GET", "/logos/never-uploaded.webp"));
    assert.equal(miss.status, 404);
    assert.equal(miss.body, "Logo not found");
    assert.equal(miss.headers["cache-control"], "public, max-age=60");

    // An unsafe name is refused before the table is touched.
    const unsafe = await callApi(event("GET", "/logos/OSTTRA.webp"));
    assert.equal(unsafe.status, 400);
    assert.equal(unsafe.headers["cache-control"], "no-store");

    // Only GET and HEAD are allowed on the public route.
    const post = await callApi(event("POST", "/logos/osttra.webp"));
    assert.equal(post.status, 405);
  } finally {
    ctx.cleanup();
  }
});

test("POST /admin/logos needs the admin bearer token and writes into the table", async () => {
  const ctx = await makeTestDb();
  try {
    const body = {
      files: [
        { name: "tcs.webp", data: Buffer.from("RIFFxxxxWEBP").toString("base64") },
        { name: "zomato.webp", data: Buffer.from("RIFFzzzzWEBP").toString("base64") },
      ],
    };

    assert.equal((await callApi(event("POST", "/admin/logos", { body }))).status, 401);
    assert.equal((await callApi(event("GET", "/admin/logos"))).status, 401);

    const token = await loginAdmin();
    const auth = { authorization: `Bearer ${token}` };

    const uploaded = await callApi(event("POST", "/admin/logos", { body, headers: auth }));
    assert.equal(uploaded.status, 200);
    assert.equal(uploaded.json.stored_count, 2);
    assert.equal(uploaded.json.rejected_count, 0);

    const listing = await callApi(event("GET", "/admin/logos", { headers: auth }));
    assert.equal(listing.status, 200);
    assert.deepEqual(listing.json.files.map((f) => f.name), ["tcs.webp", "zomato.webp"]);

    const served = await callApi(event("GET", "/logos/zomato.webp"));
    assert.equal(served.status, 200);
    assert.equal(Buffer.from(served.body, "base64").toString(), "RIFFzzzzWEBP");

    // A request body over the 4 MB cap answers 413 instead of an opaque platform error.
    const huge = { files: [{ name: "tcs.webp", data: "A".repeat(4 * 1024 * 1024 + 16) }] };
    assert.equal((await callApi(event("POST", "/admin/logos", { body: huge, headers: auth }))).status, 413);
  } finally {
    ctx.cleanup();
  }
});
