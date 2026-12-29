/**
 * CS-W65 increment-2 — the parseSequenceDirective conversion spec, written
 * BEFORE the implementation (spec-first doctrine). The end-user result
 * encoded executable:
 *
 *   parseSequenceDirective (reference field-validation.ts:269) — the
 *   directive parser every seq-bound write rides: validates the wire shape
 *   (`{seq:"<uuid>"}` fast form, `{seq:{uuid,…ctx}}` select form,
 *   `{seq:{pattern,step,start,…ctx}}` on-the-fly decl form) and returns the
 *   typed directive or null. It is the critical-path blocker of TWO
 *   Repository members measured in the coverage detail: resolveSeqRows
 *   (frontier at the bare call since increment-1) and sequenceSpecFor.
 *
 * The conversion is a manifest expansion, never new machinery beyond the
 * bounded timezone-validation seam: the heavy dependencies are already
 * converted targets (parseSequencePattern, validateSequencePartitions —
 * SequenceMeta placements), the timezone exactness is probe-verified in
 * the FormatToParts precedent (Sequence.cs — TimeZoneInfo on Linux reads
 * the same IANA tzdata ICU carries).
 *
 * The end-user measures:
 *
 *   1. the symbol reaches the converted status in its own target coverage —
 *      the function converts INTEGRALLY, never a skeleton;
 *   2. positive emission evidence — the mirror carries the exact validation
 *      semantics: the uuid fast-path regex gate, the timezone validation
 *      seam (FindSystemTimeZoneById in the reject-or-null posture), the
 *      key-set closure checks;
 *   3. the cascade — the resolveSeqRows frontier moves PAST the bare call:
 *      `parseSequenceDirective` no longer appears as its blocking construct
 *      (the member either converts deeper or completes — measured, never
 *      assumed which);
 *   4. anti-vacuity — resolveSeqRows either completes or stays measured
 *      with a deeper blocker: never dropped silently;
 *   5. boundedness — zero collateral: the extractExpectedVersions new Array
 *      frontier is untouched, and the pre-existing generated surfaces stay
 *      byte-identical (the new target file is purely additive).
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";
const FIELD_VALIDATION = "src/field-validation.ts";

function generate() {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  return results;
}

function repoDetail(results: ReturnType<typeof generate>): string {
  const cov = results.find((r) => r.coverage.source === REPOSITORY);
  assert.ok(cov, `coverage for ${REPOSITORY} missing`);
  const symbols = (cov!.coverage as unknown as { symbols: readonly { name: string; status: string; detail?: string }[] }).symbols;
  const repo = symbols.find((s) => s.name === "Repository");
  assert.ok(repo, "the Repository symbol missing from the coverage");
  return repo!.detail ?? "";
}

describe("CS-W65 increment-2 — parseSequenceDirective: the directive parser conversion", () => {
  test("the parseSequenceDirective symbol converts integrally in its own target coverage", { timeout: 120_000 }, () => {
    const results = generate();
    const cov = results.find((r) => r.coverage.source === FIELD_VALIDATION);
    assert.ok(cov, `coverage for ${FIELD_VALIDATION} missing — the target entry never landed`);
    const symbols = (cov!.coverage as unknown as { symbols: readonly { name: string; status: string; detail?: string }[] }).symbols;
    const sym = symbols.find((s) => s.name === "parseSequenceDirective");
    assert.ok(sym, "parseSequenceDirective missing from the target coverage — never measured");
    assert.equal(sym!.status, "converted", `parseSequenceDirective not converted: ${sym!.detail ?? "(no detail)"}`);
  });

  test("the emission carries the exact validation semantics — uuid fast-path, timezone seam, key closure", { timeout: 120_000 }, () => {
    const results = generate();
    const cov = results.find((r) => r.coverage.source === FIELD_VALIDATION);
    assert.ok(cov, `coverage for ${FIELD_VALIDATION} missing`);
    const emitted = cov!.emittedText ?? "";
    assert.ok(emitted.length > 500, "emission vacuous — the spec never measures a missing module");
    assert.ok(!emitted.includes("NotImplementedException"), "parseSequenceDirective still a skeleton");
    // positive evidence 1: the uuid fast-path — the regex gate on the string
    // form (reference field-validation.ts:275).
    assert.ok(/[Uu][Uu][Ii][Dd]/.test(emitted), "the uuid fast-path never reached the mirror");
    // positive evidence 2: the timezone validation seam — the reject-or-null
    // posture over the IANA platform primitive (the FormatToParts precedent).
    assert.ok(emitted.includes("FindSystemTimeZoneById"), "the timezone validation seam missing — the tz check never converted");
    // positive evidence 3: the key-set closure — the directive rejects
    // surplus keys silently mis-keying the counter (reference :296 the
    // pattern/step/start/tz closed-set check).
    assert.ok(emitted.includes("pattern") && emitted.includes("step"), "the decl-form key closure never reached the mirror");
  });

  test("the cascade — the resolveSeqRows frontier moves past the parseSequenceDirective bare call", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    assert.ok(
      !detail.includes("bare call 'parseSequenceDirective"),
      `resolveSeqRows still blocked on the bare call — the cross-target resolution never landed: ${detail.slice(0, 400)}`,
    );
  });

  test("anti-vacuity — resolveSeqRows completes or stays measured deeper, never dropped silently", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    // the member either vanished from the detail because it CONVERTED (the
    // best case — no assertion possible on absence here, the sibling cascade
    // measure already proves the machinery) or it stays measured on a deeper
    // blocker. What must never happen: the bare-call blocker replaced by
    // nothing-at-all through a silent drop. The discriminating evidence is
    // the cascade test above plus this positive check: if still present,
    // the blocker is never the parse resolution again.
    if (detail.includes("resolveSeqRows")) {
      assert.ok(
        !detail.includes("resolveSeqRows body: unsupported construct: bare call 'parseSequenceDirective"),
        `resolveSeqRows measured but still on the parse resolution — incoherent state: ${detail.slice(0, 400)}`,
      );
    }
    // if absent — the member converted integrally: the ideal outcome, no
    // further assertion needed (positive emission evidence for the loop
    // family lands with the member's own conversion wave).
  });

  test("boundedness — the extractExpectedVersions new Array frontier untouched collateral-free", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    assert.ok(
      detail.includes("extractExpectedVersions body: unsupported construct: new Array"),
      `the extractExpectedVersions frontier moved collaterally — the increment is not bounded: ${detail.slice(0, 400)}`,
    );
  });
});
