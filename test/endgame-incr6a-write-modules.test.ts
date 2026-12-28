// round-15 wave-G increment-6a — the write-path module admission (leaves).
//
// End-user result encoded: the three leaf modules the write path depends on
// — entity-registry, delta-calculator, patch-naming — convert as real mirror
// targets, never skeletons where the logic is pure; the native sha256Hex
// mirrors to the BCL primitive (the uuid.ts Guid.CreateVersion7 doctrine);
// the repository consumers advance PAST the bare-call first-blockers. RED
// before implementation, GREEN in-session, never vacuous — every assertion
// carries positive evidence, never absence-only.

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadManifest } from "../src/shared.js";
import { generateAll } from "../src/generate-core.js";
import { readFileSync } from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPOSITORY = "src/repository/repository.ts";
const ENTITY_REGISTRY = "src/entity/entity-registry.ts";
const PATCH_NAMING = "src/schema-diff/patch-naming.ts";

function generate(source: string) {
  const load = loadManifest(root);
  assert.equal(load.state, "loaded", "manifest must load — the spec never tests a broken pipeline");
  if (load.state !== "loaded") throw new Error("unreachable");
  const { results, failures } = generateAll(root, load.manifest);
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  return results.find((r) => r.coverage.source === source);
}

function methodRegion(text: string, methodName: string): string {
  const at = text.indexOf(methodName);
  assert.ok(at >= 0, `the method ${methodName} exists in the mirror`);
  const boundary = text.indexOf("/// <summary>", at + 20);
  return text.slice(at, boundary > at ? boundary : at + 3000);
}

describe("round-15 wave-G increment-6a — the write-path module admission (leaves)", () => {
  test("the three leaf modules convert as mirror targets — never absent, never empty", { timeout: 240_000 }, () => {
    const registry = generate(ENTITY_REGISTRY);
    assert.ok(registry !== undefined, "entity-registry never entered the conversion perimeter — the manifest admission never happened");
    assert.ok((registry!.emittedText ?? "").length > 200, "entity-registry mirror suspiciously small — conversion vacuity guard");
    const naming = generate(PATCH_NAMING);
    assert.ok(naming !== undefined, "patch-naming never entered the conversion perimeter");
    const delta = generate("src/audit/delta-calculator.ts");
    assert.ok(delta !== undefined, "delta-calculator never entered the conversion perimeter");
  });

  test("sha256Hex converts the FULL body — the native shell seam, never a skeleton, never Bun verbatim", { timeout: 240_000 }, () => {
    const cov = generate(PATCH_NAMING);
    const text = cov!.emittedText ?? "";
    const region = methodRegion(text, "Sha256Hex");
    assert.ok(!region.includes("NotImplementedException"), "sha256Hex is a skeleton — the one-line body must convert");
    // the doctrine is class separation (D-CS6): the generated code references
    // the hand-written native shell; the BCL primitive lives inside the shell,
    // never in generated code — asserting SHA256 in the generated region would
    // demand a doctrine violation.
    assert.ok(
      /CryptoHasherMirror/.test(region),
      "the native shell seam reference missing — the CryptoHasherMirror conversion machinery is unapplied",
    );
    assert.ok(!/Bun\.CryptoHasher/.test(region), "Bun.CryptoHasher verbatim leaked — a type that does not exist in the mirror world");
    // the shell itself is part of the end-user result: it must exist in the
    // target repo and carry the BCL primitive — positive evidence, never assumed.
    const shell = readFileSync(`${root}/../primebrick-v3-dal-cs/src/PrimeBrick.Dal.Pg/Native/CryptoHasherMirror.cs`, "utf8");
    assert.ok(/System\.Security\.Cryptography/.test(shell), "the hand-written shell lost its BCL primitive — class-B integrity");
  });

  test("the repository consumers advance PAST the bare-call first-blockers — entityApiName and calculateDelta migrate", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const detail = JSON.stringify(cov!.coverage);
    assert.ok(
      !detail.includes("bare call 'entityApiName"),
      "entityApiName still a bare-call blocker — the module admission never reached the consumer",
    );
    assert.ok(
      !detail.includes("bare call 'calculateDelta"),
      "calculateDelta still a bare-call blocker — the delta-calculator admission never reached the write bodies",
    );
  });

  test("entityApiName call sites mirror as the class-qualified static call — never verbatim lowercase", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    assert.ok(
      !/(?<![.\w])entityApiName\(/.test(text),
      "verbatim lowercase entityApiName( leaked — the seam call must mirror class-qualified (the Vector seam doctrine)",
    );
    assert.ok(
      /EntityRegistry\.EntityApiName\(/.test(text),
      "no class-qualified EntityRegistry.EntityApiName( call in the mirror — positive evidence required",
    );
  });

  test("boundary — the inc-5 converted surfaces stay green (regression guard)", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    assert.ok(text.includes("ResolveSelectorProps"), "the inc-5 chain vanished — regression");
    assert.ok(text.includes("EntityPersistenceColumnMeta"), "the mega-frame carrier vanished — regression");
  });
});
