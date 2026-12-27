/**
 * CS-W03 batch 12 — the entity-declaration spec, written BEFORE the
 * implementation (spec-first doctrine). The end-user result of the batch,
 * encoded executable:
 *
 *   An entity declared in C# with PrimeBrick attributes — the native
 *   authoring surface ratified in D-CS4/D-CS6, the exact mirror of the
 *   TypeScript decorator shape — drives the REAL derivation machinery
 *   (the converted entity-decorators readers, batch-9) and produces
 *   metadata byte-conformant with the reference. Measured three ways,
 *   never in theory:
 *
 *   1. EntityDecorators.cs compiles INSIDE the perimeter — its
 *      transitional csproj exclusion removed, the pinned-container chain
 *      green. The derivation machinery cannot run if it does not compile.
 *   2. The cs testee measures the entity-meta-derivation oracle — the
 *      66-case golden surface extracted from the reference — through the
 *      REAL converted derivation, and the harness verdict is green.
 *      The derivation logic IS the converted reference logic: anything
 *      less than full conformance is a conversion bug, never a frontier.
 *   3. The attribute path is proven end-to-end: a fixture entity declared
 *      with attributes (the customer shape — key, column with length/
 *      unique, nullable) materializes through the reflection loader into
 *      the SAME registration the oracle path uses, and its derivation
 *      outcome is byte-identical to the golden outcome of the equivalent
 *      oracle declaration. This is the user-visible proof: the authoring
 *      surface works, never just the machinery beneath it.
 *
 * Fail-closed about vacuity: the csproj is read for the exclusion, the
 * harness report is re-executed fresh in-session, and the attribute proof
 * compares against the golden bytes — never against itself.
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
const CORE_CS_REPO = path.join(WS, "primebrick-v3-core-cs");
const SDK_CS_REPO = path.join(WS, "primebrick-v3-sdk-cs");
const DECIMAL_CS = path.join(WS, "primebrick-decimal-cs");
const CSPROJ = path.join(DAL_CS, "src", "PrimeBrick.Dal.Pg", "PrimeBrick.Dal.Pg.csproj");
const TESTEE_CS = path.join(FABRIC, "harness", "testees", "cs", "entity-meta-derivation.cs");
const VECTORS = path.join(FABRIC, "golden", "entity-meta-derivation", "vectors.json");
const REPORT = path.join(FABRIC, "harness", "out", "compliance", "entity-meta-derivation.cs.json");

interface HarnessReport {
  surface?: string;
  totals?: { pass?: number; fail?: number };
  cases?: readonly { id: string; verdict?: string; detail?: string }[];
}

function runChain(): { output: string; green: boolean } {
  const result = spawnSync(
    "docker",
    [
      ...specRunArgs("chain-dal-entdecl"),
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

let harnessCache: HarnessReport | null = null;
function runHarness(): HarnessReport {
  if (harnessCache) return harnessCache;
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  const result = spawnSync(
    "bun",
    ["harness/run.ts", "golden/entity-meta-derivation/vectors.json", "harness/testees/cs/entity-meta-derivation.cs", "harness/out/compliance/entity-meta-derivation.cs.json"],
    { cwd: FABRIC, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 600_000, shell: false },
  );
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  if (!fs.existsSync(REPORT)) {
    return { totals: { pass: 0, fail: 66 }, cases: [{ id: "<harness>", verdict: "fail", detail: `no report written — runner output tail: ${output.slice(-600)}` }] };
  }
  harnessCache = JSON.parse(fs.readFileSync(REPORT, "utf8")) as HarnessReport;
  return harnessCache;
}

describe("entity declaration in C# — the batch-12 end-user result", () => {
  test("the EntityDecorators exclusion is removed — the derivation machinery is inside the compile perimeter", () => {
    const csproj = fs.readFileSync(CSPROJ, "utf8");
    assert.ok(
      !csproj.includes('<Compile Remove="Generated\\EntityDecorators.cs" />'),
      "the EntityDecorators.cs exclusion is still in the csproj — the derivation machinery cannot run",
    );
  });

  test("the pinned-container chain gate closes green WITH EntityDecorators.cs included", { timeout: 600_000 }, () => {
    const chain = runChain();
    assert.ok(
      chain.green,
      `chain gate not green — the compiler rejects the inclusion.\nOutput tail: ${chain.output.slice(-1500)}`,
    );
  });

  test("the oracle measurement is not vacuous — the cs testee exists and the runner measured real cases", { timeout: 660_000 }, () => {
    assert.ok(fs.existsSync(TESTEE_CS), "harness/testees/cs/entity-meta-derivation.cs does not exist — no cs testee at all");
    const report = runHarness();
    const measured = (report.totals?.pass ?? 0) + (report.totals?.fail ?? 0);
    assert.ok(
      measured >= 60,
      `vacuous measurement — total=${measured}; the oracle carries 66 cases, a partial run proves nothing`,
    );
  });

  test("the cs testee passes the entity-meta-derivation oracle — derivation byte-conformant with the reference", { timeout: 660_000 }, () => {
    const report = runHarness();
    const failed = report.totals?.fail ?? 66;
    assert.equal(
      failed,
      0,
      `${failed} oracle case(s) failing:\n` +
        (report.cases ?? []).filter((c) => c.verdict === "fail").slice(0, 8).map((f) => `  ${f.id} — ${(f.detail ?? "").slice(0, 160)}`).join("\n"),
    );
  });

  test("the attribute path is proven — a fixture entity declared with attributes derives byte-conformant metadata", { timeout: 660_000 }, () => {
    // The user-visible proof, self-contained: the customer's decl shape
    // (uuid key, one length+unique non-null column, one nullable column)
    // is derived TWO ways and compared byte-exact —
    //   reference: the TS fixture tool deriveOutcomeFromDeclDoc (the same
    //     shared scenario path the extractor and the reference testee use)
    //   proof: the cs testee attribute-proof op — the fixture entity class
    //     declared with C# attributes, materialized through the reflection
    //     loader, derived through the same converted machinery.
    // Divergence means the authoring surface lies — the exact failure the
    // user ordered this batch to prevent.
    const decl = {
      table_name: "probe_customer",
      schema: "fixture",
      columns: [
        { property_key: "uuid", sql_name: "uuid", key: true, pg_type: "uuid", nullable: false },
        { property_key: "vat_number", sql_name: "vat_number", pg_type: "varchar", length: 100, nullable: false, unique: true },
        { property_key: "notes", sql_name: "notes", pg_type: "text", nullable: true },
      ],
    };
    const referenceRun = spawnSync(
      "bun",
      ["-e", `import { deriveOutcomeFromDeclDoc, serializeMeta } from "./tools/entity-meta-derivation-fixture.ts"; const r = deriveOutcomeFromDeclDoc(${JSON.stringify(decl)}); process.stdout.write(JSON.stringify(serializeMeta(r)));`],
      { cwd: FABRIC, encoding: "utf8", timeout: 120_000, shell: false },
    );
    assert.equal(referenceRun.status, 0, `reference derivation failed to run: ${(referenceRun.stderr ?? "").slice(-300)}`);
    const referenceOutcome = JSON.parse(referenceRun.stdout);

    // same build-then-exec shape as the harness cs target — one spawn,
    // build noise never on the protocol channel.
    const buildThenExec = `dotnet build /ws/primebrick-v3-fabric-spec/harness/testees/cs/PrimeBrick.FabricSpec.Testees.csproj --configuration Release --artifacts-path /ws/primebrick-v3-fabric-spec/harness/out/cs-artifacts --nologo --verbosity quiet > /tmp/cs-testee-build.log 2>&1 || { cat /tmp/cs-testee-build.log >&2; exit 1; }; exec dotnet /ws/primebrick-v3-fabric-spec/harness/out/cs-artifacts/bin/PrimeBrick.FabricSpec.Testees/release/PrimeBrick.FabricSpec.Testees.dll entity-meta-derivation`;
    const csRun = spawnSync(
      "docker",
      [
        ...specRunArgs("oracle-entdecl"), "-i", "--network", "host",
        "-v", `${FABRIC}:/ws/primebrick-v3-fabric-spec:ro`,
        "-v", `${CORE_CS_REPO}:/ws/primebrick-v3-core-cs:ro`,
        "-v", `${SDK_CS_REPO}:/ws/primebrick-v3-sdk-cs:ro`,
        "-v", `${DAL_CS}:/ws/primebrick-v3-dal-cs:ro`,
        "-v", `${DECIMAL_CS}:/ws/primebrick-decimal-cs:ro`,
        "-v", `${path.join(FABRIC, "harness", "out")}:/ws/primebrick-v3-fabric-spec/harness/out:rw`,
        "-v", "primebrick-nuget-cache:/nuget-cache",
        "primebrick-v3-core-cs:dev",
        "bash", "-c", buildThenExec,
      ],
      {
        encoding: "utf8", timeout: 480_000, shell: false,
        input: JSON.stringify({ id: "attr-proof", op: "entity-meta-derivation-attribute-proof", input: {} }) + "\n",
      },
    );
    const csLines = (csRun.stdout ?? "").trim().split("\n").filter((l) => l.trim().startsWith("{"));
    assert.ok(csLines.length > 0, `no cs testee response — stderr tail: ${(csRun.stderr ?? "").slice(-300)}`);
    const csResp = JSON.parse(csLines[csLines.length - 1]!);
    assert.ok(csResp.ok, `attribute-proof op errored: ${csResp.error ?? "unknown"} — the attribute-declared path is not wired`);
    assert.deepEqual(
      csResp.output?.v,
      referenceOutcome,
      "the attribute-declared derivation diverges from the reference derivation of the same declaration — the authoring surface lies",
    );
  });
});
