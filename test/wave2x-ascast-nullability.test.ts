/**
 * CS-W68 wave-2x — the authorial as-cast nullability assertion transfer.
 *
 * The end-user fact this spec encodes: the generated DAL perimeter compiles
 * without CS8605 unboxing errors at authorial-assertion positions. The
 * physics (census-closure in the lane plan): the reference writes `x as T`
 * as an authorial assertion — the author declares the value IS a T,
 * nullability included (`as bigint` claims non-null; `as bigint | undefined`
 * claims the nullable union exactly). TypeScript trusts the assertion by
 * language construction. The mirror instead emits casts that inherit the
 * SOURCE nullability — the assertion is lost — and every downstream consume
 * of the value errors. The doctrine already exists in the converter for the
 * Record direction (convert-expr.ts:4614 — "trust-the-cast mirror: the
 * forgiveness belongs on the OPERAND — empirically probed"); wave-2x extends
 * it to the general objectish→concrete path, which omits it today.
 *
 * The oracles:
 *  F-A (the end-user compile fact): a compile probe of the dal-cs perimeter
 *      carries ZERO unclassified CS8605 survivors — every surviving CS8605
 *      must read back at its position as a NON-assertion shape (the
 *      comparator flow family, wave-2y territory), never an authorial
 *      assertion unboxing. Position-driven per the wave-2w lesson: error
 *      log lines carry positions, never the offending code — the classifier
 *      reads the generated source at the error position.
 *  F-B (the assertion-opportunistic fact, measured not gated): the CS8604
 *      count is reported for the ledger — the slot/indexer-key sub-family
 *      is assertion-derived, but CS8604 is a shared code and the wave does
 *      not claim it wholesale.
 *  F-C (non-vacuity): the probe still reports errors elsewhere — the campaign
 *      is not finished; a zero-total probe would be a cascade artifact, never
 *      a victory (measured twice in this campaign: RAW 4, RAW 8).
 *
 * Host-orchestrating spec per the governed pattern (spec-cs-w64 precedent):
 * it runs FROM the host and orchestrates docker — the measured workload
 * (dotnet build) executes inside containers, never on the host.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";

const PROBE_LOG = "D:/git/primebrick/_lanes/cs/probe-last-primebrick-v3-dal-cs.log";
const GENERATED_ROOT = "D:/git/primebrick/_lanes/cs/primebrick-v3-dal-cs/src/PrimeBrick.Dal.Pg";
const CONVERTER = "D:/git/primebrick/_lanes/cs/primebrick-v3-polyglot-converter";

/** Read the generated source line at a probe-log error position. The log
 *  shape: `/ws/_lanes/cs/primebrick-v3-dal-cs/src/PrimeBrick.Dal.Pg/<rel>.cs(<line>,<col>): error CS…` */
function sourceAtErrorLine(errorLine: string): { file: string; line: number; col: number; text: string } | null {
  const m = /primebrick-v3-dal-cs\/src\/PrimeBrick\.Dal\.Pg\/(.+?)\.cs\((\d+),(\d+)\): error/.exec(errorLine);
  if (!m) return null;
  const [, rel, ln, col] = m;
  const path = `${GENERATED_ROOT}/${rel}.cs`;
  if (!existsSync(path)) return null;
  const lines = readFileSync(path, "utf8").split("\n");
  const text = lines[Number(ln) - 1] ?? "";
  return { file: `${rel}.cs`, line: Number(ln), col: Number(col), text };
}

/** Shape classification at the error position. An ASSERTION shape is a value-type
 *  unboxing cast applied to a tree-read/element-read — the authorial `as T`
 *  mirror family this wave kills. The comparator flow family (RamIndex row
 *  sort) is the aliased-narrowing physics — explicitly wave-2y territory. */
function classifyCs8605(shape: { file: string; line: number; col: number; text: string }): string {
  // the comparator flow family: `(double)av - (double)bv` inside the RamIndex
  // row sort — aliased-condition narrowing, wave-2y territory by census.
  // Shape-driven, never position-driven: positions shift as emission evolves.
  if (/\(double\)av\s*-\s*\(double\)bv/.test(shape.text)) {
    return "comparator-flow-wave2y";
  }
  // assertion unboxing: a value-type cast in the window around the error
  // column whose operand is an element-read `x[...]` or a tree-read
  // GetOrNull — the authorial `as T` mirror family this wave kills. Covers
  // `(BigInteger)x[k]` direct, the `(double)` inner cast of the numeric
  // coercion chains, and the coalesce-interaction specimens — all the same
  // root: the assertion's nullability transfer is phantom today.
  const window = shape.text.slice(Math.max(0, shape.col - 90), shape.col + 90);
  if (/\((?:global::System\.Numerics\.)?BigInteger\)|\(double\)|\(int\)|\(long\)/.test(window)) {
    return "assertion-unboxing";
  }
  return "unclassified";
}

test("CS-W68 wave-2x — authorial as-cast nullability transfer", { timeout: 900_000 }, async (t) => {
  await t.test("F-A/B/C: compile probe — assertion-unboxing CS8605 dead, campaign alive", { timeout: 890_000 }, () => {
    execFileSync("bash", ["scripts/compile-probe.sh", "primebrick-v3-dal-cs"], {
      cwd: CONVERTER,
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 870_000,
    });
    assert.ok(existsSync(PROBE_LOG), "the probe log is missing — the measurement is vacuous by construction");
    const log = readFileSync(PROBE_LOG, "utf8");
    const errors = log.split("\n").filter((l) => l.includes("error CS"));

    // F-C non-vacuity first — a collapsed probe invalidates every other oracle
    assert.ok(
      errors.length > 200,
      `non-vacuity: only ${errors.length} total errors — a cascade artifact, never a victory — investigate before celebrating`,
    );

    // F-A: classify every surviving CS8605 by the source shape at its position
    const cs8605 = errors.filter((l) => l.includes("error CS8605"));
    const classes = new Map<string, number>();
    const unclassified: string[] = [];
    let assertionSurvivors = 0;
    for (const line of cs8605) {
      const shape = sourceAtErrorLine(line);
      if (!shape) {
        unclassified.push(`unreadable position: ${line.slice(0, 140)}`);
        continue;
      }
      const cls = classifyCs8605(shape);
      classes.set(cls, (classes.get(cls) ?? 0) + 1);
      if (cls === "assertion-unboxing") assertionSurvivors++;
      if (cls === "unclassified") unclassified.push(`${shape.file}(${shape.line},${shape.col}): ${shape.text.slice(Math.max(0, shape.col - 40), shape.col + 60)}`);
    }
    const distribution = [...classes.entries()].map(([k, v]) => `${k} x${v}`).join(", ");
    assert.equal(
      assertionSurvivors,
      0,
      `assertion-unboxing CS8605 survives x${assertionSurvivors} — the authorial as-cast nullability is still phantom (distribution: ${distribution})`,
    );
    assert.equal(
      unclassified.length,
      0,
      `unclassified CS8605 survivors — the wave owes an honest classification, never a blind pass:\n${unclassified.slice(0, 6).join("\n")}`,
    );

    // F-B: the CS8604 count — measured for the ledger, never gated (shared code)
    const cs8604 = errors.filter((l) => l.includes("error CS8604")).length;
    console.log(`wave-2x measure: CS8605 total ${cs8605.length} (${distribution}); CS8604 total ${cs8604} (reported, not gated)`);
  });
});
