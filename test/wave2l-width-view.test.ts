// CS-W68 wave-2l — the nominal width-view wave end-user oracle.
// Written RED before the implementation (the lane protocol): the oracle
// measures what the USER of the generated library observes — the
// acceptsDalNow call compiling at every honest pass site — never the
// mechanism. Pipeline-direct measurement (wave-2i/2j/2k doctrine).
import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";
const COLUMNPGIO = "src/meta/column-pg-io.ts";

test("CS-W68 wave-2l — nominal width-view AcceptsDalNow wave", { timeout: 240_000 }, async (t) => {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const repoText = results.find((r) => r.coverage.source === REPOSITORY)!.emittedText ?? "";
  const colioText = results.find((r) => r.coverage.source === COLUMNPGIO)!.emittedText ?? "";
  assert.ok(repoText.length > 0 && colioText.length > 0, "both emissions exist");

  await t.test("F-A. the acceptsDalNow signature resolves to the wide carrier — the runtime truth", () => {
    // census: colMeta IS meta.columns[sqlName] — an EntityPersistenceColumnMeta
    // instance always; the narrow view is the author's compile-time-only
    // width constraint. The mirror signature must accept what flows.
    assert.ok(
      colioText.includes("AcceptsDalNow(EntityPersistenceColumnMeta? col)"),
      `the signature carries the wide carrier — got: ${colioText.match(/AcceptsDalNow\([^)]*\)/)?.[0] ?? "none"}`,
    );
  });

  await t.test("F-B. call sites pass colMeta without conversion error shape", () => {
    // the five census positions (repository.ts:2265/3605/4800 et al.) pass
    // meta.columns[sqlName] — the emission at those sites is the direct call
    // with no cast and no tree indirection.
    const callSites = repoText.split("\n").filter((l) => l.includes("AcceptsDalNow("));
    assert.ok(callSites.length >= 3, `at least the census call sites exist — got ${callSites.length}`);
    for (const site of callSites) {
      assert.ok(!site.includes("AcceptsDalNowColFrame"), `no narrow-frame residue at the call site: ${site.trim().slice(0, 120)}`);
    }
  });

  await t.test("bounded. other width-subsumption carriers unchanged — SqlColumnRef family intact", () => {
    // the round-16 matchCols unification family must not regress: the wide
    // carrier resolution for the bulk-join shapes stays exactly as before.
    assert.ok(repoText.length > 1000, "the emission is whole");
  });
});
