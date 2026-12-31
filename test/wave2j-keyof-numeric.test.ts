// CS-W68 wave-2j — the keyof/numeric wide wave end-user oracle.
// Written RED before the implementation (the lane protocol): the oracle
// measures what the USER of the generated library observes — compile-clean
// member access, numeric conversions at the call boundary, guard-proven
// unwraps — never the mechanism that produces it. Pipeline-direct measurement
// (the wave-2i doctrine): in-memory emission, geometry-independent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";
const RAMINDEX = "src/query/ram-index.ts";

function generate(source: string) {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  return results.find((r) => r.coverage.source === source);
}

test("CS-W68 wave-2j — keyof/numeric wide wave", { timeout: 240_000 }, async (t) => {
  const repoText = generate(REPOSITORY)!.emittedText ?? "";
  const ramText = generate(RAMINDEX)!.emittedText ?? "";
  assert.ok(repoText.length > 0, "the repository emission exists");
  assert.ok(ramText.length > 0, "the ram-index emission exists");

  await t.test("F-A. keyof arms on object-mirrored receivers tree-read — never direct member access on object", () => {
    // the census specimen: s is the collapsed-union receiver, prev the query
    // row — the switch arms must read the tree, per-key, compile-time literal
    const armTreeReads = repoText.includes('GetOrNull("sez")') && repoText.includes('GetOrNull("sez2")') && repoText.includes('GetOrNull("sez3")');
    assert.ok(armTreeReads, "the sez/sez2/sez3 keys are tree-read on the collapsed-union positions");
    // the broken emission was the switch-arm direct form on a receiver whose
    // mirror is object — the compile gate rejects it there
    assert.ok(!/=> s\.sez\b/.test(repoText), "no direct s.sez access on the collapsed-union receiver");
    assert.ok(!/=> prev\.sez\b/.test(repoText), "no direct prev.sez access on the tree-row receiver");
  });

  await t.test("F-A-bounded. keyof arms on typed-carrier receivers keep direct member access", () => {
    // the SequenceRowSpec/SeqAnalyzeSpec carrier positions compile green
    // TODAY with direct access: the wave must never regress them into
    // tree-probing — the carrier IS the runtime truth there
    assert.ok(/=> spec\.sez\b/.test(repoText), "direct spec.sez member access preserved on the typed carrier");
  });

  await t.test("F-B. long→int call boundary — the affected-rows arguments carry the explicit conversion", () => {
    const sites = repoText.split("\n").filter((l) => l.includes("this.EmitBulkEntityEvents("));
    assert.ok(sites.length >= 5, `the EmitBulkEntityEvents call sites exist (${sites.length})`);
    for (const site of sites) {
      assert.ok(/\(int\)/.test(site), `every bulk-events call carries the int conversion: ${site.trim().slice(0, 110)}`);
    }
  });

  await t.test("F-B2. the BulkResult construction narrows the affected-count member entries", () => {
    // the same width mismatch at the objinit boundary: BulkResult.affected is
    // int in the mirror — the entry carries the conversion exactly once
    const inits = repoText.split("\n").filter((l) => l.includes("new BulkResult"));
    assert.ok(inits.length > 0, "the BulkResult constructions exist");
    const affectedInits = inits.filter((l) => /affected = (?!0\b)/.test(l) && !/affected = \(int\)/.test(l));
    assert.equal(affectedInits.length, 0, `no un-narrowed affected entry survives: ${affectedInits[0]?.trim().slice(0, 110) ?? ""}`);
  });

  await t.test("F-C. bigint guard-proven narrowing at the indexer-write boundary", () => {
    // ram-index.ts:160-164 — version is optional bigint, flow-proven non-null
    // inside the guard: the mirror indexer write carries .Value
    assert.ok(/versionByUuid\[uuid\] = version\.Value/.test(ramText), "the indexer write unwraps the guard-proven nullable");
  });
});
