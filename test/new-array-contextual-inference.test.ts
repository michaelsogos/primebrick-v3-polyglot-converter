/**
 * CS-W65 increment-7 — the new Array(len) contextual-inference spec, written
 * BEFORE the implementation (spec-first doctrine). The end-user result
 * encoded executable:
 *
 *   extractExpectedVersions — the bulk-write version guard extraction,
 *   invoked by every auditable bulk write (deleteMany/hardDeleteMany
 *   measured in the generated corpus) — blocked on the length-preallocated
 *   array construction written WITHOUT the explicit type argument. The
 *   checker reports the constructor as any[] (the lib declares it so —
 *   probe-measured in the lane plan): the element type truth lives in the
 *   variable annotation. The mirror is the null-filled exact-length list,
 *   the existing machinery doctrine.
 *
 * The end-user measures:
 *
 *   1. the extractExpectedVersions blocker leaves the coverage detail;
 *   2. positive emission evidence — the exact-length list materializes
 *      with the double element type the frame declares;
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

describe("CS-W65 increment-7 — new Array(len) contextual inference: the version-guard preallocation", () => {
  test("the extractExpectedVersions blocker leaves the coverage detail", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    assert.ok(
      !detail.includes("extractExpectedVersions body: unsupported construct: new Array"),
      `extractExpectedVersions still blocked on new Array — the contextual inference never landed: ${detail.slice(0, 400)}`,
    );
  });

  test("positive emission evidence — the exact-length list materializes with the double element", { timeout: 120_000 }, () => {
    const cov = repoCov(generate());
    const emitted = cov.emittedText ?? "";
    assert.ok(
      emitted.includes("List<double>") && !emitted.includes("unresolved conversion: Repository.extractExpectedVersions —"),
      "the preallocated versions list never reached the emission — the member is still a skeleton",
    );
  });

  test("anti-vacuity — the member converts deeper or integrally, never dropped silently", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    const cov = repoCov(generate());
    const emitted = cov.emittedText ?? "";
    if (!detail.includes("extractExpectedVersions body")) {
      assert.ok(
        !emitted.includes("unresolved conversion: Repository.extractExpectedVersions —"),
        "extractExpectedVersions left the detail while still a skeleton — the silent-drop signature",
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
