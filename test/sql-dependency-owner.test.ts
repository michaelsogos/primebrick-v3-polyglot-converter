/**
 * CS-W03 batch 13 round-14 — the cross-module owner mechanism spec, written
 * BEFORE the implementation (spec-first doctrine). The end-user result
 * encoded executable:
 *
 *   the SQL-generation dependency chain converts — the modules repository.ts
 *   imports from (types/uuid, meta/column-pg-io, query/query-builder,
 *   query/streaming) become conversion targets with manifest placements,
 *   cross-module symbols resolve to their qualified owner placement exactly
 *   like dsl.ts already does in production, and the repository families
 *   that were honestly unresolved (round-13 reclassification) collapse:
 *
 *   1. THE FOUR DEPENDENCY MODULES CONVERT — uuid (67-line zero-import
 *      leaf), streaming (65 lines), column-pg-io, query-builder: every
 *      exported symbol accounted, zero unresolved. The probe census
 *      measured the gap families — placements (mechanical), the bounded
 *      machinery idioms (replaceAll/in-operator/JSON.stringify/…), the
 *      decimal cross-package owner resolution.
 *
 *   2. THE REPOSITORY FAMILIES DIE — the function-level unresolved of
 *      repository.ts no longer carries the cross-module names
 *      (quoteIdent 180 reference uses, isUuidV7/newUuidV7, hydrateEntityRow):
 *      the owner resolution flows the qualified placement into the
 *      emission, or the remaining blocker is honestly different — never
 *      the same silent hole.
 *
 *   3. THE PERIMETER HOLDS — sequence.ts stays zero-unresolved and the
 *      engine-verbatim battery (round-13 doctrine) stays zero-hit across
 *      every generated file: the owner mechanism rewires resolution,
 *      never reopens the fail-open position.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { loadManifest } from "../src/shared.js";
import { generateAll } from "../src/generate-core.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function generate() {
  const load = loadManifest(root);
  assert.equal(load.state, "loaded", "manifest must load — the spec never tests a broken pipeline");
  if (load.state !== "loaded") throw new Error("unreachable");
  const { results, failures } = generateAll(root, load.manifest);
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  return results;
}

const DEPENDENCY_SOURCES = ["src/types/uuid.ts", "src/meta/column-pg-io.ts", "src/query/query-builder.ts", "src/query/streaming.ts"];

describe("round-14 cross-module owner mechanism — the sql-generation dependency chain converts", () => {
  test("the four dependency modules convert — every exported symbol accounted, zero unresolved", { timeout: 240_000 }, () => {
    const results = generate();
    for (const src of DEPENDENCY_SOURCES) {
      const cov = results.find((r) => r.coverage.source === src);
      assert.ok(cov, `coverage for ${src} missing — the module is not a conversion target`);
      const unresolved = (cov!.coverage.symbols ?? []).filter((s) => s.status === "unresolved");
      assert.equal(unresolved.length, 0,
        `${src} unresolved: ${unresolved.map((s) => `${s.name}: ${String(s.detail).slice(0, 90)}`).join("; ")}`);
    }
  });

  test("the repository cross-module families die — zero unresolved carrying the owner names", { timeout: 240_000 }, () => {
    const results = generate();
    const cov = results.find((r) => r.coverage.source === "src/repository/repository.ts");
    assert.ok(cov, "coverage for repository.ts missing");
    const unresolved = (cov!.coverage.symbols ?? []).filter((s) => s.status === "unresolved");
    const ownerNames = ["quoteIdent", "isUuidV7", "newUuidV7", "hydrateEntityRow", "buildSelectQuery", "buildVectorSearchQuery", "createStream"];
    const stillHoled = unresolved.filter((s) => ownerNames.some((n) => String(s.detail).includes(`'${n}(`)));
    assert.equal(stillHoled.length, 0,
      `owner families still unresolved: ${stillHoled.map((s) => `${s.name}: ${String(s.detail).slice(0, 90)}`).join("; ")}`);
  });

  test("the perimeter holds — sequence zero-unresolved, zero engine-verbatim everywhere", { timeout: 240_000 }, () => {
    const results = generate();
    const cov = results.find((r) => r.coverage.source === "src/sequence.ts");
    assert.ok(cov, "coverage for sequence.ts missing");
    const unresolved = (cov!.coverage.symbols ?? []).filter((s) => s.status === "unresolved");
    assert.equal(unresolved.length, 0, `sequence reclassified: ${unresolved.map((s) => s.name).join(", ")}`);
    // round-13 battery — the fail-open position never reopens
    const engineRx = [
      /\bObject\.(assign|keys|values|entries|freeze|fromEntries)\(/,
      /\bPromise\.(all|race|any|allSettled|resolve|reject)\(/,
      /\.@?(then|catch|finally)\(/,
      /\bDate\.(now|parse)\(/,
    ];
    const generatedDir = path.resolve(root, "..", "primebrick-v3-dal-cs", "src", "PrimeBrick.Dal.Pg", "Generated");
    const hits: string[] = [];
    for (const f of fs.readdirSync(generatedDir).filter((x) => x.endsWith(".cs"))) {
      const lines = fs.readFileSync(path.join(generatedDir, f), "utf-8").split("\n");
      for (let i = 0; i < lines.length; i++) {
        const t = lines[i]!.trim();
        if (t.startsWith("///") || t.startsWith("//")) continue;
        if (engineRx.some((rx) => rx.test(lines[i]!))) hits.push(`${f}:${i + 1} ${t.slice(0, 80)}`);
      }
    }
    assert.equal(hits.length, 0, `engine verbatim leaks:\n${hits.join("\n")}`);
  });
});
