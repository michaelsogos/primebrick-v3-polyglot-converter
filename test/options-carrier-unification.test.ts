/** round-15 wave-G increment-7 — options-carrier unification spec.
 *
 *  The end-user result of the wide-carrier decision (TIC ledger, same date):
 *  the reference runtime contract is the open options bag — proven by the
 *  five `(options as AuditableWriteOptions).actor` as-cast sites
 *  (repository.ts:562,2168,3488,3937,4102) that re-read the SAME object
 *  through the enriched lens, and by consumer literals carrying arbitrary
 *  member combinations (write-once-freeze.test.ts:212 `{actor, matchBy}`).
 *  The honest mirror is ONE wide flattened WriteOptions carrier — never a
 *  proliferation of divergent per-module composites. This spec encodes the
 *  measurable end state; it is RED until the implementation lands. */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const DAL_CS = join("/ws/_lanes/cs/primebrick-v3-dal-cs", "src", "PrimeBrick.Dal.Pg");

describe("round-15 wave-G increment-7 — options-carrier unification (wide carrier)", () => {
  test("the WriteOptions carrier carries the full measured algebra — actor, matchBy, conflictTarget, batchSize, timeoutMs as optional members", () => {
    const types = readFileSync(join(DAL_CS, "Generated", "DalTypes.cs"), "utf8");
    const classAt = types.indexOf("class WriteOptions<");
    assert.ok(classAt >= 0, "the WriteOptions carrier class missing");
    const region = types.slice(classAt, classAt + 3000);
    for (const member of ["actor", "matchBy", "conflictTarget", "batchSize", "timeoutMs"]) {
      assert.ok(region.includes(` ${member};`), `the wide carrier misses member ${member} — the algebra closure is incomplete`);
    }
  });

  test("the divergent composite carriers are dead — WriteOptionsMatchByOptions never materializes anywhere in the generated surface", () => {
    const repo = readFileSync(join(DAL_CS, "Generated", "Repository.cs"), "utf8");
    assert.ok(!repo.includes("class WriteOptionsMatchByOptions"), "the composite carrier still materializes — per-module divergent copies proliferate");
    assert.ok(!/WriteOptionsMatchByOptions[Ba-z]*\s+options/.test(repo), "signatures still reference composite carriers instead of the unified WriteOptions");
  });

  test("write-path method signatures unify on the wide carrier — bulk methods take WriteOptions, never composites", () => {
    const repo = readFileSync(join(DAL_CS, "Generated", "Repository.cs"), "utf8");
    const updateAt = repo.indexOf("Task<TResult> Update<");
    assert.ok(updateAt >= 0, "the Update method missing");
    const sig = repo.slice(updateAt, updateAt + 400);
    assert.ok(/WriteOptions</.test(sig), "Update does not take the unified WriteOptions carrier");
    assert.ok(!sig.includes("MatchByOptions"), "Update still references a composite — the unification is incomplete");
  });

  test("the actor access sites compile-shape — options.actor direct access present, never a cast machinery residue", () => {
    const repo = readFileSync(join(DAL_CS, "Generated", "Repository.cs"), "utf8");
    assert.ok(repo.includes("options.actor"), "the actor access never reaches the mirror");
    assert.ok(!repo.includes("(AuditableWriteOptions)"), "a downcast to a sibling carrier survives — it would throw at runtime on base instances, a semantic inversion");
  });

  test("AuditableWriteOptions as a type reference collapses — no signature or member positions reference it in the generated surface", () => {
    const repo = readFileSync(join(DAL_CS, "Generated", "Repository.cs"), "utf8");
    const types = readFileSync(join(DAL_CS, "Generated", "DalTypes.cs"), "utf8");
    assert.ok(!/AuditableWriteOptions[<\s]/.test(repo), "AuditableWriteOptions references survive in Repository.cs");
    assert.ok(!/class AuditableWriteOptions/.test(types), "the AuditableWriteOptions class still emits as a sibling carrier — duck-contract violated by construction");
  });
});
