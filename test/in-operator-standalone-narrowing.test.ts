/**
 * CS-W65 increment-6 — the standalone in-operator narrowing spec, written
 * BEFORE the implementation (spec-first doctrine). The end-user result
 * encoded executable:
 *
 *   sequenceSpecFor — THE titular member of the wave, the sequence-spec
 *   resolution at the heart of the write-path — blocked on the standalone
 *   shape discrimination `"uuid" in s`. The receiver is physically an
 *   ExtJsonObject at runtime in the mirror world (parse-proven census,
 *   lane plan): key presence is genuine runtime information, so the exact
 *   mirror is the tree-channel membership test — never a fold, never a bet.
 *
 * The end-user measures:
 *
 *   1. the sequenceSpecFor in-operator blocker leaves the coverage detail;
 *   2. positive emission evidence — the membership test materializes in the
 *      cast channel form established by the sequenceRevive precedent;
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

describe("CS-W65 increment-6 — standalone in-operator narrowing: the sequenceSpecFor discrimination", () => {
  test("the sequenceSpecFor in-operator blocker leaves the coverage detail", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    assert.ok(
      !detail.includes("sequenceSpecFor body: unsupported construct: in operator"),
      `sequenceSpecFor still blocked on the in operator — the narrowing mirror never landed: ${detail.slice(0, 400)}`,
    );
  });

  test("positive emission evidence — the membership test materializes in the cast channel form", { timeout: 120_000 }, () => {
    const cov = repoCov(generate());
    const emitted = cov.emittedText ?? "";
    assert.ok(
      emitted.includes('.ContainsKey("uuid")'),
      "the uuid membership test never reached the emission — the narrowing mirror is absent",
    );
  });

  test("anti-vacuity — the member converts deeper or integrally, never dropped silently", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    const cov = repoCov(generate());
    const emitted = cov.emittedText ?? "";
    if (!detail.includes("sequenceSpecFor body")) {
      assert.ok(
        !emitted.includes("unresolved conversion: Repository.sequenceSpecFor \u2014"),
        "sequenceSpecFor left the detail while still a skeleton — the silent-drop signature",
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
