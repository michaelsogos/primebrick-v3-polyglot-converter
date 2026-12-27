/**
 * CS-W03 batch 13 round-15 wave-F increment-10 — the return-inference
 * mirror spec, written BEFORE the implementation (spec-first doctrine).
 * The end-user result encoded executable — the root measured in the
 * increment-10 TIC:
 *
 *   TypeScript infers the return type of an unannotated function/method —
 *   it is part of the language semantics, not an implementation detail.
 *   The converter instead emits `void` whenever the annotation is missing
 *   (convert-module.ts:280, convert-class.ts:313), while the body still
 *   returns values: the emission is broken BY CONSTRUCTION (CS0127 at the
 *   definition) and every use site cascades (void-assign CS0815, foreach-
 *   over-void CS1579 — four unique probe sites measured). The inference
 *   mirror is not invention: arrowConstSignature (convert-module.ts:343)
 *   already resolves `arrow.getReturnType()` — the pattern is ratified,
 *   the hole is its incompleteness.
 *
 * The compile-layer measure is the probe census: CS0127 QueryBuilder.cs:404
 * + Repository.cs:508, CS0815 QueryBuilder.cs:232, CS1579 QueryBuilder.cs:527.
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

const QUERYBUILDER = "src/query/query-builder.ts";
const REPOSITORY = "src/repository/repository.ts";

describe("round-15 wave-F increment-10 — return-inference mirror: unannotated value-returning functions emit the checker-inferred type, never void", () => {
  test("fleSecuredCols — the unannotated module function emits the inferred column-meta list, never void (the CS0127/CS0815/CS1579 cascade root)", { timeout: 120000 }, () => {
    const cov = generate(QUERYBUILDER);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous — the spec never measures a missing module");
    // negative: void here is the lie — the body returns Object.values(...).filter(...)
    // in the reference (query-builder.ts:33-36) and the checker infers the shape.
    assert.ok(
      !/void\s+FleSecuredCols\s*\(/.test(emission),
      "FleSecuredCols still emits void — the inference hole is open (CS0127 at the definition, CS0815/CS1579 cascading at the use sites)",
    );
    // positive: the resolution lands on the CURATED carrier — the shape IS
    // EntityPersistenceMeta["columns"][string] (the incr-7 probe-exact match),
    // never a fresh frame minted for the same shape (anti-fragmentation).
    assert.ok(
      /List<\s*(?:global::PrimeBrick\.Dal\.Pg\.)?EntityPersistenceColumnMeta\s*>\s+FleSecuredCols\s*\(/.test(emission)
        || /EntityPersistenceColumnMeta\[\]\s+FleSecuredCols\s*\(/.test(emission),
      "FleSecuredCols does not resolve to the curated EntityPersistenceColumnMeta list — the inferred shape fragmented or evaporated",
    );
  });

  test("seqBoundColumns — the unannotated private class method emits the inferred type, never void (Repository.cs:508 measured)", { timeout: 120000 }, () => {
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    assert.ok(
      !/void\s+SeqBoundColumns\s*\(/.test(emission),
      "SeqBoundColumns still emits void — the class-method inference hole is open",
    );
    assert.ok(
      /List<\s*(?:global::PrimeBrick\.Dal\.Pg\.)?EntityPersistenceColumnMeta\s*>\s+SeqBoundColumns\s*\(/.test(emission)
        || /EntityPersistenceColumnMeta\[\]\s+SeqBoundColumns\s*\(/.test(emission),
      "SeqBoundColumns does not resolve to the curated EntityPersistenceColumnMeta list",
    );
  });

  test("void-genuine control — inference never invents: a genuinely-void unannotated method resolves void through the helper itself, and no fresh frame fragments the column-meta shape", { timeout: 120000 }, async () => {
    // census correction (measured mid-flight): error/warn/info at
    // repository.ts:164-166 are OBJECT-LITERAL methods of the noop logger,
    // never class methods — no genuinely-void unannotated class method exists
    // in the conversion scope. The control therefore probes the helper
    // directly: inference over a genuinely-void method must answer void,
    // never invent a type where the reference returns nothing.
    const { Project } = await import("ts-morph");
    const { inferUnannotatedReturnCs } = await import("../src/convert-module.js");
    const project = new Project({ tsConfigFilePath: path.resolve(root, "..", "primebrick-dal-v3", "tsconfig.json") });
    const sf = project.getSourceFile(path.resolve(root, "..", "primebrick-dal-v3", "src/repository/repository.ts"));
    assert.ok(sf, "reference source unreachable — the control never measures vacuously");
    let voidish: string | null = null;
    sf!.forEachDescendant((n) => {
      if (voidish !== null) return;
      if (n.getKindName() === "MethodDeclaration") {
        const m = n as import("ts-morph").MethodDeclaration;
        if (m.getName() === "error" && m.getReturnTypeNode() === undefined) {
          voidish = inferUnannotatedReturnCs(m);
        }
      }
    });
    assert.equal(voidish, "void", "inference invented a type for a genuinely-void method — the mechanism lies where the reference returns nothing");
    // anti-fragmentation on the whole module: the column-meta shape materializes
    // through the curated carrier — a fresh *Frame class wrapping propertyKey/
    // sqlName is the defect (same shape, second nominal type).
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    const qb = generate(QUERYBUILDER);
    const qbEmission = qb!.emittedText ?? "";
    assert.ok(
      !/class\s+\w*FleSecuredCols\w*Frame/.test(qbEmission) && !/class\s+\w*SeqBoundColumns\w*Frame/.test(emission),
      "a fresh frame carrier was minted for the inferred column-meta shape — fragmentation instead of curated-carrier resolution",
    );
  });
});
