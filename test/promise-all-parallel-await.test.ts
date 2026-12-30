/**
 * CS-W65 increment-8 — the Promise.all heterogeneous parallel-await spec,
 * written BEFORE the implementation (spec-first doctrine). The end-user
 * result encoded executable:
 *
 *   sequenceAnalyze — the sequence health analysis surface (collision
 *   probe + conflict counting over the bound column) — blocked on the
 *   parallel query join `const [nextHit, conflicts] = await Promise.all([
 *   q.query(...), q.query(...)])` (reference repository.ts:1541). The two
 *   interrogations are independent and MUST travel concurrently on the
 *   driver — serializing them is a behavioral reduction, never a mirror.
 *   The mirror is the canonical heterogeneous C# idiom: hot task locals,
 *   Task.WhenAll join, per-task await extraction.
 *
 * The end-user measures:
 *
 *   1. the sequenceAnalyze Promise.all blocker leaves the coverage detail;
 *   2. positive emission evidence — Task.WhenAll materializes in the
 *      emission with the task-local shape;
 *   3. anti-vacuity — the member converts deeper or integrally, never
 *      dropped silently;
 *   4. boundedness — the neighboring frontiers untouched collateral-free.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";

function generate() {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  return results;
}

function repoCov(results: ReturnType<typeof generate>) {
  const cov = results.find((r) => r.coverage.source === REPOSITORY);
  assert.ok(cov, `coverage for ${REPOSITORY} missing`);
  return cov!;
}

function repoDetail(results: ReturnType<typeof generate>): string {
  const cov = repoCov(results);
  const symbols = (cov.coverage as unknown as { symbols: readonly { name: string; detail?: string }[] }).symbols;
  const repo = symbols.find((s) => s.name === "Repository");
  assert.ok(repo, "the Repository symbol missing from the coverage");
  return repo!.detail ?? "";
}

describe("CS-W65 increment-8 — Promise.all heterogeneous parallel await: the sequence analysis join", () => {
  test("the sequenceAnalyze Promise.all blocker leaves the coverage detail", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    assert.ok(
      !detail.includes("sequenceAnalyze body: unsupported construct: Promise.all"),
      `sequenceAnalyze still blocked on Promise.all — the parallel-await mirror never landed: ${detail.slice(0, 400)}`,
    );
  });

  test("positive emission evidence — Task.WhenAll materializes with the task-local shape", { timeout: 120_000 }, () => {
    const cov = repoCov(generate());
    const emitted = cov.emittedText ?? "";
    assert.ok(
      emitted.includes("global::System.Threading.Tasks.Task.WhenAll(") &&
        /var\s+nextHitTask\s*=/.test(emitted) &&
        /var\s+conflictsTask\s*=/.test(emitted),
      "the parallel join never reached the emission — the task locals or the WhenAll missing",
    );
  });

  test("anti-vacuity — the member converts deeper or integrally, never dropped silently", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    const cov = repoCov(generate());
    const emitted = cov.emittedText ?? "";
    if (!detail.includes("sequenceAnalyze body")) {
      assert.ok(
        !emitted.includes("unresolved conversion: Repository.sequenceAnalyze —"),
        "sequenceAnalyze left the detail while still a skeleton — the silent-drop signature",
      );
    }
  });

  test("boundedness — the neighboring frontiers untouched collateral-free", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    // terminal-state guard — the wave-close converted the entire Repository
    // frontier: the living sentinel is now the ABSENCE of any unresolved
    // enumeration. Strictly stronger than the member sentinels it replaces —
    // any future collateral regression re-breaking a member fires here.
    assert.ok(
      !/unresolved member/.test(detail),
      `the Repository integral state regressed — unresolved members reappeared collateral: ${detail.slice(0, 400)}`,
    );
  });
});
