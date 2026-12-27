/**
 * CS-W03 batch 13 round-10 — the exhaustive-switch spec, written BEFORE the
 * implementation (spec-first doctrine). The end-user result encoded
 * executable:
 *
 *   the switch mirror is control-flow exact — clauses whose terminal
 *   statement lives inside a trailing block convert (the reference shape
 *   `case "week": { …; break; }` is legal no-fallthrough in BOTH languages),
 *   and union-exhaustive switches carry the compile-time proof across:
 *
 *   1. TERMINAL-IN-BLOCK is not fallthrough — `assertTerminalSwitchBody`
 *      shallow-checked the clause's last top-level statement; a trailing
 *      block (the reference's uniform case shape) was falsely flagged.
 *      Control reaching the end of the block reaches the end of the clause
 *      — the recursion is semantic identity, never a relaxation: genuine
 *      fallthrough (statements after the block, a block without terminal)
 *      stays loud exactly like before.
 *
 *   2. UNION-EXHAUSTIVE FALLOFF carries the compile-time proof — TS rejects
 *      a non-void function that can fall off its end (TS2366); the reference
 *      compiling IS the proof the path is impossible. The mirror asserts
 *      what the checker proved: a trailing throw after a terminal-position
 *      switch — the same doctrine family as the null-forgiving extraction,
 *      never a fabricated value on a path the type system rejected.
 *
 *   3. THE BLOCKED CONSUMERS convert end-to-end — reviveExpireAt and
 *      derivePeriodLabel leave the unresolved list: their switch bodies
 *      were the measured blocker, and every internal mechanism they need
 *      converts honestly in the same round (typed integer records,
 *      dictionary-indexed arithmetic — onion obligations measured in-round,
 *      never scoped down silently).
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

describe("round-10 exhaustive switch — control flow exact, compile-time proofs carried", () => {
  test("reviveExpireAt converts — terminal-in-block clauses are not fallthrough, zero unresolved", { timeout: 120_000 }, () => {
    const cov = generate();
    const unresolved = (cov!.coverage.symbols ?? []).filter((s: { status: string; name: string }) => s.status === "unresolved").map((s: { name: string }) => s.name);
    assert.ok(
      !unresolved.includes("reviveExpireAt"),
      `reviveExpireAt still unresolved — the terminal-in-block recursion did not land: ${unresolved.join(", ")}`,
    );
    const emission = cov!.emittedText ?? "";
    assert.ok(
      /ReviveExpireAt\(/.test(emission),
      "ReviveExpireAt emission missing — the function must convert end-to-end, never a scaffold seam",
    );
    assert.ok(
      !/reviveExpireAt[\s\S]{0,400}NotImplementedException/.test(emission),
      "ReviveExpireAt carries a NotImplementedException seam — the conversion must be real, never scaffolded",
    );
  });

  test("DerivePeriodKey carries the exhaustive-switch falloff assertion — the compile-time proof mirrored", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    const fnMatch = emission.match(/DerivePeriodKey[\s\S]*?\n    \}/);
    assert.ok(fnMatch, "DerivePeriodKey emission missing");
    assert.ok(
      /throw new global::System\.InvalidOperationException/.test(fnMatch![0]),
      "no trailing throw after the exhaustive switch — control can fall out in the mirror where the reference's union coverage made it impossible, and C# cannot prove string exhaustiveness",
    );
  });

  test("derivePeriodLabel converts — typed integer records materialize, zero unresolved", { timeout: 120_000 }, () => {
    const cov = generate();
    const unresolved = (cov!.coverage.symbols ?? []).filter((s: { status: string; name: string }) => s.status === "unresolved").map((s: { name: string }) => s.name);
    assert.ok(
      !unresolved.includes("derivePeriodLabel"),
      `derivePeriodLabel still unresolved: ${unresolved.join(", ")}`,
    );
    const emission = cov!.emittedText ?? "";
    assert.ok(
      /DerivePeriodLabel\(/.test(emission) && !/derivePeriodLabel[\s\S]{0,400}NotImplementedException/.test(emission),
      "DerivePeriodLabel missing or scaffolded — the conversion must be real end-to-end",
    );
  });
});
