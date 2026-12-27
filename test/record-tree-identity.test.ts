/**
 * CS-W03 batch 13 round-15 wave-F increment-3 — the Record conversion-identity
 * spec, written BEFORE the implementation (spec-first doctrine). The end-user
 * result encoded executable:
 *
 *   `Record<string, unknown>` is ONE type in the mirror world, never two.
 *   The reference declares row-carrier variables, parameters, and return
 *   types in that shape end-to-end (column-pg-io.ts hydrateEntityRow,
 *   repository.ts eventSafeRecord/pickReturningRow/remapReturningRow); the
 *   bodies consume them through the tree machinery (keyed indexer reads,
 *   presence-tolerant extraction) that only the ExtJsonObject mirror
 *   carries. The insertion order of the record keys is observable
 *   reference behavior — it feeds the generated SQL column order — so the
 *   ordered wrapper IS the honest mirror, and it must hold uniformly:
 *   signatures, locals, and literal materialization can never disagree.
 *
 * The compile-layer measure is the CS0029 conversion-identity census family
 * (ColumnPgIo.cs:375/393, Repository.cs:1016/1021/1094/1242 — the probe
 * census ledgered in the increment-3 TIC): `ExtJsonObject @out = new
 * Dictionary<…>()` and the inverted `return @out` are the two directions
 * of the same identity break.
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
const REPOSITORY = "src/repository/repository.ts";

describe("round-15 wave-F increment-3 — Record conversion identity is one type in the mirror", () => {
  test("zero identity breaks — a tree-typed local never materializes as a naked dictionary", { timeout: 120_000 }, () => {
    for (const source of [COLUMN_PG_IO, REPOSITORY]) {
      const cov = generate(source);
      const emission = cov!.emittedText ?? "";
      assert.ok(emission.length > 1000, `emission vacuous for ${source} — the spec never measures a missing module`);
      // the exact CS0029 shape: declared wrapper, materialized dictionary —
      // the two mappers disagreeing about what Record<string, unknown> IS.
      const breaks = emission.match(/ExtJsonObject\s+@?\w+\s*=\s*new\s+global::System\.Collections\.Generic\.Dictionary/g) ?? [];
      assert.equal(
        breaks.length,
        0,
        `${source}: tree-typed locals still materialize as naked dictionaries: ${breaks.slice(0, 3).join("; ")} — Record<string, unknown> is one type in the mirror, never two`,
      );
    }
  });

  test("the row-carrier signatures are tree-uniform end-to-end — the anti-vacuity positive probe", { timeout: 120_000 }, () => {
    const cov = generate(COLUMN_PG_IO);
    const emission = cov!.emittedText ?? "";
    // negative probes alone are vacuous — a conversion that dropped the
    // functions would pass trivially. hydrateEntityRow MUST exist, and its
    // signature must carry the tree mirror on both the parameter and the
    // return: the reference type is the same record shape end-to-end, so
    // the uniform mirror is the only honest emission.
    assert.ok(
      /public static global::PrimeBrick\.Core\.ExtJsonObject HydrateEntityRow\(/.test(emission),
      "HydrateEntityRow return is not the tree mirror — the signature/body identity break survives",
    );
    assert.ok(
      /HydrateEntityRow\(EntityPersistenceMeta meta, global::PrimeBrick\.Core\.ExtJsonObject row/.test(emission),
      "HydrateEntityRow row parameter is not the tree mirror — callers and bodies would type-disagree",
    );
  });

  test("tree-typed object literals materialize the wrapper — the construction-side identity", { timeout: 120_000 }, () => {
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    // the construction probe: eventSafeRecord's `const out: Record<string,
    // unknown> = {}` must materialize the wrapper construction, never the
    // naked dictionary — the literal conversion consults the declared
    // target type (the target-typed doctrine, extended to the tree).
    assert.ok(
      /ExtJsonObject @?out = new global::PrimeBrick\.Core\.ExtJsonObject\(\)/.test(emission),
      "no wrapper construction at the tree-typed literal — the materializer still ignores the declared target type",
    );
  });
});
