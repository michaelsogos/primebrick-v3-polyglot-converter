/**
 * CS-W65 increment-4 — the object-destructuring rest-element mirror spec,
 * written BEFORE the implementation (spec-first doctrine). The end-user
 * result encoded executable:
 *
 *   findByPage — the pagination member of the Repository — blocked on the
 *   strip idiom `const { _total_records, ...rest } = x as any;`
 *   (repository.ts:999): extract the window-function computed column and
 *   keep the remainder object. One construct from integral conversion after
 *   increment-3 removed its cast blocker.
 *
 * The semantic truth the conversion encodes (census-closed in the lane
 * plan): the rows are ExtJsonObject in the mirror world; the strip is
 * copy-minus-keys — the reference NEVER mutates the source (destructuring
 * is pure), so the mirror enumerates-copies skipping the extracted keys;
 * the member extraction is the tree-channel GetOrNull — missing-key
 * tolerant exactly like the dynamic read it mirrors.
 *
 * The end-user measures:
 *
 *   1. the findByPage destructuring blocker leaves the coverage detail;
 *   2. positive emission evidence — no member-keyed skeleton marker, the
 *      strip mirror present in the generated body;
 *   3. anti-vacuity — the member converts deeper or stays measured, never
 *      dropped silently;
 *   4. boundedness — the destructuring-rest conversion applies ONLY with
 *      tree-channel emission over dynamic operands: the neighboring
 *      frontier members are untouched collateral-free.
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

describe("CS-W65 increment-4 — destructuring rest element: the strip idiom mirror", () => {
  test("the findByPage destructuring blocker leaves the coverage detail", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    assert.ok(
      !detail.includes("object destructuring rest element"),
      `findByPage still blocked on the rest element — the strip mirror never landed: ${detail.slice(0, 400)}`,
    );
  });

  test("positive emission evidence — findByPage converts with the copy-minus-keys strip", { timeout: 120_000 }, () => {
    const cov = repoCov(generate());
    const emitted = cov.emittedText ?? "";
    assert.ok(emitted.includes("FindByPage"), "the FindByPage member never reached the emission");
    assert.ok(
      !emitted.includes("unresolved conversion: Repository.findByPage"),
      "FindByPage still a skeleton — the strip never followed the blocker removal",
    );
    // the strip mirror evidence — the copy construction must exist in some
    // honest form: either the skip-enumeration or the copy-then-remove shape;
    // NEVER the mutation of the source row (the reference never mutates).
    const stripEvidence = emitted.includes("Remove(\"_total_records\")") || /foreach \(var \w+ in x\)/.test(emitted);
    assert.ok(stripEvidence, "the strip mirror never materialized — no Remove nor copy-enumeration evidence in the emission");
  });

  test("anti-vacuity — findByPage converts deeper or stays measured, never dropped silently", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    const cov = repoCov(generate());
    const emitted = cov.emittedText ?? "";
    if (!detail.includes("findByPage body")) {
      assert.ok(
        emitted.includes("FindByPage") && !emitted.includes("unresolved conversion: Repository.findByPage"),
        "findByPage left the detail without integral emission — the silent-drop signature",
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
