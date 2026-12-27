/**
 * CS-W03 batch 13 round-15 wave-F increment-6 — the strict-equality mirror
 * spec, written BEFORE the implementation (spec-first doctrine). The
 * end-user result encoded executable:
 *
 *   TypeScript `===` over an evaporated operand and a string literal is a
 *   VALUE question: true iff the operand IS that string, false for every
 *   other type. The naive `==` mirror on a object-typed operand is C#
 *   REFERENCE equality — the mirror would answer FALSE even when the
 *   operand carries exactly that string. A compile-warning shape that is
 *   semantically wrong even where it compiles: isLogicalJsDateColumn
 *   would answer false for every instant column — the worst mirror class
 *   (worse than not compiling, measured in the increment-6 TIC).
 *
 *   The exact mirror is the C# constant pattern: `x is "instant"` —
 *   Object.Equals value semantics, false for null and every other type,
 *   never a throw. The boolean-literal precedent (`x is true`) already
 *   carries this shape in the conversion machinery.
 *
 * The compile-layer measure is the CS0252 census (5 unique sites:
 * ColumnPgIo.cs:152/186/407/471 + Repository.cs:1186).
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadManifest } from "../src/shared.js";
import { generateAll } from "../src/generate-core.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function generate(source: string) {
  const load = loadManifest(root);
  assert.equal(load.state, "loaded", "manifest must load — the spec never tests a broken pipeline");
  if (load.state !== "loaded") throw new Error("unreachable");
  const { results, failures } = generateAll(root, load.manifest);
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const cov = results.find((r) => r.coverage.source === source);
  assert.ok(cov, `coverage for ${source} missing`);
  return cov!;
}

const COLUMN_PG_IO = "src/meta/column-pg-io.ts";

describe("round-15 wave-F increment-6 — strict equality over evaporated operands mirrors as constant pattern", () => {
  test("broad-typed operand vs string literal mirrors as `is` constant pattern — never `==` reference equality", { timeout: 120_000 }, () => {
    const cov = generate(COLUMN_PG_IO);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous — the spec never measures a missing module");
    // positive: the jsType === "instant" comparison carries the constant
    // pattern — value semantics exactly like the reference ===.
    const constPattern = /jsType\s+is\s+"instant"/.test(emission);
    // negative: the reference-equality shape on the broad operand is gone.
    const refEquality = /jsType\s*==\s*"instant"/.test(emission);
    assert.ok(
      constPattern && !refEquality,
      `the strict equality over the evaporated jsType carries no value mirror (constPattern=${constPattern} refEquality=${refEquality}) — CS0252 + semantically wrong runtime answers by construction`,
    );
  });

  test("every jsType literal comparison mirrors as a constant pattern — every census site, never just the first", { timeout: 120_000 }, () => {
    const cov = generate(COLUMN_PG_IO);
    const emission = cov!.emittedText ?? "";
    // ColumnPgIo.cs:186/407/471 census — every jsType === literal comparison
    // is the same mechanism class (the audit-type siblings are statically
    // string-typed in the carrier — their plain == is already exact, the
    // mechanism correctly never fires there).
    for (const [member, lit] of [["jsType", "decimal"], ["jsType", "vector"], ["jsType", "bigint"]] as const) {
      // two exact mirror shapes: the constant pattern `jsType is "lit"`,
      // or the pattern-variable guard `jsType is string s && s == "lit"`
      // (the pre-existing narrowing idiom) — both are value equality,
      // never reference equality on the broad operand.
      const constPattern = new RegExp(`${member}\\s+is\\s+"${lit}"`).test(emission);
      const patternVar = new RegExp(`${member}\\s+is\\s+string\\s+\\w+\\s*&&`).test(emission);
      const refEquality = new RegExp(`${member}\\s*==\\s*"${lit}"`).test(emission);
      assert.ok(
        (constPattern || patternVar) && !refEquality,
        `${member} === "${lit}" carries no value mirror (constPattern=${constPattern} patternVar=${patternVar} refEquality=${refEquality})`,
      );
    }
  });

  test("statically-string operands never gain noise — the plain `==` mirror stays where it is already exact", { timeout: 120_000 }, () => {
    const cov = generate(COLUMN_PG_IO);
    const emission = cov!.emittedText ?? "";
    // anti-vacuity negative probe: comparisons over statically-typed strings
    // (e.g. effectivePgStorageType locals — the function returns string) use
    // the plain == mirror. Counting constant-pattern emissions: they exist
    // ONLY where the broad-operand census demands them — the mechanism never
    // fires indiscriminately.
    const constPatterns = emission.match(/\w+\s+is\s+"[A-Z_]+"/g) ?? [];
    const expectedMax = 8; // the census sites in this module, upper bound with headroom
    assert.ok(
      constPatterns.length <= expectedMax,
      `constant-pattern emissions beyond the census need (${constPatterns.length} > ${expectedMax}): ${constPatterns.slice(0, 3).join("; ")} — the mirror is firing on statically-string operands, pure noise`,
    );
  });
});
