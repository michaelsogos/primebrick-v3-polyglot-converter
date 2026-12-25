/**
 * CS-W03 batch 13 round-15 wave-F increment-5 — the control-flow narrowing
 * mirror spec, written BEFORE the implementation (spec-first doctrine). The
 * end-user result encoded executable:
 *
 *   TypeScript control-flow narrowing is part of the reference program's
 *   PROOF, not commentary: when the reference writes `if (value instanceof
 *   Date) { value.getTime() }` over a parameter typed unknown, the compiler
 *   proves value IS a Date inside the branch. C# never narrows a bare type
 *   test for member access (measured empirically, net10 repro: `if (value
 *   is string) { value.Length }` is CS1061) — the honest mirror is the cast
 *   restating exactly what the reference compiler proved, the same runtime
 *   assertion in both worlds. The union-collapse machinery already carries
 *   this doctrine for union-declared variables; broad-declared (unknown/
 *   any/object) variables narrowed by instanceof/typeof are the same
 *   mechanism class and must flow through the same gate.
 *
 * The compile-layer measure is the narrowing cluster of the 75-unique
 * census (increment-5 TIC): CS1061-object at ColumnPgIo.cs:212, CS0411 at
 * :222, CS1503 at :230 + DalUuid.cs:21/41, CS0021-narrowing — every site a
 * member-access or argument over a bare type-test-narrowed identifier.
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

describe("round-15 wave-F increment-5 — control-flow narrowing carries its mirror cast", () => {
  test("instanceof-narrowed member access restates the proof — the DateTimeOffset cast at the reference-proven site", { timeout: 120_000 }, () => {
    const cov = generate(COLUMN_PG_IO);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous — the spec never measures a missing module");
    // positive: inside the `value is DateTimeOffset` branch the member access
    // carries the cast — C# never narrows the bare test, the cast IS the
    // mirror of the reference proof. Either shape is exact: a direct cast
    // expression or a pattern-variable binding introduced by the conversion.
    const directCast = /\(global::System\.DateTimeOffset\)\s*value!?\)?\s*\.ToUniversalTime\(/.test(emission)
      || /\(global::System\.DateTimeOffset\)\s*value!\s*\)\.ToUniversalTime\(/.test(emission);
    const patternVar = /value is global::System\.DateTimeOffset\s+\w+\s*[\)\&]/.test(emission);
    assert.ok(
      directCast || patternVar,
      "the instanceof-narrowed ToUniversalTime member access carries no mirror — CS1061 by construction (C# never narrows bare type tests, measured)",
    );
  });

  test("typeof-narrowed string arguments restate the proof — JsDate.ParseOrNull receives a string-typed operand", { timeout: 120_000 }, () => {
    const cov = generate(COLUMN_PG_IO);
    const emission = cov!.emittedText ?? "";
    // ColumnPgIo.cs:230 census — inside `value is string && …` the argument
    // must be string-typed for the string-parameter callee. The cast or the
    // pattern variable are the two exact mirrors.
    const directCast = /JsDate\.ParseOrNull\(\s*\(?\(string\)\s*value/.test(emission);
    const patternVar = /value is string\s+\w+\s*[\&\)]/.test(emission);
    assert.ok(
      directCast || patternVar,
      "the typeof-narrowed ParseOrNull argument carries no mirror — CS1503 object-to-string by construction",
    );
  });

  test("array-narrowed arguments restate the proof — Enumerable.Select receives a List-typed operand", { timeout: 120_000 }, () => {
    const cov = generate(COLUMN_PG_IO);
    const emission = cov!.emittedText ?? "";
    // the increment-5 measured hole: inside the Array.isArray mirror branch
    // (`value is List<object?>`) the reference maps over the array — the
    // Enumerable.Select receiver/argument must carry the cast mirror of the
    // checker-answered `any[]` (List<object?> — the composed ratified
    // mapping), never the bare object-typed identifier.
    const bareSelect = /Enumerable\.Select\(\s*value\s*,/.test(emission);
    const castSelect = /Enumerable\.Select\(\s*\(?\(global::System\.Collections\.Generic\.List<object\?>\)\s*value/.test(emission);
    assert.ok(
      castSelect && !bareSelect,
      `the array-narrowed Select argument carries no mirror (castSelect=${castSelect} bareSelect=${bareSelect}) — CS1503/CS0411 by construction`,
    );
  });

  test("no redundant casts — a use site whose narrowed type coincides with the declared type never gains noise", { timeout: 120_000 }, () => {
    const cov = generate(COLUMN_PG_IO);
    const emission = cov!.emittedText ?? "";
    // anti-vacuity negative probe: un-narrowed positions (the parameter
    // declaration line itself, the initial null-guard return) must NOT carry
    // casts — a mechanism that casts everything is noise, not a mirror.
    // The null-guard `return value;` at the top of JsValueToPgParam is the
    // canonical un-narrowed use: no cast may appear there.
    const nullGuard = emission.match(/if \(value == null \|\| value == null\)\s*\{\s*return ([^;]+);/s);
    assert.ok(nullGuard, "the null-guard return is missing — the spec cannot measure the un-narrowed baseline");
    assert.ok(
      !nullGuard![1]!.includes("(string)") && !nullGuard![1]!.includes("DateTimeOffset"),
      `the un-narrowed null-guard return carries a cast (${nullGuard![1]}) — the mechanism is noise, not a mirror`,
    );
  });
});
