/**
 * CS-W03 batch 11 — the DalTypes compile-inclusion spec, written BEFORE the
 * implementation (spec-first doctrine, batch-8 stop-gate amendment). The
 * end-user result of the batch, encoded executable:
 *
 *   DalTypes.cs — the generated conversion of types/types.ts, the shared
 *   vocabulary the whole web runtime speaks (WriteOptions, CountOptions,
 *   the audit port shapes) — COMPILES INSIDE THE PERIMETER: its transitional
 *   csproj exclusion is removed, and the real pinned-container chain gate
 *   closes green with the file included. Like QueryDsl.cs in batch 7, never
 *   in theory — the compiler is the judge.
 *
 * The semantic census that scoped the batch (measured 2026-12-20 by lifting
 * the exclusions and reading the compiler, then restoring): DalTypes.cs
 * carries exactly two missing-type families — Record<string, …> verbatim
 * leaks (converter emission bug, never a missing module) and EntityEventPort
 * (the port interface of entity/events.ts — a bounded 192-line module whose
 * conversion is part of this batch's work). Everything else the file needs
 * already exists inside the perimeter or in the support types.
 *
 * The chain: events conversion (spec-first coverage like batch 9) → Record
 * emission fix → exclusion removal → the chain gate judges. The spec is
 * fail-closed about vacuity: if the exclusion is still present, the green
 * means nothing — the measurement reads the csproj itself.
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
const DAL_CS = path.resolve(root, "..", "primebrick-v3-dal-cs");
const CSPROJ = path.join(DAL_CS, "src", "PrimeBrick.Dal.Pg", "PrimeBrick.Dal.Pg.csproj");
const EVENTS_SOURCE = "src/entity/events.ts";

function chainGate(): { output: string; green: boolean } {
  const result = spawnSync(
    "docker",
    [
      ...specRunArgs("chain-dal-daltypes"),
      "-v", "D:/git/primebrick:/ws",
      "-v", "primebrick-nuget-cache:/nuget-cache",
      "-w", dockerPath(DAL_CS),
      "primebrick-v3-dal-cs:dev",
      "bash", "scripts/chain.sh",
    ],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 480_000, shell: false },
  );
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  return { output, green: output.includes("chain GREEN") };
}

describe("DalTypes.cs compile-inclusion — the batch-11 end-user result", () => {
  test("the events module converts — every exported symbol accounted, zero unresolved", { timeout: 120_000 }, () => {
    const load = loadManifest(root);
    assert.equal(load.state, "loaded", "manifest must load — the spec never tests a broken pipeline");
    if (load.state !== "loaded") throw new Error("unreachable");
    const target = load.manifest.targets.find((t) => t.source === EVENTS_SOURCE);
    assert.ok(target, `entity/events.ts is not a manifest target yet — the conversion has not started`);
    const { results, failures } = generateAll(root, load.manifest);
    assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
    const cov = results.find((r) => r.coverage.source === EVENTS_SOURCE);
    assert.ok(cov, `coverage for ${EVENTS_SOURCE} missing`);
    const unresolved = cov!.coverage.symbols.filter((s) => s.status === "unresolved");
    assert.equal(
      unresolved.length,
      0,
      `unresolved symbols in events conversion: ${unresolved.map((s) => `${s.name}: ${s.status}`).join("; ")}`,
    );
  });

  test("zero Record verbatim leaks in the regenerated emission — the emission bug is dead", { timeout: 120_000 }, () => {
    const load = loadManifest(root);
    assert.equal(load.state, "loaded");
    if (load.state !== "loaded") throw new Error("unreachable");
    const { results, failures } = generateAll(root, load.manifest);
    assert.equal(failures.length, 0);
    const dalTypes = results.find((r) => r.coverage.source === "src/types/types.ts");
    assert.ok(dalTypes, "types/types.ts target missing");
    const emission = dalTypes!.emittedText ?? "";
    const leaks = emission.match(/\bRecord\s*</g) ?? [];
    assert.equal(
      leaks.length,
      0,
      `Record< verbatim leaks in DalTypes emission (${leaks.length}) — the Dictionary mirror must fold everywhere`,
    );
  });

  test("the DalTypes exclusion is removed — the file is inside the compile perimeter", () => {
    const csproj = fs.readFileSync(CSPROJ, "utf8");
    assert.ok(
      !csproj.includes('<Compile Remove="Generated\\DalTypes.cs" />'),
      "the DalTypes.cs exclusion is still in the csproj — a green chain would prove nothing",
    );
  });

  test("the pinned-container chain gate closes green WITH DalTypes.cs included", { timeout: 600_000 }, () => {
    const chain = chainGate();
    assert.ok(
      chain.green,
      `chain gate not green — the compiler rejects the inclusion.\nOutput tail: ${chain.output.slice(-1500)}`,
    );
  });
});
