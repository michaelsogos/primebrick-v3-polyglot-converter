/**
 * round-15 wave-G increment-5 — the matchBy chain in the write bodies,
 * written BEFORE the implementation (spec-first doctrine). The end-user
 * result:
 *
 *   The matchBy resolver chain — the internal machinery EVERY write method
 *   consumes to identify target rows — converts end-to-end: resolveSelectorProps,
 *   resolveMatchConditions, resolveBulkMatchColumns exist in the mirror with
 *   REAL bodies, never skeletons. The consumption discrimination
 *   `matchBy == null ? [] : typeof matchBy === "string" ? [matchBy] : [...matchBy]`
 *   mirrors as the exact is-string pattern — object? in the mirror is the
 *   honest erasure, and the runtime discrimination is the reference behavior
 *   verbatim. The four write bodies (update/delete/restore/hardDelete) advance
 *   PAST the cast — their first-blocker migrates downstream, measured.
 *
 * Receipts: plan TIC inc-5 (census-closure 2026-12-28); reference
 * repository.ts:2531-2573 (resolveSelectorProps integral), :2553 (the
 * discrimination), :2574-2581 (resolveMatchConditions + inline return shape),
 * :3483-3486 (the update-body cast); convert-expr.ts:587-607 (resolveFallback
 * multi-union loud), :4340-4363 (typeofPattern exists); coverage post-inc-4
 * (the four write bodies die on the same cast).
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

/** method-delimited region — same doctrine as inc-3/inc-4: the next member
 *  summary closes the window, never fixed-width bleeding. */
function methodRegion(text: string, methodName: string): string {
  const at = text.indexOf(methodName);
  assert.ok(at >= 0, `the method ${methodName} exists in the mirror`);
  const boundary = text.indexOf("/// <summary>", at + 20);
  return text.slice(at, boundary > at ? boundary : at + 3000);
}

describe("round-15 wave-G increment-5 — the matchBy chain end-to-end", () => {
  test("resolveMatchConditions converts the FULL body — never a skeleton again", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    const region = methodRegion(text, "ResolveMatchConditions(");
    assert.ok(
      !region.includes("NotImplementedException"),
      "the resolver is a throw-skeleton today — the write methods consume it for row identity",
    );
  });

  test("the matchBy discrimination mirrors as the exact is-string pattern", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    const region = methodRegion(text, "ResolveSelectorProps(");
    assert.ok(!region.includes("NotImplementedException"), "resolveSelectorProps full body — the normalization lives here");
    // the reference typeof discrimination IS the runtime behavior — the mirror
    // carries the is-string pattern, never a truthiness hack nor a dropped branch.
    assert.ok(
      /is string/.test(region),
      "the typeof matchBy === \"string\" discrimination must surface as an is-string pattern — object? is the honest erasure exactly because the consumption discriminates",
    );
  });

  test("the normalization never drops the array branch — single-string AND array both survive", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    const region = methodRegion(text, "ResolveSelectorProps(");
    // nested ternary: null → empty, string → single-element, else array-copy.
    // A mirror collapsing to only one branch loses writes the reference accepts.
    assert.ok(!region.includes("NotImplementedException"), "full body first — branch assertions are vacuous on a skeleton");
    const branches = (region.match(/is string/g) ?? []).length;
    assert.ok(branches >= 1, "the string branch exists");
    // the array-copy branch mirrors the spread — a list copy/clone operation
    // must exist in the region (the exact API shape is implementation space,
    // the EXISTENCE of the branch is the contract).
    assert.ok(
      region.includes("new global::System.Collections.Generic.List") || region.includes(".ToList(") || region.includes("List<string>"),
      "the array branch must copy the list — the reference spread [...matchBy] never mutates the caller array",
    );
  });

  test("the four write bodies advance PAST the union cast — first-blocker migrates downstream", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    // measured through coverage unresolved detail, never absence-of-error
    // vacuity: the detail must no longer name the union cast as the blocker.
    const repo = cov!.coverage;
    const detail = JSON.stringify(repo);
    assert.ok(
      !detail.includes("type fallback 'string | readonly stri"),
      "the union-cast first-blocker is dead — the write bodies advance to the next measured blocker",
    );
  });

  test("boundary — zero union-crime verbatim in the mirror file", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    assert.ok(
      !/string\s*\|\s*readonly string\[\]/.test(text),
      "the primitive union never surfaces verbatim — it erases or it is loud, never half-converted",
    );
  });

  test("boundary — the converted surfaces stay green (regression guard)", { timeout: 240_000 }, () => {
    const load = loadManifest(root);
    if (load.state !== "loaded") throw new Error("unreachable");
    const { results } = generateAll(root, load.manifest);
    const queryBuilder = results.find((r) => r.coverage.source === "src/query/query-builder.ts");
    assert.ok(queryBuilder?.emittedText?.includes("class"), "QueryBuilder still converts — the wave never burns the converted world");
  });
});
