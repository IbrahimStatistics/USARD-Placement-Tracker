import test from "node:test";
import assert from "node:assert/strict";
import { REQUIRED_HEADERS, OPTIONAL_OFFER_TYPE_HEADER, importWorkbookBuffer } from "../netlify/functions/lib/import.mjs";
import { callApi, loginAdmin, makeMultipartEvent, makeTestDb, makeWorkbookBuffer } from "./helpers.mjs";

const FULL_HEADERS = [...REQUIRED_HEADERS, OPTIONAL_OFFER_TYPE_HEADER];

test("import entry checks, headers, worksheet selection, blanks, field rules, duplicates, rollback, and bounded SQL", async () => {
  const ctx = await makeTestDb();
  try {
    const token = await loginAdmin();
    const auth = { authorization: `Bearer ${token}` };

    const xls = await callApi(makeMultipartEvent("/admin/import", {
      filename: "bad.xls", buffer: Buffer.from("x"), headers: auth,
    }));
    assert.equal(xls.status, 415);

    const big = await callApi(makeMultipartEvent("/admin/import", {
      filename: "big.xlsx", buffer: Buffer.alloc(10 * 1024 * 1024 + 10), headers: auth,
    }));
    assert.equal(big.status, 413);

    const corrupt = await callApi(makeMultipartEvent("/admin/import", {
      filename: "bad.xlsx", buffer: Buffer.from("not-a-zip"), headers: auth,
    }));
    assert.equal(corrupt.status, 422);

    const headerVariants = [
      ["Renamed", ...REQUIRED_HEADERS.slice(1)],
      REQUIRED_HEADERS.slice(0, 9),
      [...REQUIRED_HEADERS, "Extra Col"],
      [REQUIRED_HEADERS[1], REQUIRED_HEADERS[0], ...REQUIRED_HEADERS.slice(2)],
      [OPTIONAL_OFFER_TYPE_HEADER, ...REQUIRED_HEADERS],
    ];
    for (const hdr of headerVariants) {
      const buf = await makeWorkbookBuffer(hdr, [["00119051721", "A", "AI-ML", "2023-27", "Co", "Dev", "5 LPA", "High", "Src", "10-01-2026"]]);
      const res = await callApi(makeMultipartEvent("/admin/import", { filename: "h.xlsx", buffer: buf, headers: auth }));
      assert.equal(res.status, 422);
      assert.ok(Array.isArray(res.json.expected));
      assert.ok(Array.isArray(res.json.actual));
    }

    const sampleRows = [
      ["8119051723", "Aarav One", "AI-ML", "2023-27", "Alpha", "Not stated", "5 - 7 LPA", "High", "-", "11-2026", ""],
      ["Not found", "Nisha Two", "Not found", "2022-26", "Beta", "Intern", "25K / month", "None", "Not found", new Date(Date.UTC(2025, 2, 10)), "Internship"],
      ["08119051723", "Aarav One", "AI-ML", "2023-27", "Alpha", "", "mystery pay", "WeirdConf", "Ref", "1-11-2026", "Full-time"],
      [null, null, null, null, null, null, null, null, null, null, null],
    ];
    const bufTrailing = await makeWorkbookBuffer(FULL_HEADERS, sampleRows, "CustomSheet");
    const dry = await importWorkbookBuffer({ db: ctx.db, buffer: bufTrailing, filename: "ok.xlsx", dryRun: true, duplicatesMode: "skip" });
    assert.equal(dry.total_rows, 3);
    assert.equal(dry.duplicate_rows, 1);
    assert.equal(dry.date_approximated_rows, 1);
    assert.equal(dry.unparsed_compensation_rows, 1);
    assert.ok(dry.warnings.some((w) => w.column === "Enrollment No"));
    assert.ok(dry.warnings.some((w) => w.column === "Confidence"));

    const midBlank = await makeWorkbookBuffer(FULL_HEADERS, [sampleRows[0], [], sampleRows[1]]);
    const midRes = await importWorkbookBuffer({ db: ctx.db, buffer: midBlank, filename: "mid.xlsx", dryRun: true });
    assert.equal(midRes.invalid_rows, 1);
    assert.equal(midRes.errors[0].row, 3);

    const committed = await importWorkbookBuffer({ db: ctx.db, buffer: bufTrailing, filename: "ok.xlsx", dryRun: false, duplicatesMode: "skip" });
    assert.equal(committed.inserted_rows, 2);
    assert.equal(committed.skipped_duplicate_rows, 1);

    const secondDry = await importWorkbookBuffer({ db: ctx.db, buffer: bufTrailing, filename: "ok.xlsx", dryRun: true, duplicatesMode: "skip" });
    assert.equal(secondDry.duplicate_rows, 3);
    assert.equal(secondDry.insertable_rows, 0);

    const incl = await importWorkbookBuffer({ db: ctx.db, buffer: bufTrailing, filename: "ok.xlsx", dryRun: false, duplicatesMode: "include" });
    assert.equal(incl.inserted_rows, 3);

    const beforeCount = Number((await ctx.db.execute("SELECT COUNT(*) AS c FROM placements")).rows[0].c);
    await assert.rejects(() =>
      importWorkbookBuffer({ db: ctx.db, buffer: bufTrailing, filename: "fail.xlsx", dryRun: false, duplicatesMode: "include", forceFailAfterValidate: true })
    );
    const afterCount = Number((await ctx.db.execute("SELECT COUNT(*) AS c FROM placements")).rows[0].c);
    assert.equal(afterCount, beforeCount);

    let sqlCalls = 0;
    const countingDb = {
      execute: (...args) => { sqlCalls += 1; return ctx.db.execute(...args); },
    };
    const rows50 = Array.from({ length: 50 }, (_, i) => [
      String(10000000000 + i), `Student ${i}`, "AI-ML", "2023-27", "Co", "Dev", "6 LPA", "High", "Src", "10-01-2026", "Full-time",
    ]);
    const buf50 = await makeWorkbookBuffer(FULL_HEADERS, rows50);
    await importWorkbookBuffer({ db: countingDb, buffer: buf50, filename: "50.xlsx", dryRun: true });
    assert.equal(sqlCalls, 1);
  } finally {
    ctx.cleanup();
  }
});
