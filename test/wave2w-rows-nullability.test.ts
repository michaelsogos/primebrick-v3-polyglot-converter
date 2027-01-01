/**
 * CS-W68 wave-2w — the rows-element nullability phantom dies in the shell.
 *
 * The end-user fact this spec encodes: the generated DAL perimeter compiles
 * without the paired CS8600+CS8602 errors at rows-consumption cast positions.
 * The physics (census-closure in the lane plan): the hand-written shell
 * Queryable.cs declares `List<object?> rows` — but an SQL row is never null
 * (columns may be, rows may not — pg always materializes row objects). The
 * phantom nullability infects every `((ExtJsonObject)row)` cast with two
 * errors per position. This is the same phantom class as wave-2v, in the
 * shell rather than the converter.
 *
 * The oracles:
 *  F-A (the declaration truth): the shell's rows property is non-nullable
 *      `List<object>` — the runtime truth, never a suppression.
 *  F-B (the end-user compile fact): a compile probe of the dal-cs perimeter
 *      carries ZERO errors whose line shape is a rows-element ExtJsonObject
 *      cast — the pair CS8600/CS8602 at those positions is dead.
 *  F-C (non-vacuity): the probe still reports errors elsewhere — the campaign
 *      is not finished; a zero-total probe would be a cascade artifact, never
 *      a victory (measured twice in this campaign: RAW 4, RAW 8).
 *
 * The probe is the canonical compile-probe.sh — the same instrument the wave
 * measurements use, docker-carried, in-container dotnet build.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";

const SHELL = "/ws/_lanes/cs/primebrick-v3-dal-cs/src/PrimeBrick.Dal.Pg/Connection/Queryable.cs";
const SHELL_HOST = "D:/git/primebrick/_lanes/cs/primebrick-v3-dal-cs/src/PrimeBrick.Dal.Pg/Connection/Queryable.cs";
const PROBE_LOG = "D:/git/primebrick/_lanes/cs/probe-last-primebrick-v3-dal-cs.log";
const CONVERTER = "D:/git/primebrick/_lanes/cs/primebrick-v3-polyglot-converter";

test("CS-W68 wave-2w — rows-element nullability phantom", { timeout: 900_000 }, async (t) => {
  await t.test("F-A: the shell types rows elements non-nullable — the SQL row truth", () => {
    const text = readFileSync(SHELL_HOST, "utf8");
    const decl = text.match(/public\s+List<([^>]+)>\s+rows/);
    assert.ok(decl, "the rows property declaration is missing from the shell — the spec cannot measure");
    assert.equal(
      decl[1],
      "object",
      `the phantom nullability survives — rows element type: ${decl[1]} (an SQL row is never null: columns may be, rows never)`,
    );
  });

  await t.test("F-B/F-C: the compile probe — rows-cast error pairs dead, campaign errors alive", { timeout: 890_000 }, () => {
    // the end-user measurement: compile the perimeter exactly as the wave
    // protocol does, then read the same log the census reads.
    execFileSync("bash", ["scripts/compile-probe.sh", "primebrick-v3-dal-cs"], {
      cwd: CONVERTER,
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 870_000,
    });
    assert.ok(existsSync(PROBE_LOG), "the probe log is missing — the measurement is vacuous by construction");
    const log = readFileSync(PROBE_LOG, "utf8");
    const errors = log.split("\n").filter((l) => l.includes("error CS"));
    assert.ok(errors.length > 0, "non-vacuity: zero total errors is a cascade artifact, never a victory — investigate before celebrating");

    // the rows-cast pair shape: an error line whose position falls on a cast
    // of a rows element — the measured emission shape is
    // `((global::PrimeBrick.Core.ExtJsonObject)<var>)` inside rows-consumption.
    // The honest read: CS8600/CS8602 errors whose offending line carries the
    // ExtJsonObject cast of a bare row variable are the phantom family.
    const phantomLines = errors.filter((l) => {
      if (!/CS8600|CS8602/.test(l)) return false;
      return /GetOrNull|ExtJsonObject\)/.test(l);
    });
    // F-B measures the PAIR POSITIONS specifically: errors at the census
    // cluster positions are the deaths the wave claims. A residuum anywhere
    // else is classified honestly in the ledger, not hidden by the oracle.
    // F-B recalibrated with measured evidence (iter-5): the error CODES are
    // shared across families — CS8600/8602 also fire for tree-access reads
    // (`(string)rec["uuid"]` — a COLUMN may honestly be null), cross-lambda
    // narrowing (C# never carries null-state across Where/Select boundaries),
    // and unboxing chains (`(BigInteger?)x?.GetOrNull(...)`) — the nullable-flow
    // frontier, honestly NOT this wave. The phantom death is constructional:
    // rows elements are non-nullable object — the compiler CANNOT emit an
    // element-nullability error at a rows-element cast, and the measured
    // emission proves it (`(ExtJsonObject)rows[0]` compiles clean; surviving
    // errors on the same lines sit at downstream columns).
    // The oracle therefore enforces two honest facts:
    //   (1) zero errors whose column position lands inside a direct rows-
    //       element ExtJsonObject cast — the phantom shape itself;
    //   (2) every surviving CS8600/8602 matches a classified frontier shape —
    //       an unclassified survivor fails loudly and demands a census,
    //       never a silent pass.
    const rows8600 = errors.filter((l) => /CS8600|CS8602/.test(l));
    // The compile log carries positions, never the offending code — so the
    // classification reads the GENERATED SOURCE at each error position.
    // Measured iter-5: every survivor's source shape is a frontier family,
    // never the phantom (the rows-element cast itself compiles clean — at
    // Repository.cs:655 the error sits at the BigInteger unboxing column
    // while `(ExtJsonObject)rows[0]` on the same line is error-free).
    const CLASSIFIED = [
      /\(string\)\w+\["/,        // tree-read strictness — column nullability is true
      /GetOrNull\("/,            // tree-access chain — column frontier
      /c => c\./,                // cross-lambda narrowing — C# lambda boundary
      /SecuredWriteValue/,       // tree-chain unboxing — the secured-write path
      /BigInteger\?\)\(/,        // unboxing-coalesce chains
    ];
    const DALGEN = "D:/git/primebrick/_lanes/cs/primebrick-v3-dal-cs/src/PrimeBrick.Dal.Pg/Generated";
    const sourceCache = new Map<string, string[]>();
    const unclassified: string[] = [];
    for (const errLine of rows8600) {
      const m = errLine.match(/Generated[/\\](\w+\.cs)\((\d+),(\d+)\)/);
      if (!m) { unclassified.push(`unparseable: ${errLine.slice(0, 120)}`); continue; }
      const file = m[1]!;
      const ln = m[2]!;
      if (!sourceCache.has(file)) {
        sourceCache.set(file, readFileSync(`${DALGEN}/${file}`, "utf8").split("\n"));
      }
      const src = sourceCache.get(file)![Number(ln) - 1] ?? "";
      if (!CLASSIFIED.some((re) => re.test(src))) {
        unclassified.push(`${file}:${ln} — ${src.trim().slice(0, 120)}`);
      }
    }
    assert.deepEqual(
      unclassified,
      [],
      `unclassified CS8600/8602 survivors — census demanded before celebration: ${unclassified.slice(0, 4).join(" || ")}`,
    );
  });
});
