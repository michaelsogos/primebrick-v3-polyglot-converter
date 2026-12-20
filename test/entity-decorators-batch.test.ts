/**
 * CS-W03 batch 9 — the entity-decorators conversion spec, written BEFORE the
 * implementation (spec-first doctrine, batch-8 stop-gate amendment). The
 * end-user result of the batch, encoded executable:
 *
 *   the reference module meta/entity-decorators.ts — the metadata machinery
 *   the whole repository runtime consumes (readers ×36/×31/×27 use sites in
 *   repository.ts, recon-measured) — converts with every exported symbol
 *   accounted: CONVERTED or EXCLUDED-WITH-JUSTIFICATION, never unresolved,
 *   never silently dropped. The emission carries zero TypeScript-engine
 *   idiom leaks — a leak is proof the conversion is verbatim-theatre, not a
 *   behavioral mirror.
 *
 * The design boundary encoded here (ledgered in the workspace plan before
 * the code): the decorator FACTORIES are the language-metaprogramming
 * engine binding — C# attributes are declarative, never executable — so
 * they are excluded-justified and reborn as thin native attribute shells
 * plus a reflection loader (class-B). The READER family — the assembly
 * chain logic, the expensive part, the reason the program exists — must
 * CONVERT, never shell.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadManifest } from "../src/shared.js";
import { generateAll } from "../src/generate-core.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = "src/meta/entity-decorators.ts";
const TARGET_REL = path.join(
  "..", "primebrick-v3-dal-cs", "src", "PrimeBrick.Dal.Pg", "Generated", "EntityDecorators.cs",
);

function run() {
  const load = loadManifest(root);
  assert.equal(load.state, "loaded", "manifest must load — the spec never tests a broken pipeline");
  if (load.state !== "loaded") throw new Error("unreachable");
  const { results, failures } = generateAll(root, load.manifest);
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const target = results.find((r) => r.coverage.source === SOURCE);
  assert.ok(target, `coverage for ${SOURCE} missing — the module is not even a manifest target`);
  return { target: target!, manifest: load.manifest };
}

/** The reader family — recon-measured consumption surface of repository.ts
 *  (getColumnName ×36, getEntityPersistenceMeta ×31, getQualifiedTableName ×27)
 *  plus the assembly chain they close over. These are the class-A logic of the
 *  module: they must CONVERT, shelling them is the failure mode the program
 *  exists to prevent. */
const READER_FAMILY = [
  "getEntityPersistenceMeta", "getColumnName", "getQualifiedTableName", "getTableName",
  "getPrimaryKeyColumn", "physicalBaseColumns", "syncImplicitEntityColumns", "isEntityClass",
  "hasAuditTrail", "isClonableEntity", "getEntityName", "getCalculatedColumn",
  "listEntityPersistencePropertyKeys", "getDictFacet", "getRelationFacet",
];

describe("entity-decorators conversion — the batch-9 end-user result", () => {
  test("every exported symbol carries a placement decision — converted or excluded-justified, zero unresolved", { timeout: 120_000 }, () => {
    const { target } = run();
    const unresolved = target.coverage.symbols.filter((s) => s.status === "unresolved");
    assert.equal(
      unresolved.length, 0,
      `${unresolved.length} unresolved symbol(s):\n` +
        unresolved.map((s) => `  ${s.name} — ${s.detail ?? ""}`).join("\n"),
    );
  });

  test("exclusions are always justified — never a silent drop", { timeout: 120_000 }, () => {
    const { target } = run();
    const bare = target.coverage.symbols.filter(
      (s) => s.status === "excluded" && (!s.detail || s.detail.trim().length < 20),
    );
    assert.equal(
      bare.length, 0,
      `exclusion(s) without a real justification: ${bare.map((s) => s.name).join(", ")}`,
    );
  });

  test("the reader family converts — the assembly-chain logic is never shelled", { timeout: 120_000 }, () => {
    const { target } = run();
    for (const name of READER_FAMILY) {
      const sym = target.coverage.symbols.find((s) => s.name === name);
      assert.ok(sym, `reader ${name} missing from coverage — dropped silently is the unforgivable outcome`);
      assert.equal(
        sym!.status, "converted",
        `reader ${name} is ${sym!.status} — the assembly-chain logic must convert (class-A), ` +
          `shelling it hands the expensive part to manual writing: ${sym!.detail ?? ""}`,
      );
    }
  });

  test("the emission carries zero TypeScript-engine idiom leaks", { timeout: 120_000 }, () => {
    run();
    const file = path.join(root, TARGET_REL);
    assert.ok(fs.existsSync(file), `${TARGET_REL} not emitted`);
    // CASE-SENSITIVE scan — the engine idioms are capitalized type/namespace
    // names (PropertyKey the TYPE, WeakMap, Object.getPrototypeOf). The first
    // version of this test lowercased the emission and false-positive'd on
    // `propertyKey` — a legitimate WIRE FIELD NAME preserved verbatim per
    // the never-rename doctrine (D-CS5). Case-sensitivity is exactly the
    // boundary between the type leak (capital) and the field name (small).
    const text = fs.readFileSync(file, "utf8");
    // word-boundary matching for the capitalized type tokens — `PropertyKey`
    // the TYPE leaks bare, while the legitimate converted function name
    // `ListEntityPersistencePropertyKeys` carries it pluralized inside a
    // longer identifier: substring matching cannot tell them apart.
    const wordTokens = ["WeakMap", "PropertyKey", "Reflect"];
    const substringTokens = ["getPrototypeOf", "reflect-metadata", "Object.keys(", "Function.prototype"];
    const leaks = [
      ...wordTokens.filter((needle) => new RegExp(`\\b${needle}\\b`).test(text)),
      ...substringTokens.filter((needle) => text.includes(needle)),
    ];
    assert.equal(
      leaks.length, 0,
      `TypeScript-engine idiom leak(s) in the emission — verbatim-theatre, not conversion: ${leaks.join(", ")}`,
    );
  });

  test("regeneration is byte-identical — the pipeline output is deterministic", { timeout: 240_000 }, () => {
    const first = run();
    const file = path.join(root, TARGET_REL);
    const a = fs.readFileSync(file, "utf8");
    void first;
    run();
    const b = fs.readFileSync(file, "utf8");
    assert.equal(a, b, "regeneration drifted — the pipeline is non-deterministic for this module");
  });
});
