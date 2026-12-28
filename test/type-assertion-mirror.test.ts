/**
 * CS-W03 batch 13 round-15 wave-F increment-11 — the author-written
 * type-assertion mirror spec, written BEFORE the implementation
 * (spec-first doctrine). The end-user result encoded executable — the
 * two roots measured in the increment-11 TIC:
 *
 *   (a) AS-CAST COMPLETION — the reference writes `v as bigint` /
 *       `versionValue as bigint` (repository.ts:202/308): an author-written
 *       trust boundary. The narrowing-cast machinery (convert-expr.ts:2724+)
 *       exists but its objectish gate never matches the flow type `{}` —
 *       TypeScript prints `{}` for unknown-minus-null/undefined after the
 *       `!== undefined && !== null` guards (probe-measured), so the cast
 *       falls through and the operand converts bare — object where
 *       BigInteger is needed, CS0266 measured at Repository.cs:1368/1423.
 *   (b) TYPE-PREDICATE FILTER — `.filter((u): u is string => ...)`
 *       (repository.ts:611) is an author-written narrowing proof: after the
 *       filter TypeScript types the array string[]. The LINQ mirror
 *       (convert-expr.ts:2264) carries no narrowing — uuids evaporates to
 *       object elements and `uuid = uuid` fails CS0266 at Repository.cs:386.
 *       The exact mirror: Enumerable.Cast<string> after the Where — it can
 *       never throw because the filter already proved the type (the same
 *       trust level the reference claims).
 *
 * The compile-layer measure is the probe census: CS0266 Repository.cs:386/
 * 1368/1423 — three unique sites.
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

const REPOSITORY = "src/repository/repository.ts";

describe("round-15 wave-F increment-11 — author-written type-assertion mirrors: as-cast completion + type-predicate filter", () => {
  test("v as bigint — the author-written cast mirrors as the explicit conversion in AuditEntityId, never a bare object return", { timeout: 120000 }, () => {
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous — the spec never measures a missing module");
    // the method region: AuditEntityId returns BigInteger? — the return of v
    // must carry the explicit conversion the reference author wrote.
    const auditAt = emission.indexOf("BigInteger? AuditEntityId(");  // the definition, never the call sites (wave-G: write bodies call the helper)
    const auditRegion = emission.slice(auditAt, auditAt + 3000);
    assert.ok(auditRegion.includes("return"), "AuditEntityId emission missing — the method must exist");
    assert.ok(
      !/return\s+v\s*;/.test(auditRegion),
      "bare `return v` survives — the `v as bigint` trust boundary dropped (object where BigInteger is needed)",
    );
    assert.ok(
      /return\s+.*BigInteger.*\bv\b/.test(auditRegion) || /return\s+\(?.*\bv\b.*\)?\s*;/.test(auditRegion) && /BigInteger/.test(auditRegion),
      "the return never materializes the BigInteger conversion the reference author wrote",
    );
  });

  test("versionValue as bigint — the object-literal member assertion mirrors inside the extraction frame init", { timeout: 120000 }, () => {
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    // negative: bare object assignment into the BigInteger-typed frame member —
    // extractVersion returns { expectedVersion: bigint; ... } and the reference
    // writes `versionValue as bigint` (repository.ts:308).
    assert.ok(
      !/expectedVersion\s*=\s*versionValue\b(?!\s*\))/.test(emission) || /expectedVersion\s*=\s*\(?\s*global::System\.Numerics\.BigInteger/.test(emission),
      "bare `expectedVersion = versionValue` survives without the cast — the assertion dropped inside the frame init",
    );
    assert.ok(
      /expectedVersion\s*=\s*\(.{0,60}BigInteger.{0,30}\)\s*versionValue/.test(emission)
        || /expectedVersion\s*=\s*\(.{0,60}BigInteger.{0,30}\)\s*\(?versionValue/.test(emission),
      "the frame init never materializes the explicit BigInteger conversion of versionValue",
    );
  });

  test("type-predicate filter — the uuids chain carries Enumerable.Cast<string> after the Where, the exact mirror of the author's narrowing proof", { timeout: 120000 }, () => {
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    // the chain: items.map(item => item["uuid"]).filter((u): u is string => ...)
    // — after the author's proof the elements ARE strings (repository.ts:610-611).
    const uuidsIdx = emission.indexOf("var uuids");
    assert.ok(uuidsIdx > 0, "uuids declaration emission missing");
    const chainRegion = emission.slice(uuidsIdx, uuidsIdx + 3000);
    assert.ok(
      /Enumerable\.Cast<\s*string\s*>/.test(chainRegion),
      "Enumerable.Cast<string> missing after the Where — the type-predicate narrowing proof dropped: uuids elements stay object and every use site fails",
    );
    // wrap-order contract — nested static-call composition executes innermost-
    // first: the Cast must WRAP the Where (textually it precedes it), so the
    // filter proves before the cast trusts. A Cast around the unfiltered
    // receiver would throw on exactly the elements the filter exists to
    // exclude — semantics inversion, never emitted.
    assert.ok(
      /Enumerable\.Cast<\s*string\s*>\(\s*global::System\.Linq\.Enumerable\.Where/.test(chainRegion),
      "the Cast must wrap the Where — filter-then-narrow execution order, never cast-then-filter",
    );
  });
});
