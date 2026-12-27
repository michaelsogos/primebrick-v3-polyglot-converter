/**
 * CS-W03 batch 13 round-15 wave-F increment-7 — the method-placement spec,
 * written BEFORE the implementation (spec-first doctrine). The end-user
 * result encoded executable:
 *
 *   A private reference method whose signature carries an anonymous object
 *   shape (the `evt` parameter of emitEntityEvent; the array-of-shape return
 *   of uniqueConflictGroups) must convert like every other member — the
 *   shape materializes as a frame carrier through the SAME registry the
 *   module-function positions already use, and the method emits with the
 *   frame-typed signature. Today the shape scan never visits class methods
 *   (the measured hole: generate-core scans internalFunctions/exported-
 *   Functions and type-alias members only), annotationToCs throws on the
 *   type literal, and the method is silently absent from the emitted class
 *   while its call sites reference it — the CS1061 direct sites plus the
 *   phantom inference cascade measured at 20/59 census sites (34%) on a
 *   single root.
 *
 * The compile-layer measure is the cascade census: Repository.cs:377/672/
 * 765 direct + the V-inference phantom family inside 660-830.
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

describe("round-15 wave-F increment-7 — class-method anonymous shapes materialize as frame carriers, methods emit", () => {
  test("uniqueConflictGroups emits with a frame-typed return — never silently absent while referenced", { timeout: 120_000 }, () => {
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous — the spec never measures a missing module");
    // positive: the method exists in the emitted class. The return type
    // must be a frame-carrier list — the reference return shape is an
    // array of anonymous objects, never object-tree materialization.
    const methodEmitted = /UniqueConflictGroups\s*\(/.test(emission);
    const frameTyped = /List<\s*UniqueConflictGroups\w*Frame\s*>\s+UniqueConflictGroups\s*\(/.test(emission)
      || /global::System\.Collections\.Generic\.List<\s*UniqueConflictGroups\w*Frame\s*>\s+UniqueConflictGroups\s*\(/.test(emission);
    assert.ok(
      methodEmitted && frameTyped,
      `uniqueConflictGroups must emit with a frame-carrier return type (methodEmitted=${methodEmitted} frameTyped=${frameTyped}) — the absent method is the single root of the 34% cascade census`,
    );
  });

  test("emitEntityEvent emits with a frame-typed evt parameter — never dropped, never object-typed fallback", { timeout: 120_000 }, () => {
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    // positive: the method emits; the evt parameter carries the frame
    // carrier type — a materialized class, never the object-tree fallback.
    const methodEmitted = /EmitEntityEvent\s*\(/.test(emission);
    const frameParam = /EmitEntityEvent\s*\([^)]*\w+\s+evt\s*[,)=]/.test(emission)
      && !/EmitEntityEvent\s*\([^)]*object\??\s+evt/.test(emission);
    // the frame class itself materializes with the shape members.
    const frameExists = /class\s+EmitEntityEvent\w*Frame/.test(emission);
    assert.ok(
      methodEmitted && frameParam && frameExists,
      `emitEntityEvent must emit with a frame-typed evt (methodEmitted=${methodEmitted} frameParam=${frameParam} frameExists=${frameExists})`,
    );
  });

  test("the frame carriers hold the reference members — name/cols typed, never shapeless bags", { timeout: 120_000 }, () => {
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    // the uniqueConflictGroups return-shape frame carries the reference
    // members verbatim (D-CS5 snake_case where present, never renamed):
    // name + cols. The evt frame carries action/uuid. Shapeless carriers
    // would make the cascade heal vacuous — member access must type-check.
    const groupsFrameMatch = emission.match(/class\s+(UniqueConflictGroups\w*Frame)[\s\S]*?\n}/);
    assert.ok(groupsFrameMatch, "the uniqueConflictGroups frame never materialized");
    const body = groupsFrameMatch![0];
    assert.ok(/public\s+string\??\s+name/.test(body), `frame member 'name' missing or untyped: ${body.slice(0, 200)}`);
    assert.ok(/public\s+\S+\s+cols/.test(body), `frame member 'cols' missing: ${body.slice(0, 200)}`);
  });

  test("indexed-access member types resolve through the checker to the curated carrier — cols is List<EntityPersistenceColumnMeta>", { timeout: 120_000 }, () => {
    // Written at closeout codifying the contract — the resolution was
    // developed measurement-first mid-investigation (the compile probe is
    // the end-user gate, 62→55 unique), never spec-first: the indexed-
    // access family emerged as the composition layer of the placement fix.
    // The contract: `EntityPersistenceMeta["columns"][string][]` never
    // emits as List<object> — the checker expansion matches the probe-
    // exact megaframe key of the curated carrier EntityPersistenceColumnMeta
    // (measured: import-qualification and optional-undefined residue strip),
    // so member access c.propertyKey/c.sqlName/c.defaultSql type-checks.
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    const groupsFrameMatch = emission.match(/class\s+(UniqueConflictGroups\w*Frame)[\s\S]*?\n}/);
    assert.ok(groupsFrameMatch, "the uniqueConflictGroups frame never materialized");
    const body = groupsFrameMatch![0];
    assert.ok(
      /List<\s*EntityPersistenceColumnMeta\s*>\s+cols/.test(body),
      `cols must carry the curated carrier element type, never object — body: ${body.slice(0, 300)}`,
    );
    assert.ok(
      !/List<\s*object\s*>\s+cols/.test(body),
      "cols emitted as List<object> — the indexed-access resolution regressed to the opaque node text",
    );
  });
});
