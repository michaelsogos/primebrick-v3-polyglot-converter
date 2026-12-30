/**
 * CS-W65 increment-1 — the indexed-forEach mirror spec, written BEFORE the
 * implementation (spec-first doctrine). The end-user result encoded
 * executable:
 *
 *   `rows.forEach((rec, i) => { … })` — statement-position, block-bodied,
 *   index-carrying array iteration (reference repository.ts:2016, :2039
 *   nested, :3106 — the complete in-target census; field-validation.ts
 *   sites are out of perimeter, the module is not a conversion target).
 *   C# has no forEach instance method on List<T>-mirrored arrays; the exact
 *   mirror is the indexed for-loop — same iteration order, same index
 *   semantics, the element re-bound per iteration:
 *
 *     for (int i = 0; i < rows.Count; i++)
 *     {
 *         var rec = rows[i];
 *         …
 *     }
 *
 *   The `int` counter follows the lane's numeric-loop idiom (measured in
 *   the existing emission at the bulk-batch loops). Bounded: exactly the
 *   measured shape converts — statement position, single arrow argument,
 *   exactly two parameters, block body, side-effect-free receiver. Any
 *   other shape (non-indexed, expression-bodied, expression-position,
 *   effectful receiver) stays loud with its precise construct name.
 *
 * The end-user measure is the coverage-detail frontier — the precision
 * doctrine (round-15 wave-G inc-7 spec): individual methods never appear
 * as symbols; Repository is ONE symbol whose detail aggregates unresolved
 * members as `name body: unsupported construct: …` entries separated by
 * `;`. Since resolveSeqRows carries FURTHER unresolved constructs behind
 * the forEach (the parseSequenceDirective bare call family — CS-W65
 * increment-2 territory), the member cannot leave the detail in this
 * increment. The honest measure of the frontier advancing:
 *
 *   1. the `rows.forEach` blocker text disappears from the detail —
 *      conversion no longer stops at the loop;
 *   2. resolveSeqRows is STILL measured in the detail — the anti-vacuity
 *      anchor: conversion went DEEPER into the body, the member was never
 *      dropped silently (a silent drop would vacuously satisfy measure 1);
 *   3. boundedness regression oracle: the neighboring frontier blocker
 *      (`new Array` — increment-4 territory) is untouched — no collateral.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";

function generate() {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const cov = results.find((r) => r.coverage.source === REPOSITORY);
  assert.ok(cov, `coverage for ${REPOSITORY} missing`);
  return cov!;
}

function repoDetail(cov: ReturnType<typeof generate>): string {
  // the real coverage shape — see the header doctrine: ONE symbol, detail
  // aggregates the unresolved members. The spec never measures a structure
  // it has not probed.
  const symbols = (cov.coverage as unknown as { symbols: readonly { name: string; status: string; detail?: string }[] }).symbols;
  const repo = symbols.find((s) => s.name === "Repository");
  assert.ok(repo, "the Repository symbol missing from the coverage — the spec never measures a missing class");
  return repo!.detail ?? "";
}

describe("CS-W65 increment-1 — indexed forEach: the statement-position loop mirror", () => {
  test("the rows.forEach blocker leaves the resolveSeqRows frontier — conversion no longer stops at the loop", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    assert.ok(
      !detail.includes("resolveSeqRows body: unsupported construct: rows.forEach"),
      `the forEach blocker still stops resolveSeqRows — the mirror never landed: ${detail.slice(0, 400)}`,
    );
  });

  test("resolveSeqRows stays measured — conversion went deeper into the body, never a silent drop", { timeout: 120_000 }, () => {
    const cov = generate();
    const detail = repoDetail(cov);
    // anti-vacuity anchor: if the member vanished from the detail entirely
    // the first measure would pass vacuously. The member must still be
    // measured as unresolved-on-a-deeper-construct — the only honestly
    // reachable state this increment (the parseSequenceDirective family
    // behind the loop is increment-2 territory, censused unresolved).
    // oracle amended forward at CS-W65 inc-2 close (evidence-driven, documented):
    // the impossibility premise expired — increment-2 converted the
    // parseSequenceDirective family and the member completed INTEGRALLY, the
    // exact cascade the wave design predicted. The anti-vacuity measure is
    // unchanged in substance — never a silent drop — but the reachable states
    // are now two: measured-deeper OR fully-converted. The conversion state
    // is pinned by positive emission evidence (the body exists and is wired
    // into the create path), which a silent drop can never produce.
    if (!detail.includes("resolveSeqRows body: unsupported construct:")) {
      const emitted = cov.emittedText ?? "";
      assert.ok(
        emitted.includes("ResolveSeqRows") && emitted.includes("seqBound"),
        `resolveSeqRows left the coverage detail WITHOUT positive emission evidence — the silent-drop signature: ${detail.slice(0, 400)}`,
      );
    }
  });

  test("boundedness — the neighboring frontier is untouched collateral-free", { timeout: 120_000 }, () => {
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
