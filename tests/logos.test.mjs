import test from "node:test";
import assert from "node:assert/strict";
import { slugifyCompany } from "../scripts/fetch-logos.mjs";
import { companyInitials, companyLogoHtml } from "../public/js/components/logos.js";
import {
  isSafeLogoFile,
  listLogos,
  logoContentType,
  readLogo,
  uploadLogos,
  writeLogo,
} from "../netlify/functions/lib/logos.mjs";
import { handler as logoServeHandler } from "../netlify/functions/logo.mjs";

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

function fakeStore() {
  const map = new Map();
  return {
    async set(key, value, opts) {
      map.set(key, { data: Buffer.from(value), metadata: opts?.metadata || {}, etag: `etag-${key}` });
    },
    async getWithMetadata(key) {
      return map.get(key) || null;
    },
    async list() {
      return { blobs: [...map.entries()].map(([key, v]) => ({ key, etag: v.etag })) };
    },
  };
}

test("logos round-trip through the blob store and reject bad input", async () => {
  const store = fakeStore();
  const bytes = Buffer.from("RIFFxxxxWEBP");
  await writeLogo("osttra.webp", bytes, store);

  const read = await readLogo("osttra.webp", store);
  assert.equal(read.bytes.toString(), bytes.toString());
  assert.equal(read.contentType, "image/webp");

  assert.equal(await readLogo("missing.webp", store), null);
  await assert.rejects(() => readLogo("../evil.webp", store));

  const listing = await listLogos(store);
  assert.equal(listing.count, 1);
  assert.equal(listing.files[0].name, "osttra.webp");
});

test("uploadLogos stores valid files and reports the rejects", async () => {
  const store = fakeStore();
  const result = await uploadLogos(
    {
      files: [
        { name: "l-and-t.webp", data: Buffer.from("abc").toString("base64") },
        { name: "../nope.webp", data: Buffer.from("abc").toString("base64") },
        { name: "empty.webp", data: "" },
      ],
    },
    store
  );
  assert.equal(result.stored_count, 1);
  assert.equal(result.stored[0].name, "l-and-t.webp");
  assert.equal(result.rejected_count, 2);
  assert.deepEqual(
    result.rejected.map((r) => r.reason),
    ["unsafe file name", "empty file"]
  );
  await assert.rejects(() => uploadLogos({ files: [] }, store));
});

test("the logo function rejects unsafe names and wrong methods before touching the store", async () => {
  const bad = await logoServeHandler({ httpMethod: "GET", queryStringParameters: { file: "../x.webp" } });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.headers["cache-control"], "no-store");

  const post = await logoServeHandler({ httpMethod: "POST", queryStringParameters: { file: "l-and-t.webp" } });
  assert.equal(post.statusCode, 405);
});

test("logo tiles carry the company name so a 404 can fall back to initials", () => {
  const html = companyLogoHtml("Ernst & Young", { "Ernst & Young": "ernst-and-young.webp" }, 36);
  assert.match(html, /data-company="Ernst &amp; Young"/);
  assert.match(html, /company-logo-plate--tile/);
});
