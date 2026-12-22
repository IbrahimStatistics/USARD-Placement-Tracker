import test from "node:test";
import assert from "node:assert/strict";
import { buildStudentKey, parseStudentKey, studentKeySql } from "../netlify/functions/lib/identity.mjs";
import { makeTestDb, seedFixture } from "./helpers.mjs";

test("JS composite student key agrees with SQL expression across whitespace variants", async () => {
  const ctx = await makeTestDb();
  try {
    const names = [
      { enrollment_no: "08119051723", name: "  Alice Smith  ", company: "CoA" },
      { enrollment_no: null, name: " \t\n\r\f\vNistha Jha\t\r\n ", company: "CoB" },
      { enrollment_no: null, name: "Nistha Jha", company: "CoC" },
      { enrollment_no: "", name: "  Mixed CASE  ", company: "CoD" },
    ];
    await seedFixture(ctx.db, names);
    const res = await ctx.db.execute(`SELECT id, enrollment_no, name, ${studentKeySql()} AS sk FROM placements ORDER BY id ASC`);
    assert.equal(res.rows.length, 4);
    for (const row of res.rows) {
      assert.equal(row.sk, buildStudentKey(row.enrollment_no, row.name));
    }
    assert.equal(res.rows[1].sk, "name:nistha jha");
    assert.equal(res.rows[2].sk, "name:nistha jha");
    assert.equal(res.rows[0].sk, "enr:08119051723");
    assert.equal(parseStudentKey("invalid"), null);
    assert.equal(parseStudentKey("enr:"), null);
    assert.deepEqual(parseStudentKey("name:  Nistha Jha "), { kind: "name", value: "nistha jha" });
  } finally {
    ctx.cleanup();
  }
});
