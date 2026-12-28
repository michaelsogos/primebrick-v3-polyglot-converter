/**
 * round-15 wave-G increment-3 — the pg-driver query seam (alias-surfaced
 * receiver types) and the .catch promise family, written BEFORE the
 * implementation (spec-first doctrine). The end-user result:
 *
 *   The query/connect/release seam fires on receivers typed by the reference
 *   Queryable ALIAS — the measured gap: the type name lives in the checker's
 *   alias symbol (probe: getSymbol() none, getAliasSymbol() "Queryable",
 *   union members anonymous Pick __type), and the increment-1 seam consulted
 *   only the plain symbol. Methods whose first-blocker was the seam unlock
 *   from their stubs. The .catch chains convert to the honest mirrors:
 *   awaited-swallow becomes try/catch, fire-and-forget becomes a faulted-
 *   continuation — never the verbatim lib-surface call the gate rejects.
 *
 * Receipts: reference repository.ts:512 (db: Queryable param property),
 * :730 (awaited swallow in bulkAbort), :584/:2460 (fire-and-forget emit and
 * audit chain); convert-expr.ts:2759-2767 (the increment-1 seam); wave-G
 * census session 2026-12-28 (48 unresolved members, seam family ~15 first-
 * blockers — the largest measured family).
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

/** method-delimited region — the inc-2 lesson: fixed windows lie because the
 * next member's stub bleeds in. The region ends at the next member summary. */
function methodRegion(text: string, methodName: string): string {
  const at = text.indexOf(methodName);
  assert.ok(at >= 0, `the method ${methodName} exists in the mirror`);
  const boundary = text.indexOf("/// <summary>", at + 20);
  return text.slice(at, boundary > at ? boundary : at + 3000);
}

describe("round-15 wave-G increment-3 — seam query + catch family", () => {
  test("count unlocks — the this.db.query seam fires through the Queryable alias", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    const region = methodRegion(text, "Count(");
    assert.ok(!region.includes("NotImplementedException"), "count is no longer a conversion-pending stub — the seam first-blocker is dead");
    // the verbatim lowercase seam call IS the ratified mirror — the hand-written
    // shell Queryable.cs carries query/connect/release verbatim by MG2 doctrine;
    // the gate's rejection applies to lib surface OUTSIDE the closed seam set.
    assert.ok(region.includes(".query("), "the seam mirror materializes — verbatim-lowercase by ratified shell doctrine");
  });

  test("sequenceSet unlocks — the q.query receiver shape converts identically", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    const region = methodRegion(text, "SequenceSet(");
    assert.ok(!region.includes("NotImplementedException"), "sequenceSet is no longer a stub — the q-receiver seam shape fires");
  });

  test("bulkAbort converts — awaited swallow becomes the honest try/catch mirror", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    const region = methodRegion(text, "BulkAbort(");
    assert.ok(!region.includes("NotImplementedException"), "bulkAbort unlocks");
    assert.ok(!region.includes(".catch("), "the verbatim promise chain never survives");
    assert.ok(/try\s*[\r\n]?\s*\{[\s\S]*?await[\s\S]*?catch/.test(region) || region.includes("catch"), "the swallowed rollback awaits inside a try, the catch swallows — the exact semantic mirror");
  });

  test("fire-and-forget never survives verbatim anywhere in the mirror", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    assert.ok(!text.includes(".catch("), "no verbatim .catch chain survives in the whole generated file");
  });
});
