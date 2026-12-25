/**
 * CS-W03 batch 13 round-15 wave-F increment-4 — the module-level symbol
 * visibility spec, written BEFORE the implementation (spec-first doctrine).
 * The end-user result encoded executable:
 *
 *   A module-level helper declared once in the reference module is visible
 *   at every usage the reference compiler accepts — never dependent on
 *   WHICH class the mirror happens to split the module into. TypeScript
 *   module scope is flat: the Repository class, the module ops functions
 *   and the construction-token consts all see each other bare. The mirror
 *   emits module-level symbols into the module ops class (RepositoryOps,
 *   ColumnPgIo) — usages inside OTHER classes of the same file must carry
 *   the owner-class qualification, and the emission of every module-level
 *   symbol must actually land: a coverage row that claims "converted"
 *   while the emission gate silently skips is the two-tables lie the
 *   campaign exists to kill.
 *
 * The compile-layer measure is the CS0103 census family (probe ledgered in
 * the increment-4 TIC): EscapeLiteral x4+ and RepoInternal x1 unqualified
 * cross-class in Repository.cs, PropKeyToSqlNameCache x2 never emitted in
 * ColumnPgIo.cs (WeakMap nested-generic emission-gate bug: the flat regex
 * `[^>]+` can never match `Map<string, string>`).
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

describe("round-15 wave-F increment-4 — module-level symbol visibility", () => {
  test("cross-class usages carry the owner-class qualification — never a bare name inside another class", { timeout: 120_000 }, () => {
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous — the spec never measures a missing module");
    // positive: the usage sites inside the Repository instance class are
    // qualified with the owner ops class — escapeLiteral/REPO_INTERNAL live
    // in RepositoryOps, a bare name inside class Repository never compiles.
    const qualifiedEscapes = emission.match(/RepositoryOps\.EscapeLiteral\(/g) ?? [];
    assert.ok(
      qualifiedEscapes.length >= 3,
      `expected the Repository.cs:618-642 usage sites qualified as RepositoryOps.EscapeLiteral — found ${qualifiedEscapes.length}: cross-class visibility is broken`,
    );
    assert.ok(
      /RepositoryOps\.RepoInternal\b/.test(emission),
      "the construction-token usage inside the Repository constructor is not owner-qualified — CS0103 by construction",
    );
    // negative: zero BARE usages survive anywhere — occurrences of the
    // callee name are either the declaration line or owner-qualified; the
    // remainder is exactly the CS0103 census shape.
    assert.equal(
      countUnqualifiedUsages(emission),
      0,
      `bare unqualified EscapeLiteral usages survive in the emission — the instance class cannot resolve them`,
    );
  });

  test("the WeakMap registration-store const is emitted as its strong Dictionary mirror — coverage and emission are one table", { timeout: 120_000 }, () => {
    const cov = generate(COLUMN_PG_IO);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    // positive: the mirror definition lands — constructor-keyed metadata,
    // strong Dictionary mirror (the coverage detail IS the ratified design).
    assert.ok(
      /Dictionary<[^>]*Type[^>]*,\s*[^>]+>\s+PropKeyToSqlNameCache\s*=/.test(emission) || /PropKeyToSqlNameCache\s*=\s*new\s+global::System\.Collections\.Generic\.Dictionary/.test(emission),
      "PropKeyToSqlNameCache is never emitted — the WeakMap nested-generic emission gate skips it while the coverage claims converted: the two-tables lie",
    );
    // the coverage row agrees — one table, never two.
    const sym = cov!.coverage.symbols?.find((s: { name: string }) => s.name === "propKeyToSqlNameCache");
    assert.equal(sym?.status, "converted", "the coverage row must say converted — and it must be TRUE");
  });

  test("the usage sites of the cache resolve — the const indexer machinery lands on the emitted mirror", { timeout: 120_000 }, () => {
    const cov = generate(COLUMN_PG_IO);
    const emission = cov!.emittedText ?? "";
    // ColumnPgIo.cs:475/483 — MapGetOrNull read + indexer write on the
    // cache. Both sites sit inside the ops class itself; qualification is
    // valid everywhere, so the emission may carry either the bare or the
    // qualified shape — what the spec forbids is the MISSING DEFINITION,
    // which the compile layer measured as CS0103 + cascade CS0021.
    const uses = emission.match(/PropKeyToSqlNameCache/g) ?? [];
    assert.ok(uses.length >= 3, `expected definition + at least 2 usages of the cache mirror — found ${uses.length}: usages without a definition are the CS0103 census`);
  });

  test("module-level symbols carry ASSEMBLY visibility — the TS module-scope mirror never walls a sibling class out", { timeout: 120_000 }, () => {
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    // the incr-4 census completion: qualification without accessibility
    // moved CS0103 to CS0122 — EscapeLiteral emitted `private static` while
    // the Repository instance class consumes it. TS module scope is visible
    // to EVERY class the module splits into; the narrowest C# visibility
    // covering that unit is internal (the RepoInternal const precedent —
    // the same ratified reasoning). private walls the sibling class out:
    // that is not a visibility mirror, it is a compile error by construction.
    assert.ok(
      /internal static string EscapeLiteral\(/.test(emission),
      "EscapeLiteral is not internal — cross-class consumers compile-error CS0122 exactly where CS0103 died",
    );
    assert.ok(
      !/private static string EscapeLiteral\(/.test(emission),
      "private module-level functions wall sibling classes out — TS module scope never does that",
    );
    // the construction-token const already chose internal in incr-4 — the
    // uniform rule: module-level non-exported symbols are internal, never private.
    const privateConsts = emission.match(/private static readonly object RepoInternal/g) ?? [];
    assert.equal(privateConsts.length, 0, "module-level consts walled private — same visibility-mirror break");
  });

});

// helpers — textual precision for the negative probe
function countUnqualifiedUsages(emission: string): number {
  // every `EscapeLiteral(` occurrence that is neither the declaration nor
  // owner-qualified is a broken usage.
  const all = (emission.match(/EscapeLiteral\(/g) ?? []).length;
  const decl = (emission.match(/static string EscapeLiteral\(/g) ?? []).length;
  const qualified = (emission.match(/RepositoryOps\.EscapeLiteral\(/g) ?? []).length;
  return all - decl - qualified;
}
