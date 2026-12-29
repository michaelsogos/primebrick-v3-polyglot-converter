/**
 * round-15 wave-G — the compile-closure end-user contract, written BEFORE the
 * implementation (spec-first doctrine). The end-user result of the wave:
 *
 *   the generated C# DAL perimeter compiles COMPLETE — zero errors in the
 *   compile probe with every transitional csproj exclusion disarmed, and the
 *   exclusions themselves are gone: Repository.cs and ColumnPgIo.cs re-enter
 *   the official compile perimeter, the pinned-container chain closes green
 *   with the full surface inside. Never in theory — the compiler is the judge.
 *
 * The opening census (measured 2026-12-27 post-incr-16, ledgered in the plan):
 * four error positions in two files — CS0117 Vector.from x2 (ColumnPgIo:319 —
 * the reference static union-dispatch factory, types/vector.ts:19, never
 * mapped because vector.ts is shell territory), CS0837 poolBound (Repository
 * — the typeof-function duck-type discrimination, repository.ts:1693), and
 * the CS0649/CS0414 artifact pair (eventBuffer/SEQ_SPEC_COLS — symptoms of
 * unconverted bodies, never isolated errors).
 *
 * The spec is fail-closed about vacuity exactly like its batch-13 parent: if
 * an exclusion is still present, a green chain proves nothing — the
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
const DAL_CS = path.resolve(root, "..", "primebrick-v3-dal-cs");
const CSPROJ = path.join(DAL_CS, "src", "PrimeBrick.Dal.Pg", "PrimeBrick.Dal.Pg.csproj");
const QUERYBUILDER = "src/query/query-builder.ts";
const COLUMNPGIO = "src/meta/column-pg-io.ts";
const REPOSITORY = "src/repository/repository.ts";

function generate(source: string) {
  const load = loadManifest(root);
  assert.equal(load.state, "loaded", "manifest must load — the spec never tests a broken pipeline");
  if (load.state !== "loaded") throw new Error("unreachable");
  const { results, failures } = generateAll(root, load.manifest);
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  return results.find((r) => r.coverage.source === source);
}

function chainGate(): { output: string; green: boolean } {
  const result = spawnSync(
    "docker",
    [
      ...specRunArgs("chain-dal-waveg"),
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

describe("round-15 wave-G — compile closure: the generated DAL perimeter complete", () => {
  test("Vector seam mapping — the union factory converts to the PascalCase seam call, never verbatim lowercase", { timeout: 240_000 }, () => {
    const cov = generate(COLUMNPGIO);
    const text = cov!.emittedText ?? "";
    assert.ok(!text.includes("Vector.from("), `the verbatim lowercase seam call survives: Vector is shell territory, the casing doctrine maps it`);
    assert.ok(text.includes("Vector.From("), "the union-dispatch factory materializes as the seam-cased static call");
  });

  test("typeof-function seam discrimination — poolBound emits the interface type test, never a method-group operand", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    assert.ok(!/db\.release\s+is\s/.test(text), "the method-group is/as operand emission is dead — CS0837 class");
    assert.ok(text.includes("is PoolClient"), "the duck-type discrimination mirrors as the interface type test");
  });

  test("no-substitution template literals carry their string — SEQ_SPEC_COLS never a default! placeholder", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    const seqLine = text.split("\n").find((l) => l.includes("SEQ_SPEC_COLS") && l.includes("readonly"));
    assert.ok(seqLine, "the SEQ_SPEC_COLS field exists");
    assert.ok(!seqLine!.includes("default!"), `the const-init placeholder survives: ${seqLine!.trim()}`);
    assert.ok(seqLine!.includes("uuid"), "the reference column-list literal reaches the mirror");
  });

  test("withSeqTx converts — the eventBuffer assignment reaches the mirror, the stub seam is dead there", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    assert.ok(/WithSeqTx|withSeqTx/.test(text), "the withSeqTx method exists in the mirror");
    const methodAt = text.indexOf("WithSeqTx");
    // method-body scoping (round-15 wave-G inc-7 — the precision repair the
    // ledgerregistered: the fixed 3000-char window bleeds into neighbour
    // members the moment the body materializes — poolBound/querySequence
    // follow within the window and their conversion state is NOT this
    // oracle's measure. Same doctrine as the write-bodies repair: scan to
    // the next member boundary, never a fixed window).
    const rest = text.slice(methodAt);
    const nextMember = rest.slice(1).search(/\n    (?:private|public|protected|internal) /);
    const region = nextMember >= 0 ? rest.slice(0, nextMember + 1) : rest;
    assert.ok(!region.includes("NotImplementedException"), "withSeqTx is no longer a conversion-pending stub");
    assert.ok(region.includes("eventBuffer ="), "the eventBuffer assignment converts — CS0649 root closed");
  });

  test("the csproj exclusions are zero — the whole generated surface inside the compile perimeter", () => {
    const csproj = fs.readFileSync(CSPROJ, "utf8");
    const exclusions = csproj.match(/Compile Remove="Generated[^"]*"/g) ?? [];
    assert.equal(exclusions.length, 0, `transitional exclusions still present: ${exclusions.join(", ")}`);
  });

  test("the pinned-container chain gate closes green WITH the complete perimeter", { timeout: 600_000 }, () => {
    const chain = chainGate();
    assert.ok(
      chain.green,
      `chain gate not green — the compiler rejects the inclusion.\nOutput tail: ${chain.output.slice(-2000)}`,
    );
  });

  test("the compile probe reports zero errors on the full disarmed perimeter", { timeout: 600_000 }, () => {
    const probe = spawnSync(
      "bash",
      [path.join(root, "scripts", "compile-probe.sh"), "primebrick-v3-dal-cs"],
      { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 480_000 },
    );
    const output = `${probe.stdout ?? ""}\n${probe.stderr ?? ""}`;
    const rawMatch = output.match(/RAW: (\d+)/);
    assert.ok(rawMatch, `probe did not report — infrastructure failure is never a green: ${output.slice(-400)}`);
    assert.equal(Number(rawMatch![1]), 0, `compile probe census not zero: ${output.match(/error CS[^\n]*/g)?.slice(0, 8).join(" | ")}`);
  });
});
