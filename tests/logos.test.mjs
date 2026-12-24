import test from "node:test";
import assert from "node:assert/strict";
import { slugifyCompany } from "../scripts/fetch-logos.mjs";
import { companyInitials, companyLogoHtml } from "../public/js/components/logos.js";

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
