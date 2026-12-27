/**
 * CS-W03 batch 13 round-11 — the const-frame consumption + numeric call-
 * boundary spec, written BEFORE the implementation (spec-first doctrine).
 * The end-user result encoded executable:
 *
 *   derivePeriodLabel's body compiles as typed data flow, never tree probing:
 *
 *   1. TYPED-ANNOTATION RECORD CONSTS materialize — UNIT_GRAIN is
 *      deterministic compile-time data exactly like the round-9 as-const
 *      family; the annotation `Record<SequenceReviveUnit, number>` with
 *      all-int-literal values materializes a typed integer dictionary,
 *      never an unresolved symbol at the consumption.
 *
 *   2. FRAME MEMBER ACCESS is direct — the LABEL_SHAPES element frame was
 *      materialized typed in round-9 but the consumption probed it as a
 *      tree node (the element type object never entered the identity
 *      registry). The mirror reads `s.re`/`shape.grain` as field access,
 *      and the YY-disambiguation reconstruction `shape = { re, shape,
 *      grain }` constructs the frame — never an ExtJsonObject cast.
 *
 *   3. NUMERIC CALL BOUNDARIES carry the narrowing — mirror-double
 *      arguments feeding mirror-int parameters narrow explicitly, exactly
 *      like the round-6 objinit boundaries: the oracle is the same
 *      annotation-to-mirror-type computation the signatures consume,
 *      never a second table.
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

describe("round-11 const-frame consumption — typed data flow end-to-end", () => {
  test("UNIT_GRAIN materializes a typed integer dictionary — never an unresolved consumption", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    assert.ok(
      /UnitGrain\s*=\s*new global::System\.Collections\.Generic\.Dictionary<string, int>/.test(emission)
        || /static readonly global::System\.Collections\.Generic\.Dictionary<string, int> UnitGrain/.test(emission),
      "UNIT_GRAIN does not materialize as a typed integer dictionary — the consumption `UNIT_GRAIN[unit]` cannot compile otherwise",
    );
  });

  test("frame member access is direct — zero ExtJsonObject probing in derivePeriodLabel, construction materializes the frame", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    const fnMatch = emission.match(/DerivePeriodLabel[\s\S]*?\n    \}/);
    assert.ok(fnMatch, "DerivePeriodLabel emission missing");
    assert.ok(
      !/ExtJsonObject/.test(fnMatch![0]),
      "derivePeriodLabel still probes the element frame as a tree node — the element type object never entered the identity registry",
    );
    assert.ok(
      /new LabelShapesEntry\s*\{/.test(fnMatch![0]),
      "the YY-disambiguation reconstruction does not construct the frame — the object literal collapses to a tree node, a type lie at the assignment",
    );
  });

  test("numeric call boundaries carry explicit narrowing — no bare mirror-double feeds a mirror-int parameter", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    const fnMatch = emission.match(/DerivePeriodLabel[\s\S]*?\n    \}/);
    assert.ok(fnMatch, "DerivePeriodLabel emission missing");
    assert.ok(
      !/Pad2\(\(double\.Parse/.test(fnMatch![0]),
      "a bare double.Parse arithmetic result feeds Pad2's int parameter without narrowing — the round-6 boundary doctrine does not reach call arguments",
    );
    assert.ok(
      /\(int\)/.test(fnMatch![0]),
      "zero narrowing casts inside derivePeriodLabel — the call-boundary mechanism never fired",
    );
  });
});
