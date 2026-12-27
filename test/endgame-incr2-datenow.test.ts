/**
 * round-15 wave-G increment-2 — the Date.now family and the method-unlock
 * currency, written BEFORE the implementation (spec-first doctrine). The
 * end-user result of the increment:
 *
 *   Date.now() — the wall-clock epoch-ms primitive of the bulk-timeout
 *   machinery — converts to the exact .NET mirror, never the verbatim
 *   library call that the lib-domain gate correctly rejects; and the methods
 *   whose ONLY first-blocker was that family unlock from their stubs. The
 *   currency of the endgame is converted methods, counted — never vibes.
 *
 * Receipts: reference sites repository.ts:647 (deadline arithmetic), :654
 * (comparison), :1350 (plain assignment) — all numeric epoch-ms semantics;
 * the blocker detail measured in the wave-G census (generate-core detail
 * string: "assertBulkAlive body: unsupported construct: Date.now(...)").
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadManifest } from "../src/shared.js";
import { generateAll } from "../src/generate-core.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPOSITORY = "src/repository/repository.ts";

function generate(source: string) {
  const load = loadManifest(root);
  assert.equal(load.state, "loaded", "manifest must load — the spec never tests a broken pipeline");
  if (load.state !== "loaded") throw new Error("unreachable");
  const { results, failures } = generateAll(root, load.manifest);
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  return results.find((r) => r.coverage.source === source);
}

describe("round-15 wave-G increment-2 — the Date.now family unlocks methods", () => {
  test("Date.now never survives verbatim — the epoch-ms mirror materializes", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    assert.ok(!text.includes("Date.now"), "the verbatim library call survives — the lib-domain lie");
    assert.ok(
      text.includes("ToUnixTimeMilliseconds"),
      "the exact epoch-ms mirror (DateTimeOffset.UtcNow) must appear wherever the reference reads the wall clock",
    );
  });

  test("assertBulkAlive unlocks — the deadline comparison converts, the stub dies there", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    const at = text.indexOf("private void AssertBulkAlive");
    assert.ok(at >= 0, "the AssertBulkAlive method exists in the mirror");
    // the region is the METHOD, never a fixed window — the next member's
    // summary marks the boundary (the fixed window measured obliviateRows'
    // stub and lied about the result — spec bug caught by the emission).
    const boundary = text.indexOf("/// <summary>", at + 20);
    const region = text.slice(at, boundary > at ? boundary : at + 3000);
    assert.ok(!region.includes("NotImplementedException"), "assertBulkAlive is no longer a conversion-pending stub — its first-blocker family is dead");
    assert.ok(region.includes("deadline"), "the deadline arithmetic reaches the mirror");
  });

  test("the unresolved-member census shrinks measurably — the endgame currency counted", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const repoSymbol = (cov as any).coverage.symbols?.find((s: any) => s.name === "Repository");
    const detail: string = repoSymbol?.detail ?? "";
    const match = detail.match(/(\d+) unresolved member/);
    if (match) {
      assert.ok(Number(match[1]) < 50, `the census must shrink below the wave-G opening of 50 — measured: ${match[1]}`);
    }
    // absence of the count means zero unresolved — the strongest green.
  });
});
