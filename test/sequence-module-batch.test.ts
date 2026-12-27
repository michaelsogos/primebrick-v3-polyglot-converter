/**
 * CS-W03 batch 13 — the Sequence module compile-inclusion spec, written BEFORE
 * the implementation rounds (spec-first doctrine). The end-user result of the
 * arc, encoded executable:
 *
 *   Sequence.cs — the generated conversion of core src/sequence.ts, the
 *   sequence-pattern machinery (parseSequencePattern — the batch-12 ledgered
 *   gap — plus the partition/revive/render vocabulary) — COMPILES INSIDE THE
 *   PERIMETER: its transitional csproj exclusion in primebrick-v3-core-cs is
 *   removed, and the real pinned-container chain gate closes green with the
 *   file included. Never in theory — the compiler is the judge.
 *
 * The opening census (measured 2026-12-22, ledgered): 15 compile errors in
 * named families — string-literal-union names leaking into type positions
 * (the batch-6 ratified doctrine says type positions map to string: the leak
 * is an emission-path bug, never a design question), the Date-construction
 * type-table gap, the Partial<Record> dictionary alias, the SequenceTokenSpec
 * port-member idiom, the ReturnType<> utility leak. The rounds close family
 * by family, failure-driven — the compile census counts down to zero.
 *
 * The spec is fail-closed about vacuity exactly like its batch-11 parent: if
 * the exclusion is still present, a green chain proves nothing — the
 * measurement reads the csproj itself.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { loadManifest } from "../src/shared.js";
import { generateAll } from "../src/generate-core.js";
import { dockerPath, specRunArgs } from "./ws-docker.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CORE_CS = path.resolve(root, "..", "primebrick-v3-core-cs");
const CSPROJ = path.join(CORE_CS, "src", "PrimeBrick.Core", "PrimeBrick.Core.csproj");
const SEQUENCE_SOURCE = "src/sequence.ts";

function chainGate(): { output: string; green: boolean } {
  const result = spawnSync(
    "docker",
    [
      ...specRunArgs("chain-core-sequence"),
      "-v", "D:/git/primebrick:/ws",
      "-v", "primebrick-nuget-cache:/nuget-cache",
      "-w", dockerPath(CORE_CS),
      "primebrick-v3-core-cs:dev",
      "bash", "scripts/chain.sh",
    ],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 480_000, shell: false },
  );
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  return { output, green: output.includes("chain GREEN") };
}

describe("Sequence.cs compile-inclusion — the batch-13 sequence-module end-user result", () => {
  test("the sequence module converts — every exported symbol accounted, zero unresolved", { timeout: 120_000 }, () => {
    const load = loadManifest(root);
    assert.equal(load.state, "loaded", "manifest must load — the spec never tests a broken pipeline");
    if (load.state !== "loaded") throw new Error("unreachable");
    const target = load.manifest.targets.find((t) => t.source === SEQUENCE_SOURCE && t.targetRepo === "core-cs");
    assert.ok(target, `sequence.ts is not a manifest target yet — the conversion has not started`);
    const { results, failures } = generateAll(root, load.manifest);
    assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
    const cov = results.find((r) => r.coverage.source === SEQUENCE_SOURCE);
    assert.ok(cov, `coverage for ${SEQUENCE_SOURCE} missing`);
    const unresolved = cov!.coverage.symbols.filter((s) => s.status === "unresolved");
    assert.equal(
      unresolved.length,
      0,
      `unresolved symbols in sequence conversion: ${unresolved.map((s) => `${s.name}: ${s.detail ?? s.status}`).join("; ")}`,
    );
  });

  test("zero union-name type-position leaks in the regenerated emission — the batch-6 doctrine holds", { timeout: 120_000 }, () => {
    const load = loadManifest(root);
    assert.equal(load.state, "loaded");
    if (load.state !== "loaded") throw new Error("unreachable");
    const { results, failures } = generateAll(root, load.manifest);
    assert.equal(failures.length, 0);
    const seq = results.find((r) => r.coverage.source === SEQUENCE_SOURCE);
    assert.ok(seq, "sequence.ts target missing");
    const emission = seq!.emittedText ?? "";
    // the batch-6 ratified doctrine: string-literal union aliases have zero
    // runtime presence — type positions map to string, the alias names never
    // appear where a type is expected. Probe the type positions precisely:
    // field/parameter/return/generic-argument slots. Doc-comment prose may
    // carry the names legitimately — the probe never scans those.
    const codeOnly = emission
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("///"))
      .join("\n");
    const UNION_NAMES = ["SequenceDateToken", "SequenceTimeToken", "SequenceSezToken", "SequencePeriodKind", "SequenceReviveUnit"];
    const leaks: string[] = [];
    for (const name of UNION_NAMES) {
      const typePosition = new RegExp(`(?:^|[\\s<(,])${name}\\b`).exec(codeOnly);
      if (typePosition) leaks.push(`${name} at '${codeOnly.slice(Math.max(0, typePosition.index - 30), typePosition.index + 50).replace(/\n/g, " ")}'`);
    }
    assert.equal(
      leaks.length,
      0,
      `union-name type-position leaks in the Sequence emission (${leaks.length}):\n${leaks.join("\n")}`,
    );
  });

  test("the Sequence exclusion is removed — the file is inside the compile perimeter", () => {
    const csproj = fs.readFileSync(CSPROJ, "utf8");
    assert.ok(
      !csproj.includes('<Compile Remove="Generated\\Sequence.cs" />'),
      "the Sequence.cs exclusion is still in the csproj — a green chain would prove nothing",
    );
  });

  test("the pinned-container chain gate closes green WITH Sequence.cs included", { timeout: 600_000 }, () => {
    const chain = chainGate();
    assert.ok(
      chain.green,
      `chain gate not green — the compiler rejects the inclusion.\nOutput tail: ${chain.output.slice(-1500)}`,
    );
  });
});
