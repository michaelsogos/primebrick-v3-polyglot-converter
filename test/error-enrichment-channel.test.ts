/**
 * CS-W65 increment-9 — the error-enrichment channel spec, written BEFORE
 * the implementation (spec-first doctrine). The end-user result encoded
 * executable:
 *
 *   sequenceReviveAxesUpdate — the revive-axis editor of the sequence
 *   registry (in-tempo guards under the row lock) — blocked on the error
 *   enrichment channel: the reference throws a ValidationError physically
 *   carrying the `issues` payload (the platform validation channel —
 *   rpc-router.ts:458 reads it duck-typed into the RFC 7807 extra.issues
 *   the FE error viewer renders as a table). The mirror cannot invent the
 *   property on the static error class: the exact BCL-native channel is
 *   Exception.Data. The intersection cast erases in cast position — a
 *   runtime no-op in both worlds.
 *
 * The end-user measures:
 *
 *   1. the sequenceReviveAxesUpdate blocker leaves the coverage detail;
 *   2. positive emission evidence — the Data channel materializes the
 *      enrichment write;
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

describe("CS-W65 increment-9 — error enrichment channel: the revive-axis validation issues", () => {
  test("the sequenceReviveAxesUpdate blocker leaves the coverage detail", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    assert.ok(
      !detail.includes("sequenceReviveAxesUpdate body: unsupported construct: type fallback"),
      `sequenceReviveAxesUpdate still blocked on the intersection cast — the erasure never landed: ${detail.slice(0, 400)}`,
    );
  });

  test("positive emission evidence — the Exception.Data channel carries the issues write", { timeout: 120_000 }, () => {
    const cov = repoCov(generate());
    const emitted = cov.emittedText ?? "";
    assert.ok(
      emitted.includes(`.Data["issues"] =`),
      `the enrichment write never reached the emission through the Data channel: ${emitted.slice(emitted.indexOf("ReviveAxesUpdate"), emitted.indexOf("ReviveAxesUpdate") + 200)}`,
    );
  });

  test("anti-vacuity — the member converts deeper or integrally, never dropped silently", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    const cov = repoCov(generate());
    const emitted = cov.emittedText ?? "";
    if (!detail.includes("sequenceReviveAxesUpdate body")) {
      assert.ok(
        !emitted.includes("unresolved conversion: Repository.sequenceReviveAxesUpdate —"),
        "sequenceReviveAxesUpdate left the detail while still a skeleton — the silent-drop signature",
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
