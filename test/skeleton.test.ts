/**
 * Converter skeleton internal tests (CS-W00) — pipeline mechanics only.
 * Conformance judgment NEVER lives here: golden correctness belongs to the
 * fabric harness; these tests prove the skeleton plumbing is honest.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { validateManifest } from "../src/manifest.js";
import { parseToIr } from "../src/parse.js";
import { loadManifest, NO_TARGETS_MESSAGE } from "../src/shared.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("manifest validation", () => {
  test("accepts the minimal valid empty manifest", () => {
    const v = validateManifest({ schemaVersion: 1, targets: [] });
    assert.equal(v.ok, true);
  });

  test("accepts a fully-formed target", () => {
    const v = validateManifest({
      schemaVersion: 1,
      targets: [{
        source: "src/ext-json.ts",
        referenceRepo: "core",
        targetNamespace: "PrimeBrick.Core.ExtJson",
        targetFile: "src/PrimeBrick.Core/Generated/ExtJson.cs",
        targetRepo: "core-cs",
      }],
    });
    assert.equal(v.ok, true);
  });

  test("rejects unknown fields — exactness, never silent tolerance", () => {
    const v = validateManifest({ schemaVersion: 1, targets: [], extra: true });
    assert.equal(v.ok, false);
    if (!v.ok) assert.ok(v.errors.join().includes("unknown root field 'extra'"));
  });

  test("rejects wrong schemaVersion", () => {
    const v = validateManifest({ schemaVersion: 2, targets: [] });
    assert.equal(v.ok, false);
  });

  test("rejects target with missing fields, naming each one", () => {
    const v = validateManifest({ schemaVersion: 1, targets: [{ source: "x.ts" }] });
    assert.equal(v.ok, false);
    if (!v.ok) {
      assert.ok(v.errors.join().includes("targets[0].referenceRepo"));
      assert.ok(v.errors.join().includes("targets[0].targetNamespace"));
    }
  });

  test("rejects non-object root", () => {
    assert.equal(validateManifest(null).ok, false);
    assert.equal(validateManifest([1, 2]).ok, false);
  });
});

describe("parseToIr — minimal ts-morph parse", () => {
  const probe = `
export interface Money {
  readonly amount: string;
  readonly currency?: string;
}
export function add(a: number, b: number): number {
  return a + b;
}
function internal(x: string) {
  return x.length;
}
export class NotModelledYet {
  x = 1;
}
`;

  test("extracts top-level functions with parameters and return types", () => {
    const ir = parseToIr("probe.ts", probe);
    const add = ir.functions.find((f) => f.name === "add");
    assert.ok(add !== undefined);
    assert.equal(add?.exported, true);
    assert.deepEqual(add?.parameters.map((p) => p.name), ["a", "b"]);
    assert.equal(add?.returnTypeText, "number");
    assert.ok(add?.bodyText.includes("return a + b"));
    const internal = ir.functions.find((f) => f.name === "internal");
    assert.equal(internal?.exported, false);
  });

  test("extracts interfaces with readonly/optional property shape", () => {
    const ir = parseToIr("probe.ts", probe);
    const money = ir.interfaces.find((i) => i.name === "Money");
    assert.ok(money !== undefined);
    const amount = money?.properties.find((p) => p.name === "amount");
    assert.equal(amount?.readonly, true);
    assert.equal(amount?.optional, false);
    const currency = money?.properties.find((p) => p.name === "currency");
    assert.equal(currency?.optional, true);
  });

  test("unmodelled constructs land in unsupported — never dropped silently", () => {
    const ir = parseToIr("probe.ts", probe);
    const cls = ir.unsupported.find((u) => u.name === "NotModelledYet");
    assert.ok(cls !== undefined);
    assert.equal(cls?.kind, "ClassDeclaration");
  });
});

describe("loadManifest states", () => {
  test("missing manifest file is the no-targets state, never an exception", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conv-missing-"));
    const load = loadManifest(dir);
    assert.equal(load.state, "no-targets");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("invalid JSON is the invalid state with the parse error surfaced", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conv-badjson-"));
    fs.writeFileSync(path.join(dir, "conversion-manifest.json"), "{ not json");
    const load = loadManifest(dir);
    assert.equal(load.state, "invalid");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("empty-targets valid manifest is no-targets, not loaded", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conv-empty-"));
    fs.writeFileSync(path.join(dir, "conversion-manifest.json"), JSON.stringify({ schemaVersion: 1, targets: [] }));
    const load = loadManifest(dir);
    assert.equal(load.state, "no-targets");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("populated valid manifest loads", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conv-loaded-"));
    fs.writeFileSync(path.join(dir, "conversion-manifest.json"), JSON.stringify({
      schemaVersion: 1,
      targets: [{
        source: "src/ext-json.ts",
        referenceRepo: "core",
        targetNamespace: "PrimeBrick.Core.ExtJson",
        targetFile: "src/PrimeBrick.Core/Generated/ExtJson.cs",
        targetRepo: "core-cs",
      }],
    }));
    const load = loadManifest(dir);
    assert.equal(load.state, "loaded");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("fail-closed contract", () => {
  test("the contract phrase is exactly what §10.3 quotes", () => {
    assert.equal(NO_TARGETS_MESSAGE, "no conversion targets");
  });
});
