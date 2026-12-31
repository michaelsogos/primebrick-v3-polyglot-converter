/**
 * CS-W03 batch 13 round-7 — the nullability-plumbing spec, written BEFORE
 * the implementation (spec-first doctrine). The end-user result encoded
 * executable:
 *
 *   the mirror's nullability tells the truth in both directions:
 *
 *   1. OPTIONAL PARAMETERS are nullable — `tz?: string` in the reference
 *      means the caller may pass undefined; the mirror `string tz` non-null
 *      was a type lie (measured root cause: the question token lives on the
 *      parameter declaration, never on the type node, and the conversion
 *      only read the type node). CS8604 family.
 *
 *   2. CONSTRUCTOR-ENFORCED PRESENCE is asserted, never assumed — inside
 *      the discriminator guard the case-specific members are present by
 *      construction (TS static typing rejects incomplete construction).
 *      The flattened carrier carries them nullable; the read positions
 *      carry the null-forgiving extraction — `!.Value` for value members
 *      (probe-verified: the only shape that both compiles strict-clean AND
 *      preserves the throw-on-impossible semantics of .Value), `!` for
 *      reference members. NEVER blanket: members present in every union
 *      case (kind) are non-nullable in the flattened carrier and must stay
 *      clean — the precision probe is part of this spec.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { generatePipeline } from "./pipeline.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SEQUENCE_SOURCE = "src/sequence.ts";

function generate() {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const cov = results.find((r) => r.coverage.source === SEQUENCE_SOURCE);
  assert.ok(cov, `coverage for ${SEQUENCE_SOURCE} missing`);
  return cov!;
}

describe("round-7 nullability plumbing — the mirror nullability tells the truth", () => {
  test("optional parameters convert nullable — the question token reaches the mirror", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous — the spec never measures a missing module");
    // CS-W68 wave-2n oracle-update: M1 lands the optional-parameter default
    // marker — the correct C# mirror of `tz?:` is `string? tz = null` (the
    // default is what makes omitting callers compile, the CS7036 fix). The
    // regexes pin the exact post-M1 shape, strictly stronger than before.
    assert.ok(
      /DateParts\(global::System\.DateTimeOffset at, string\? tz = null\)/.test(emission),
      "DateParts tz is not nullable-with-default — the reference declares `tz?: string`, a non-null mirror param is a type lie (the `tz ?? \"UTC\"` body proves nullability is semantic)",
    );
    assert.ok(
      /TokenCtx\(SequenceTokenContext\? ctx = null\)/.test(emission),
      "TokenCtx ctx is not nullable-with-default — the reference declares `ctx?:` and the example delegates already type it nullable (Func<SequenceTokenContext?, string>)",
    );
  });

  test("value-member presence extraction carries the null-forgiving — probe-verified shape", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    // positive probe — the interval-count read inside the discriminator
    // guard asserts presence: `!.Value` is the only shape compiling
    // strict-clean while preserving throw-on-impossible (probe-verified in
    // the pinned container; bare .Value warns CS8629, the cast warns too)
    assert.ok(
      /spec\.count!\.Value/.test(emission),
      "spec.count extraction does not carry the null-forgiving — bare .Value warns CS8629 under strict nullability, and GetValueOrDefault is the worse lie (a silent zero)",
    );
    assert.ok(
      /iv\.count!\.Value/.test(emission),
      "iv.count extraction does not carry the null-forgiving",
    );
    // negative probe — no bare .Value extraction survives on union members
    const bareLeaks = emission.match(/(?:spec|iv|seg)\.\w+(?<!!)\.Value/g) ?? [];
    assert.equal(
      bareLeaks.length,
      0,
      `bare .Value extractions survive: ${bareLeaks.join("; ")} — they warn CS8629 under strict nullability, blocking compile inclusion`,
    );
  });

  test("reference-member presence is asserted — and NEVER blankly: kind stays clean", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    // positive probes — case-specific reference members assert presence
    // inside the guard: unit in the frame construction, token at the render
    // dispatch — both constructor-enforced positions
    assert.ok(
      /unit = spec\.unit!/.test(emission),
      "spec.unit read does not assert presence — the flattened member is nullable, the frame member is not (CS8601)",
    );
    assert.ok(
      /RenderTimeToken\(seg\.token!/.test(emission) || /RenderTimeToken\(seg\.token!,/.test(emission),
      "seg.token at the render dispatch does not assert presence — CS8604 family",
    );
    // the precision probe — the anti-blanket proof: `kind` is present in
    // EVERY union case, non-nullable in the flattened carrier — a `!` on it
    // is blanket noise, and its absence proves the extraction is
    // registry-directed, never indiscriminate
    assert.ok(
      !/spec\.kind!/.test(emission) && !/seg\.kind!/.test(emission),
      "kind carries a null-forgiving — the extraction is firing blankly; kind is present in every union case and never needs assertion",
    );
  });
});
