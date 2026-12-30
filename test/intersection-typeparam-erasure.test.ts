/**
 * CS-W65 increment-3 — the type-param intersection erasure spec, written
 * BEFORE the implementation (spec-first doctrine). The end-user result
 * encoded executable:
 *
 *   vectorSearch and findByPage — two Repository members blocked on the
 *   SAME construct family: `TResult & { …optional computed columns… }`
 *   intersections in type positions (vectorSearch signature return
 *   `Promise<Array<TResult & { similarity?: number; distance?: number }>>`,
 *   findByPage body cast `as Array<TResult & { _total_records?: bigint }>`).
 *
 * The semantic truth the conversion encodes (census-closed in the lane
 * plan): the intersection refinement has ZERO runtime presence — it is a
 * compile-time narrowing annotation over rows the mirror world carries
 * dynamically (HydrateEntityRows returns List<ExtJsonObject> in the mirror
 * — ColumnPgIo.cs:354). The erasure to the head type is behaviorally exact
 * in mirror-world BY CONSTRUCTION, the same ratified doctrine as keyof
 * erasure (convert-expr.ts:650) and the string-or-array union erasure
 * (convert-class.ts M2) — never a new invention.
 *
 * The end-user measures:
 *
 *   1. the vectorSearch signature blocker leaves the coverage detail;
 *   2. the findByPage body blocker leaves the coverage detail;
 *   3. positive emission evidence — the mirror carries the vectorSearch
 *      conversion with the dynamic computed-column access shape;
 *   4. anti-vacuity — the members convert deeper or stay measured, never
 *      dropped silently;
 *   5. boundedness — the named-type intersection family
 *      (sequenceReviveAxesUpdate `ValidationError & {…}`) and the
 *      extractExpectedVersions new Array frontier are untouched: the
 *      type-param case is the ONLY intersection shape this increment
 *      admits.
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
  const symbols = (cov.coverage as unknown as { symbols: readonly { name: string; status: string; detail?: string }[] }).symbols;
  const repo = symbols.find((s) => s.name === "Repository");
  assert.ok(repo, "the Repository symbol missing from the coverage");
  return repo!.detail ?? "";
}

describe("CS-W65 increment-3 — type-param intersection erasure: the computed-column refinement family", () => {
  test("the vectorSearch signature blocker leaves the coverage detail", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    assert.ok(
      !detail.includes("return type of vectorSearch"),
      `vectorSearch still blocked at the signature — the intersection erasure never landed: ${detail.slice(0, 400)}`,
    );
  });

  test("the findByPage body blocker leaves the coverage detail", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    assert.ok(
      !detail.includes("findByPage body: unsupported construct: type fallback 'Array<TResult &"),
      `findByPage still blocked on the cast intersection — the erasure never reached the fallback channel: ${detail.slice(0, 400)}`,
    );
  });

  test("positive emission evidence — vectorSearch converts with the dynamic computed-column shape", { timeout: 120_000 }, () => {
    const cov = repoCov(generate());
    const emitted = cov.emittedText ?? "";
    assert.ok(emitted.includes("VectorSearch"), "the VectorSearch member never reached the emission");
    // the oracle shape repaired after the first red-green cycle: a regex
    // scanning forward from the member name crosses member boundaries
    // (`[^{]*` spans closing braces and doc comments — it matched the
    // findByPage skeleton downstream and reported a converted member as
    // skeletonized). The precise oracle is the member-keyed skeleton
    // marker the emitter itself writes, plus positive deep-body evidence.
    assert.ok(
      !emitted.includes("unresolved conversion: Repository.vectorSearch"),
      "VectorSearch still a skeleton — the signature converts but the body never followed",
    );
    assert.ok(
      emitted.includes("VectorSearchQuery"),
      "the vectorSearch body never reached the query-build seam — the conversion is shallower than the measured integral",
    );
    // the discrimination honesty oracle — measured during the first green:
    // `Array.isArray(queryVector)` over the `number[] | string` union is the
    // RUNTIME discriminator of the vector-literal shape, never a vacuous
    // test. The isArrayTyped textual heuristic (`endsWith("[]")`) fired on
    // the union print because the array member prints last — folding the
    // test to constant true would take the array branch for string inputs,
    // a behavioral divergence. The honest mirror is the is-pattern.
    assert.ok(
      !emitted.includes("var vectorLiteral = true ?"),
      "the Array.isArray discrimination folded to constant true — string query vectors would take the array branch (the union-print heuristic leak)",
    );
  });

  test("anti-vacuity — both members convert deeper or stay measured, never dropped silently", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    const cov = repoCov(generate());
    const emitted = cov.emittedText ?? "";
    // vectorSearch either converts (positive evidence in the sibling test)
    // or stays measured on a deeper construct — never absent without cause.
    if (detail.includes("vectorSearch")) {
      assert.ok(
        detail.includes("vectorSearch body: unsupported construct:") || detail.includes("vectorSearch: unsupported"),
        `vectorSearch measured on an incoherent state: ${detail.slice(0, 400)}`,
      );
    } else {
      assert.ok(emitted.includes("VectorSearch"), "vectorSearch left the detail without emission — the silent-drop signature");
    }
    if (!detail.includes("findByPage body")) {
      assert.ok(emitted.includes("FindByPage"), "findByPage left the detail without emission — the silent-drop signature");
    }
  });

  test("boundedness — the named-type intersection and new Array frontiers untouched collateral-free", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    assert.ok(
      detail.includes("sequenceReviveAxesUpdate body: unsupported construct: type fallback 'ValidationError &"),
      `the named-type intersection frontier moved collaterally — the increment is not bounded to the type-param case: ${detail.slice(0, 400)}`,
    );
    assert.ok(
      detail.includes("uniqueConflictGroups body: unsupported construct: TypeAliasDeclaration"),
      `the neighboring frontier (uniqueConflictGroups) moved collaterally — the increment is not bounded: ${detail.slice(0, 400)}`,
    );
  });
});
