/**
 * CS-W03 batch 13 round-15 wave-F increment-13 — the conditional-inference
 * mirror spec, written BEFORE the implementation (spec-first doctrine).
 * TypeScript infers the common type of ternary branches; C# collection
 * expressions carry no natural type, so a ternary whose branch is a
 * collection expression never unifies without an explicit concrete sibling
 * (CS0173 measured). Two shapes, one family:
 *
 *   (a) QueryBuilder.cs:642/648 — `Array.isArray(f.right) ? f.right :
 *       [f.right]` — the true branch is the is-narrowed operand itself;
 *       TypeScript flow-narrows it to the array type, the mirror must
 *       materialize the same narrowing as the explicit cast to the canonical
 *       dynamic-tree array type (List<object?> — the very type the is-test
 *       carries, never invented).
 *   (b) Repository.cs:794/884 — spread of `cond ? [elem] : []` — both
 *       branches are collection expressions; the checker infers the array
 *       type exactly (probe-measured: string[] and the object-shape array
 *       resolving to the curated KeyRefFrame), and the mirror annotates the
 *       true branch with it.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { generatePipeline } from "./pipeline.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function generate(source: string) {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const cov = results.find((r) => r.coverage.source === source);
  assert.ok(cov, `coverage for ${source} missing`);
  return cov!;
}

const QB = "src/query/query-builder.ts";
const REPO = "src/repository/repository.ts";

describe("round-15 wave-F increment-13 — conditional-inference mirror: ternary branches unify through the author-intended array type", () => {
  test("Array.isArray ternary — the narrowed true branch materializes the explicit List<object?> conversion, never the bare object operand", { timeout: 120000 }, () => {
    const cov = generate(QB);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    // negative: the bare operand in the true branch — object meets collection
    // expression, no conversion, CS0173.
    assert.ok(
      !/is global::System\.Collections\.Generic\.List<object> \? f\.right! :/.test(emission),
      "bare `? f.right! :` true branch survives — the narrowing dropped, the ternary never unifies",
    );
    // positive: the cast carries the covariant hub — the wave-2w measured
    // doctrine: the is-test names the concrete runtime type (List<object> —
    // erasure makes the test spelling-invariant), while the consumption cast
    // rides the covariant interface (IReadOnlyList<object>) — the coercion
    // point that accepts every producer spelling by language construction
    // (dotnet-probe measured: compiles clean from List<object> AND
    // List<object?> sources, both directions).
    assert.ok(
      /is global::System\.Collections\.Generic\.List<object> \? \(global::System\.Collections\.Generic\.IReadOnlyList<object>\)\s*f\.right! :/.test(emission),
      "the explicit IReadOnlyList<object> conversion of the narrowed operand missing in the true branch",
    );
  });

  test("sqlName spread ternary — the array-literal branch carries the checker-inferred array conversion (string), never two naked collection expressions", { timeout: 120000 }, () => {
    const cov = generate(REPO);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    // the pairKeys construction: `.. tCol is not null ? [tCol.sqlName] : []`
    // — the true branch must carry the explicit array conversion.
    assert.ok(
      !/\.\. tCol is not null \? \[tCol\.sqlName\] :/.test(emission),
      "naked spread ternary survives — both branches typeless, CS0173",
    );
    assert.ok(
      /\.\. tCol is not null \? \(string\[\]\)\s*\[tCol\.sqlName\] :/.test(emission)
        || /\.\. tCol is not null \? \(global::System\.Collections\.Generic\.List<string>\)\s*\[tCol\.sqlName\] :/.test(emission),
      "the checker-inferred array conversion missing on the sqlName spread ternary",
    );
  });

  test("KeyRef object-shape spread ternary — the element shape resolves through the curated frame, the conversion names KeyRefFrame, never object", { timeout: 120000 }, () => {
    const cov = generate(REPO);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    // repository.ts:2953 — `t ? [{ sqlName, ref }] : []` — the object-shape
    // array resolves to the curated KeyRefFrame carrier.
    assert.ok(
      /\bt is not null \? \(KeyRefFrame\[\]\)\s*\[new KeyRefFrame/.test(emission)
        || /\bt is not null \? \(global::System\.Collections\.Generic\.List<KeyRefFrame>\)\s*\[new KeyRefFrame/.test(emission),
      "the KeyRefFrame-array conversion missing on the object-shape spread ternary — the shape must resolve through the curated carrier, never degrade to object",
    );
    assert.ok(
      !/\bt is not null \? \[new KeyRefFrame/.test(emission),
      "naked object-shape ternary survives — the collection expression carries no natural type",
    );
  });

  test("boundary discipline — no conversion invented where the ternary already unifies: the datetime ternary control stays cast-free", { timeout: 120000 }, () => {
    const cov = generate(REPO);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    // control: `v is DateTimeOffset ? (DateTimeOffset)v! : null` — both
    // branches concrete in the reference conversion — the mechanism must NOT
    // touch non-array ternaries. Assert no array-cast appears adjacent to it.
    const idx = emission.indexOf("v is global::System.DateTimeOffset");
    assert.ok(idx > 0, "the datetime ternary control must exist");
    const region = emission.slice(idx, idx + 200);
    assert.ok(!/\[(string|KeyRefFrame)/.test(region), "the mechanism leaked onto a non-array ternary — boundary violation");
  });
});
