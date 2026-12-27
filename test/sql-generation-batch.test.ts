/**
 * CS-W03 batch 13 — the sql-generation spec, written BEFORE the
 * implementation (spec-first doctrine). The end-user result of the batch,
 * encoded executable:
 *
 *   The cs sql-generation testee — the mirror of the python/sql-testee.py
 *   measurement instrument — runs the eight canonical operations (add,
 *   update, delete, findByUUID, findAll, addMany, updateMany, deleteMany)
 *   through the REAL converted Repository chain against a native recording
 *   client, and the captured transcripts are byte-conformant with the
 *   reference golden (golden/sql/vectors.json) on every case. Measured
 *   four ways, never in theory:
 *
 *   1. Repository.cs compiles INSIDE the perimeter — its transitional
 *      csproj exclusion removed, the pinned-container chain green. The
 *      SQL generation machinery cannot run if it does not compile. This
 *      is the capstone compile-gate closure: the last excluded generated
 *      file of the web runtime enters the perimeter.
 *   2. The harness oracle measurement is not vacuous — the cs testee is
 *      the real adapter (never the spec-first scaffold), the runner
 *      measures all 8 cases, every case receives a verdict.
 *   3. The GREEN bar: 8/8 byte-conformant — the same bar the fabric-spec
 *      canonical spec (cs-sql.spec.ts) carries, measured here through the
 *      same harness execution so the converter suite itself condemns any
 *      regression of the conversion machinery.
 *   4. The transcript is generated, never scaffolded: no case detail may
 *      carry the spec-first scaffold's NotImplementedException seam —
 *      the measurement instrument reports real generation output or real
 *      conversion-frontier failures, never the placeholder.
 *
 * Fail-closed about vacuity: the csproj is read for the exclusion, the
 * harness report is re-executed fresh in-session, and the scaffold-detection
 * reads the measured evidence — never assumptions.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { dockerPath, specRunArgs } from "./ws-docker.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WS = path.resolve(root, "..");
const DAL_CS = path.join(WS, "primebrick-v3-dal-cs");
const FABRIC = path.join(WS, "primebrick-v3-fabric-spec");
const CSPROJ = path.join(DAL_CS, "src", "PrimeBrick.Dal.Pg", "PrimeBrick.Dal.Pg.csproj");
const TESTEE_CS = path.join(FABRIC, "harness", "testees", "cs", "sql-generation.cs");
const REPORT = path.join(FABRIC, "harness", "out", "report-sql-cs.json");

interface HarnessReport {
  surface?: string;
  totals?: { pass?: number; fail?: number };
  cases?: readonly { id: string; verdict?: string; detail?: string }[];
}

function runChain(): { output: string; green: boolean } {
  const result = spawnSync(
    "docker",
    [
      ...specRunArgs("chain-dal-sqlgen"),
      "-v", "D:/git/primebrick:/ws",
      "-v", "primebrick-nuget-cache:/nuget-cache",
      "-w", dockerPath(DAL_CS),
      "primebrick-v3-dal-cs:dev",
      "bash", "scripts/chain.sh",
    ],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 480_000, shell: false },
  );
  const output = `${result.stdout ?? ""}
${result.stderr ?? ""}`;
  return { output, green: output.includes("chain GREEN") };
}

let harnessCache: HarnessReport | null = null;
function runHarness(): HarnessReport {
  if (harnessCache) return harnessCache;
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  const result = spawnSync(
    "bun",
    ["harness/run.ts", "golden/sql/vectors.json", "harness/testees/cs/sql-generation.cs", "harness/out/report-sql-cs.json"],
    { cwd: FABRIC, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 600_000, shell: false },
  );
  const output = `${result.stdout ?? ""}
${result.stderr ?? ""}`;
  if (!fs.existsSync(REPORT)) {
    return { totals: { pass: 0, fail: 8 }, cases: [{ id: "<harness>", verdict: "fail", detail: `no report written — runner output tail: ${output.slice(-600)}` }] };
  }
  harnessCache = JSON.parse(fs.readFileSync(REPORT, "utf8")) as HarnessReport;
  return harnessCache;
}

describe("sql generation in C# — the batch-13 end-user result", () => {
  test("the Repository exclusion is removed — the SQL generation machinery is inside the compile perimeter", () => {
    const csproj = fs.readFileSync(CSPROJ, "utf8");
    assert.ok(
      !csproj.includes('<Compile Remove="Generated\\Repository.cs" />'),
      "the Repository.cs exclusion is still in the csproj — the SQL generation machinery cannot run",
    );
  });

  test("the pinned-container chain gate closes green WITH Repository.cs included", { timeout: 600_000 }, () => {
    const chain = runChain();
    assert.ok(
      chain.green,
      `chain gate not green — the compiler rejects the inclusion.
Output tail: ${chain.output.slice(-1500)}`,
    );
  });

  test("the oracle measurement is not vacuous — the real cs adapter exists and the runner measured all 8 cases", { timeout: 660_000 }, () => {
    assert.ok(fs.existsSync(TESTEE_CS), "harness/testees/cs/sql-generation.cs does not exist — no cs testee at all");
    const report = runHarness();
    const measured = (report.totals?.pass ?? 0) + (report.totals?.fail ?? 0);
    assert.ok(
      measured >= 8,
      `vacuous measurement — total=${measured}; the oracle carries 8 cases, a partial run proves nothing`,
    );
    for (const c of report.cases ?? []) {
      assert.ok(
        ["pass", "fail"].includes(c.verdict ?? ""),
        `${c.id} has no verdict — mechanism failure, the measurement instrument itself is broken`,
      );
    }
  });

  test("GREEN bar: 8/8 pass — the sql-generation transcripts are byte-conformant with the reference", { timeout: 660_000 }, () => {
    const report = runHarness();
    const failed = report.totals?.fail ?? 8;
    assert.equal(
      failed,
      0,
      `${failed} oracle case(s) failing:\n` +
        (report.cases ?? []).filter((c) => c.verdict === "fail").slice(0, 8).map((f) => `  ${f.id} — ${(f.detail ?? "").slice(0, 200)}`).join("\n"),
    );
  });

  test("the transcript is generated, never scaffolded — zero NotImplementedException seam residue in the measured evidence", { timeout: 660_000 }, () => {
    const report = runHarness();
    for (const c of report.cases ?? []) {
      assert.ok(
        !(c.detail ?? "").includes("not implemented"),
        `${c.id} carries the spec-first scaffold seam — the measurement must report real generation output or real conversion-frontier failures, never the placeholder`,
      );
    }
  });
});
