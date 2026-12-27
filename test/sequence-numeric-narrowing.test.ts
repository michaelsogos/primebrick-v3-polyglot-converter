/**
 * CS-W03 batch 13 round-6 — the numeric-narrowing spec, written BEFORE the
 * implementation (spec-first doctrine). The end-user result encoded
 * executable:
 *
 *   every numeric value in the sequence module is integer-domain by
 *   construction — digit-only provenance (Intl numeric/2-digit parts are
 *   digit strings by platform contract, regex captures are [0-9]+ groups),
 *   explicit validation (the reference itself rejects non-integer widths),
 *   small-count arithmetic. The mirror reflects the domain: numeric carrier
 *   members are int (never double), and double-typed arithmetic narrows
 *   with explicit (int) casts exactly at the value-flow boundaries where
 *   the integer domain is declared — objinit entries, call arguments,
 *   validated assignments. The truncation is exact on every reachable path
 *   because the fractional domain is unreachable by construction.
 *
 *   ONE position is exempt by design and the spec pins it: the width parse
 *   `w` stays double — the reference validates `!Number.isInteger(w)` and
 *   an int parse would render the enforcement vacuous AND diverge the error
 *   path (FormatException vs the reference's descriptive error). The
 *   narrowing happens at the validated assignment instead.
 *
 * The compile-layer measure of this round is the deep-census numeric
 * families (CS1503/CS0029/CS0266 double/long→int) — this spec measures the
 * conversion facts that produce them.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadManifest } from "../src/shared.js";
import { generateAll } from "../src/generate-core.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SEQUENCE_SOURCE = "src/sequence.ts";

function generate() {
  const load = loadManifest(root);
  assert.equal(load.state, "loaded", "manifest must load — the spec never tests a broken pipeline");
  if (load.state !== "loaded") throw new Error("unreachable");
  const { results, failures } = generateAll(root, load.manifest);
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const cov = results.find((r) => r.coverage.source === SEQUENCE_SOURCE);
  assert.ok(cov, `coverage for ${SEQUENCE_SOURCE} missing`);
  return cov!;
}

describe("round-6 numeric narrowing — the integer domain is the mirror domain", () => {
  test("union-carrier numeric members narrow to int? — never double?", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous — the spec never measures a missing module");
    // positive probes — the union cases carrying integer-domain numerics
    assert.ok(
      /public int\? count/.test(emission),
      "ReviveSpec.count is not int? — the union-carrier narrowing is absent (the memberSemantic doctrine: internal machinery members narrow number→int)",
    );
    assert.ok(
      /public int\? width/.test(emission),
      "SequenceSegment.width is not int? — the union-carrier narrowing is absent",
    );
    // negative probe — no double? member survives in the union carriers of
    // an integer-domain module. A surviving double? means the narrowing did
    // not reach the union emission.
    const unionBlock = emission.match(/public (?:sealed )?class (?:ReviveSpec|SequenceSegment)[\s\S]{0,1200}?\n    \}/g) ?? [];
    const doubleLeaks = unionBlock.flatMap((b) => b.match(/public double\? \w+/g) ?? []);
    assert.equal(
      doubleLeaks.length,
      0,
      `double? members survive in the union carriers: ${doubleLeaks.join("; ")} — the integer domain is construction-enforced, the mirror must reflect it`,
    );
  });

  test("the frame-construction boundaries carry explicit narrowing — no bare double feeds an int member", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    // the dateParts return objinit — every entry feeding an int member
    // narrows explicitly. The bare shape `yyyy = y` (a double-typed var
    // feeding the int member) is the exact CS0029/CS1503 producer.
    const bareLeaks = emission.match(/new DatePartsFrame \{[^}]*\b(?:yyyy|MM|dd|HH) = [a-z]\w*[, }]/g) ?? [];
    const uncast = bareLeaks.filter((m) => !m.includes("(int)"));
    assert.equal(
      uncast.length,
      0,
      `frame entries fed by bare double expressions: ${uncast.join("; ")} — the boundary narrowing is absent`,
    );
    // positive probe — the narrowing cast IS present at least at yyyy
    assert.ok(
      /yyyy = \(int\)/.test(emission) || /yyyy = \(int\)\(/.test(emission),
      "no narrowing cast at the yyyy boundary — the type-directed narrowing machinery is absent, not just leaky",
    );
  });

  test("the width-validation position stays double — enforcement honesty is preserved", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    // the width parse MUST stay double — int.Parse would throw a bare
    // FormatException where the reference throws its descriptive validation
    // error, and would render the IsInteger enforcement vacuous.
    assert.ok(
      /var w = double\.Parse/.test(emission),
      "the width parse is not double — the reference validates !Number.isInteger(w), an int parse diverges the error path (conformance-critical)",
    );
    assert.ok(
      /Double\.IsInteger\(w\)/.test(emission),
      "the IsInteger validation is missing — the enforcement path must mirror the reference exactly",
    );
    // and the narrowing lands at the validated assignment, never inside the parse
    assert.ok(
      /counter_width = \(int\)w/.test(emission),
      "the validated assignment does not narrow — the cast belongs exactly at the enforcement boundary, where the reference proved the integer domain",
    );
  });
});
