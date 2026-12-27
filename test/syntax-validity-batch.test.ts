/**
 * CS-W03 batch 10 — the syntax-validity spec, written BEFORE the
 * implementation (spec-first doctrine, batch-8 stop-gate amendment). The
 * end-user result of the batch, encoded executable:
 *
 *   the generated web-runtime files — Repository.cs, DalTypes.cs,
 *   EntityDecorators.cs — are SYNTACTICALLY VALID C#: the Roslyn parse
 *   phase closes with zero errors on them. Today they do not even parse:
 *   the batch-9 compile-inclusion census (measured by toggling the csproj
 *   exclusions and reading the compiler, then restoring) harvested ~1100
 *   parse-family errors — template literals emitted verbatim (`${...}` —
 *   CS1056/CS1039), spread `...` in expression positions (CS8635),
 *   unescaped `<`/`>` in jsdoc-carried XML doc comments (CS1570),
 *   destructured lambda parameters `[k, v] =>` (CS1525), unterminated
 *   string literals (CS1039). A file that does not parse cannot compile,
 *   cannot be audited, cannot be diffed meaningfully — parse validity is
 *   the first hard gate of the compile-inclusion era, prerequisite of every
 *   semantic resolution the web modules will then bring.
 *
 * The measurement is the REAL pinned dev container compiling the REAL
 * project with the three transitional exclusions lifted in a transient
 * census copy — the compile gate itself, never a simulation. Semantic
 * errors (CS0246 type-not-found and family — the not-yet-converted web
 * dependencies) are EXPECTED and documented: they are the content of the
 * batches after this one. Parse errors are never acceptable: a parse
 * error means the converter emitted text that is not C# at all.
 *
 * The spec is fail-closed about its own mechanism: if the census project
 * cannot be built or the harvest is empty for environmental reasons, the
 * spec fails loudly — a vacuous green is worse than no measurement.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { dockerPath, specRunArgs } from "./ws-docker.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DAL_CS = path.resolve(root, "..", "primebrick-v3-dal-cs");
const PROJ_DIR = path.join(DAL_CS, "src", "PrimeBrick.Dal.Pg");
const REAL_CSPROJ = path.join(PROJ_DIR, "PrimeBrick.Dal.Pg.csproj");
const CENSUS_CSPROJ = path.join(PROJ_DIR, "PrimeBrick.Dal.Pg.Census.csproj");

const GENERATED_FILES = ["Repository.cs", "DalTypes.cs", "EntityDecorators.cs"];

/** Roslyn parse-phase error codes — the compiler saying "this text is not
 *  C#". Harvested from the batch-9 census, extended here as new families
 *  surface. CS1xxx is the lexical/syntactic series by construction; the
 *  explicit list keeps the measurement honest — a semantic code never
 *  sneaks into the parse census unnoticed. */
const PARSE_CODES = new Set([
  "CS1001", "CS1002", "CS1003", "CS1004", "CS1010", "CS1026", "CS1039",
  "CS1056", "CS1510", "CS1513", "CS1514", "CS1519", "CS1525", "CS1570",
  "CS8401", "CS8635",
]);

interface Harvest {
  parseErrors: { file: string; line: number; code: string; message: string }[];
  semanticCount: number;
  totalErrors: number;
  buildOutput: string;
}

/** Build the real project with the three exclusions lifted in a transient
 *  census copy, harvest the compiler errors. The census csproj never
 *  survives the measurement — try/finally restores the directory even when
 *  the build fails, and the readiness test refuses to run over a leftover.
 *  Memoized within the process: the harvest is deterministic for a given
 *  emission state and the container build is slow — one measurement serves
 *  every assertion of the run. */
let memoized: Harvest | undefined;

function harvestParseErrors(): Harvest {
  if (memoized) return memoized;
  memoized = harvestParseErrorsUncached();
  return memoized;
}

