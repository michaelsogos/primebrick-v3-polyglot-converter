/**
 * CS-W65 increment-5 — the string-literal union erasure spec, written
 * BEFORE the implementation (spec-first doctrine). The end-user result
 * encoded executable:
 *
 *   sequenceRevive — the sequence-revival member of the Repository —
 *   blocked on the cast `prev.revive_slot as "sez" | "sez2" | "sez3"`.
 *   The union is the compile-time refinement of the string domain: slot
 *   is consumed as a dynamic property key in every position (census-closed
 *   in the lane plan) — the same ratified doctrine as the keyof erasure,
 *   the registered string-union alias collapse and the EntityWriteAction
 *   collapse. Never a new invention.
 *
 * The end-user measures:
 *
 *   1. the sequenceRevive union blocker leaves the coverage detail;
 *   2. positive emission evidence — the member reaches the emission with
 *      its real body, never a skeleton;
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

describe("CS-W65 increment-5 — string-literal union erasure: the property-key vocabulary family", () => {
  test("the sequenceRevive union blocker leaves the coverage detail", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    assert.ok(
      !detail.includes("type fallback '\"sez\" | \"sez2\" | \"sez3"),
      `sequenceRevive still blocked on the literal union — the erasure never landed: ${detail.slice(0, 400)}`,
    );
  });

  test("positive emission evidence — sequenceRevive reaches the emission, never a skeleton", { timeout: 120_000 }, () => {
    const cov = repoCov(generate());
    const emitted = cov.emittedText ?? "";
    assert.ok(emitted.includes("SequenceRevive"), "the SequenceRevive member never reached the emission");
    assert.ok(
      !emitted.includes("unresolved conversion: Repository.sequenceRevive —"),
      "SequenceRevive still a skeleton — the union converts but the body never followed",
    );
  });

  test("anti-vacuity — the member converts deeper or integrally, never dropped silently", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    const cov = repoCov(generate());
    const emitted = cov.emittedText ?? "";
    if (!detail.includes("sequenceRevive body")) {
      assert.ok(
        emitted.includes("SequenceRevive") && !emitted.includes("unresolved conversion: Repository.sequenceRevive —"),
        "sequenceRevive left the detail without integral emission — the silent-drop signature",
      );
    }
  });

  test("boundedness — the neighboring frontiers untouched collateral-free", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    assert.ok(
      detail.includes("uniqueConflictGroups body: unsupported construct: TypeAliasDeclaration"),
      `the neighboring frontier (uniqueConflictGroups) moved collaterally — the increment is not bounded: ${detail.slice(0, 400)}`,
    );
    assert.ok(
      detail.includes("sequenceReviveAxesUpdate body: unsupported construct: type fallback 'ValidationError &"),
      `the named-type intersection frontier moved collaterally — the increment is not bounded: ${detail.slice(0, 400)}`,
    );
  });
});
