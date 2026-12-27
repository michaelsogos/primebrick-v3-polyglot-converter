/**
 * CS-W03 batch 13 round-15 wave-F increment-16 — the walker/tree-probe
 * structural-param spec, written BEFORE the implementation (spec-first
 * doctrine). The end-user result encoded executable — the three roots of
 * the final censused block (CS0030 x3pos + CS1503), measured in the
 * increment-16 TIC with checker probes:
 *
 *   (M1) ALIAS-CARRIER MEMBER ACCESS — the parameter `ref` of the walker
 *        closure `check` is typed with the INLINE shape `{ entity:
 *        EntityClass; key: string }` (query-builder.ts:50), structurally
 *        the transparent alias FieldRef. The mirror types the param
 *        correctly (FieldRef<object?,string>) but member access falls into
 *        the anonymous-frame tree probe ((ExtJsonObject)@ref).GetOrNull —
 *        CS0030 because the frame is NOT a tree. unifyLiteralFrame consults
 *        only FRAME_SHAPES where alias-shapes never register: two tables.
 *        The mirror: the receiver shape unifying with an alias carrier
 *        emits direct member access @ref.entity / @ref.key.
 *   (M2) BOUNDARY CAST — `check((f as any).left, "filter")` (query-
 *        builder.ts:63): the author erases with as-any (checker-measured:
 *        the argument type IS exactly `any`); TS silently assigns, the
 *        mirror dropped the conversion entirely (CS1503). Runtime truth
 *        measured: the mirror factory QueryDslOps.Field constructs
 *        FieldRef<object?,string> instances, so values in f.left ARE frame
 *        instances by construction — the explicit cast is the honest
 *        mirror of the author's assertion, never a guess.
 *   (M3) AUTHOR-CAST TRANSPARENCY — `(meta as { calculated?: … })`
 *        (column-pg-io.ts:309) — checker-measured: EntityPersistenceMeta
 *        DECLARES calculated (non-optional Record); the cast is redundant
 *        type theater even in the reference. The mirror's meta frame
 *        carries calculated typed — the cast dropped, member access flows
 *        to the existing carrier machinery exactly like meta.columns two
 *        lines above.
 *
 * The compile-layer measure is the probe: CS0030 QueryBuilder:862 x2col +
 * ColumnPgIo:391 + CS1503 QueryBuilder:872 — dead, zero new noise.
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

const QUERYBUILDER = "src/query/query-builder.ts";
const COLUMNPGIO = "src/meta/column-pg-io.ts";

function methodRegion(text: string, marker: string, size = 1600): string {
  const at = text.indexOf(marker);
  assert.ok(at >= 0, `method marker ${marker} must exist in the emission`);
  return text.slice(at, at + size);
}

describe("round-15 wave-F increment-16 — walker/tree-probe structural-param block", () => {
  test("M1 — alias-carrier member access: @ref.entity/@ref.key direct, never the tree probe", { timeout: 240_000 }, () => {
    const cov = generate(QUERYBUILDER);
    const text = cov.emittedText ?? "";
    const region = methodRegion(text, "private void Check(");
    assert.ok(region.includes("@ref.entity"), `M1: the entity access must be the direct frame member — got:\n${region.slice(0, 500)}`);
    assert.ok(region.includes("@ref.key"), "M1: the key access must be the direct frame member");
    assert.ok(!region.includes("(global::PrimeBrick.Core.ExtJsonObject)@ref"), "M1: the tree-probe cast on the typed frame receiver must be dead");
  });

  test("M2 — boundary cast: the walker argument carries the explicit frame conversion", { timeout: 240_000 }, () => {
    const cov = generate(QUERYBUILDER);
    const text = cov.emittedText ?? "";
    const region = methodRegion(text, "private void Walk(");
    assert.ok(
      /Check\(\((?:global::PrimeBrick\.Dal\.Pg\.)?FieldRef<object\?, string>\)f\.left/.test(region),
      `M2: the objectish argument must carry the explicit param-type cast — got:\n${region.slice(0, 700)}`,
    );
  });

  test("M3 — author-cast transparency: meta.calculated direct, the redundant shape assertion dropped", { timeout: 240_000 }, () => {
    const cov = generate(COLUMNPGIO);
    const text = cov.emittedText ?? "";
    assert.ok(!text.includes("(global::PrimeBrick.Core.ExtJsonObject)meta"), "M3: the cast-to-tree of the typed meta receiver must be dead");
    assert.ok(text.includes("meta.calculated"), "M3: calculated must be the direct typed member access, exactly like meta.columns");
  });

  test("boundary — genuine dynamic-tree assertions keep the probe idiom (regression guard)", { timeout: 240_000 }, () => {
    const cov = generate(COLUMNPGIO);
    const text = cov.emittedText ?? "";
    // the dynamic-tree probe family is the mirror of genuinely untyped
    // extraction — M3 must never blanket-strip it: GetOrNull survives in
    // the file overall (the tree machinery is intact where receivers are
    // genuinely dynamic).
    assert.ok(text.includes("GetOrNull"), "boundary: the dynamic-tree probe idiom must survive where receivers are genuinely dynamic");
  });
});
