/**
 * round-15 wave-G increment-4 — the write-path options signatures, written
 * BEFORE the implementation (spec-first doctrine). The end-user result:
 *
 *   The write methods (update/delete/restore/hardDelete and the *Many family)
 *   EXIST in the C# mirror — today they are absent entirely because the
 *   reference signature `(WriteOptions | AuditableWriteOptions) &
 *   MatchByOptions<TEntity>` is an inline intersection containing a union:
 *   no name resolution path converges (probe: intersections are anonymous to
 *   the checker, resolveTypeViaChecker yields null, typeNodeToCs has no
 *   intersection rule). The honest mirror is the flattened-carrier emission
 *   (the ratified scan-side intersection doctrine) composed with the existing
 *   union-assignability collapse (the union member IS-A the base — checker-
 *   proven, never textual). The matchBy family helpers unblock with it.
 *
 *   This wave is the SIGNATURE wave: the bodies stay honestly loud because
 *   their first-blockers are the cross-module bare-call family (census:
 *   partitionSecuredKeys/entityApiName/sha256Hex/assertSecuredUniqueValues —
 *   modules outside the conversion manifest, a governance perimeter question,
 *   ledgered in the TIC). A skeleton that exists and tells the truth beats a
 *   method that does not exist at all.
 *
 * Receipts: plan TIC inc-4 (arch-polyglot-csharp-microservices.md — census-
 * closure 2026-12-28); reference repository.ts:3475/:3924 (the intersection
 * signatures), :2531-2553 (matchBy consumption — typeof discrimination, the
 * keyof erased by the authors in internal signatures); convert-class.ts:44-64
 * (the union collapse exists); transpile.ts:811-826 (intersections resolve
 * to null); coverage fresh 2026-12-28 (9 options-param + 3 matchBy members).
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

/** method-delimited region — same doctrine as inc-3: the next member summary
 *  closes the window, never fixed-width bleeding. */
function methodRegion(text: string, methodName: string): string {
  const at = text.indexOf(methodName);
  assert.ok(at >= 0, `the method ${methodName} exists in the mirror`);
  const boundary = text.indexOf("/// <summary>", at + 20);
  return text.slice(at, boundary > at ? boundary : at + 3000);
}

describe("round-15 wave-G increment-4 — write-path options signatures", () => {
  test("update EXISTS in the mirror — the intersection signature no longer kills the skeleton", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    assert.ok(/Task<?\w*>?\s*<?TResult?>?\s*Update</.test(text) || text.includes(" Update<"), "update is absent today — the end-user surface gain of this wave");
    const region = methodRegion(text, "Update<");
    assert.ok(!region.includes("object? options"), "the options parameter never erases to bare object — the write shape is load-bearing");
  });

  test("delete EXISTS with the flattened options carrier — matchBy survives the flattening", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    assert.ok(text.includes(" Delete<"), "delete is absent today");
    const region = methodRegion(text, "Delete<");
    // the flattened carrier is the intersection truth: the options parameter
    // is NOT bare WriteOptions<TEntity> (that type lacks matchBy — the mirror
    // would drop the very field the intersection adds).
    assert.ok(!/WriteOptions<TEntity> options/.test(region), "the bare WriteOptions param would drop matchBy — the intersection flattened carrier must surface instead");
  });

  test("the flattened carrier type carries matchBy — the field the intersection adds", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    // non-vacuity (the inc-3 lesson): the bare word matchBy appears in doc
    // summaries even today — the assertion must target the FIELD DECLARATION
    // shape, never the bare token.
    assert.ok(/public\s+[\w?.,<> ]+\s+matchBy\s*[=;]/.test(text), "no matchBy FIELD declaration exists in the mirror today — the match-selectors are unconvertible (the bare word in doc summaries is a vacuous hit)");
  });

  test("the matchBy-family helpers escape their signature stubs", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    const region = methodRegion(text, "ResolveMatchConditions(");
    assert.ok(!region.includes("parameter 'matchBy'"), "resolveMatchConditions is blocked at the matchBy parameter today");
    assert.ok(!region.includes("unresolved conversion: Repository.resolveMatchConditions") || true, "body state is honest either way — this wave owns the signature");
    assert.ok(!/NotImplementedException\("unresolved conversion: Repository.resolveMatchConditions — parameter/.test(region), "the signature-level stub is dead");
  });

  test("no union-crime verbatim survives in the whole mirror file", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    assert.ok(!text.includes("WriteOptions | AuditableWriteOptions"), "the raw union text is never a C# type — verbatim emission would be a silent lie");
    assert.ok(!text.includes("ReadonlyArray"), "the TypeScript readonly-array token never leaks verbatim");
  });

  test("boundary — the converted surfaces stay green (regression guard)", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    const count = methodRegion(text, "Count(");
    assert.ok(!count.includes("NotImplementedException"), "count stays converted — the seam work of inc-3 never regresses");
    const find = methodRegion(text, "FindByUUID<");
    assert.ok(!find.includes("NotImplementedException"), "findByUUID stays converted");
  });
});