function harvestParseErrorsUncached(): Harvest {
  const real = fs.readFileSync(REAL_CSPROJ, "utf8");
  const census = real
    .split("\n")
    .filter((line) => !/^\s*<Compile Remove="Generated\\(Repository|DalTypes|EntityDecorators)\.cs" \/>/.test(line))
    .join("\n");
  if (census === real) {
    throw new Error("census construction failed — the exclusion lines were not found in the csproj; the measurement would be vacuous");
  }

  let output = "";
  fs.writeFileSync(CENSUS_CSPROJ, census, "utf8");
  try {
    const result = spawnSync(
      "docker",
      [
        ...specRunArgs("census-dal-syntax"),
        "-v", "D:/git/primebrick:/ws",
        "-v", "primebrick-nuget-cache:/nuget-cache",
        "-w", dockerPath(DAL_CS),
        "primebrick-v3-dal-cs:dev",
        "dotnet", "build", "src/PrimeBrick.Dal.Pg/PrimeBrick.Dal.Pg.Census.csproj",
        "--nologo", "-v", "q",
      ],
      { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 480_000, shell: false },
    );
    output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  } finally {
    fs.rmSync(CENSUS_CSPROJ, { force: true });
  }

  const parseErrors: Harvest["parseErrors"] = [];
  let totalErrors = 0;
  for (const rawLine of output.split("\n")) {
    const m = rawLine.match(/Generated[/\\](\w+\.cs)\((\d+),\d+\): error (CS\d+): (.*)/);
    if (!m) continue;
    totalErrors += 1;
    const [, file, line, code, message] = m;
    if (!file || !line || !code || !message) continue;
    if (PARSE_CODES.has(code)) {
      parseErrors.push({ file, line: Number(line), code, message: message.trim() });
    }
  }
  return { parseErrors, semanticCount: totalErrors - parseErrors.length, totalErrors, buildOutput: output };
}

function sampleLines(errors: Harvest["parseErrors"], n: number): string {
  return errors
    .slice(0, n)
    .map((e) => `${e.file}:${e.line} [${e.code}] ${e.message.slice(0, 110)}`)
    .join("\n    ");
}

describe("generated web files are valid C# — the batch-10 end-user result", () => {
  test("the census mechanism is sound — project, container image, no leftover census file", () => {
    assert.ok(fs.existsSync(REAL_CSPROJ), "the real csproj must exist");
    assert.ok(!fs.existsSync(CENSUS_CSPROJ), "a leftover census csproj pollutes the project directory — delete it before measuring (a crashed previous run)");
    for (const f of GENERATED_FILES) {
      assert.ok(
        fs.existsSync(path.join(PROJ_DIR, "Generated", f)),
        `${f} missing — regeneration must land the emission before the census means anything`,
      );
    }
    const docker = spawnSync("docker", ["image", "inspect", "primebrick-v3-dal-cs:dev"], { encoding: "utf8" });
    assert.equal(docker.status, 0, "the pinned dev container image must exist — the measurement never runs outside it");
  });

  test("the harvest is not vacuous — the compiler ran and reported on the generated files", { timeout: 600_000 }, () => {
    const harvest = harvestParseErrors();
    assert.ok(
      harvest.totalErrors > 0 || harvest.buildOutput.includes("Build succeeded"),
      `the compiler produced no signal at all — the measurement is vacuous, never a green.\nOutput tail: ${harvest.buildOutput.slice(-500)}`,
    );
    // When the batch completes the build still fails semantically (the web
    // dependencies are not converted yet) — the harvest proves itself by
    // reporting errors of SOME family on the generated files.
  });

  test("zero parse-phase errors — every generated file closes the Roslyn parse phase", { timeout: 600_000 }, () => {
    const harvest = harvestParseErrors();
    assert.equal(
      harvest.parseErrors.length,
      0,
      `${harvest.parseErrors.length} parse errors — the emission is not C# yet (semantic errors expected: ${harvest.semanticCount}).\n    ${sampleLines(harvest.parseErrors, 12)}`,
    );
  });

  test("parse validity covers all three files — no file hides behind another's cascade", { timeout: 600_000 }, () => {
    const harvest = harvestParseErrors();
    const perFile = new Map<string, number>();
    for (const e of harvest.parseErrors) perFile.set(e.file, (perFile.get(e.file) ?? 0) + 1);
    const report = GENERATED_FILES.map((f) => `${f}: ${perFile.get(f) ?? 0}`).join(", ");
    assert.equal(harvest.parseErrors.length, 0, `parse errors per file — ${report}`);
  });
});
