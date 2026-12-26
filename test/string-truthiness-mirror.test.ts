/**
 * CS-W03 batch 13 round-15 wave-F increment-12 — the string-truthiness
 * mirror spec, written BEFORE the implementation (spec-first doctrine).
 * JavaScript truthiness of strings: empty is falsy, null/undefined are the
 * same absence — `string.IsNullOrEmpty` is the exact mirror for both the
 * non-nullable (dead null disjunct, never diverging) and the nullable
 * union. The four census sites:
 *
 *   (a) QueryBuilder.cs:325 — `whereSql ? ... : ...` ternary — CS0029
 *   (b) QueryBuilder.cs:381 — `fromSqlKw ? ... : ...` ternary — CS0029
 *   (c) QueryBuilder.cs:624 — `!col?.inferredPgType` negation — CS0023
 *   (d) Repository.cs:911 — `probeSelects ? ... : ...` ternary — CS0029
 *
 * The family is complete in these sites by construction: a string in a
 * boolean position never compiles in C#, so every existing use is already
 * a censused error.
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

const QB = "src/query/query-builder.ts";
const REPO = "src/repository/repository.ts";

describe("round-15 wave-F increment-12 — string-truthiness mirror: empty-string absence mirrors IsNullOrEmpty exactly", () => {
  test("whereSql ternary — the positive truthiness test materializes !IsNullOrEmpty, never the bare string", { timeout: 120000 }, () => {
    const cov = generate(QB);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    assert.ok(
      !/whereSql\s*\?\s*\$/.test(emission),
      "bare `whereSql ?` ternary survives — the string truthiness dropped (CS0029)",
    );
    assert.ok(
      /String\.IsNullOrEmpty\(whereSql\)\s*\?\s*\$/.test(emission),
      "the positive truthiness mirror missing — expected !IsNullOrEmpty(whereSql) in the ternary condition",
    );
  });

  test("fromSqlKw ternary — the let-initialized empty-string pattern materializes the same mirror", { timeout: 120000 }, () => {
    const cov = generate(QB);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    assert.ok(
      !/fromSqlKw\s*\?\s*\$/.test(emission),
      "bare `fromSqlKw ?` ternary survives — the string truthiness dropped (CS0029)",
    );
    assert.ok(
      /String\.IsNullOrEmpty\(fromSqlKw\)\s*\?\s*\$/.test(emission),
      "the positive truthiness mirror missing for fromSqlKw",
    );
  });

  test("inferredPgType negation — !x on string|undefined materializes IsNullOrEmpty directly, never the bare ! operator, never a double negation", { timeout: 120000 }, () => {
    const cov = generate(QB);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    assert.ok(
      !/!\s*col\?\.inferredPgType/.test(emission),
      "bare `!col?.inferredPgType` survives — CS0023 operator-on-string",
    );
    // the negation is absorbed into the direct IsNullOrEmpty test —
    // `!string.IsNullOrEmpty(...)` here would invert the semantics (the
    // reference says NOT-present, the mirror must say IsNullOrEmpty).
    assert.ok(
      /if\s*\(\s*global::System\.String\.IsNullOrEmpty\(col\?\.inferredPgType\)\s*\)/.test(emission)
        || /if\s*\(\s*string\.IsNullOrEmpty\(col\?\.inferredPgType\)\s*\)/.test(emission)
        || /if\s*\(\s*global::System\.String\.IsNullOrEmpty\(col\?\.inferredPgType!\)\s*\)/.test(emission),
      "the absorbed negation mirror missing — expected IsNullOrEmpty(col?.inferredPgType) as the if condition",
    );
    assert.ok(
      !/!\s*global::System\.String\.IsNullOrEmpty\(col\?\.inferredPgType\)?\s*\)/.test(emission.replace(/\n/g, " ")),
      "double negation — the absorbed mirror must never re-negate",
    );
  });

  test("probeSelects ternary — the SQL-template conditional materializes the mirror inside the interpolated context", { timeout: 120000 }, () => {
    const cov = generate(REPO);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    assert.ok(
      !/probeSelects\s*\?\s*"/.test(emission),
      "bare `probeSelects ?` ternary survives inside the SQL template (CS0029)",
    );
    assert.ok(
      /String\.IsNullOrEmpty\(probeSelects\)\s*\?\s*"/.test(emission),
      "the positive truthiness mirror missing for probeSelects",
    );
  });
});
