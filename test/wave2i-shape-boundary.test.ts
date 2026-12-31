/**
 * CS-W68 wave-2i — the wide wave on the shape/tree boundary, written BEFORE
 * the implementation (spec-first doctrine, user directive "wave più ampia").
 * Three families, census receipts in the plan wave-2i TIC:
 *
 *   F1. SequenceSegment tree-reads x36 (CS0030) — the reference accesses
 *       union-carrier members DIRECTLY (repository.ts:1472-1485: seg.text,
 *       seg.width, seg.token, seg.slot — narrowed by kind discrimination).
 *       The mirror degrades them to tree reads whose (ExtJsonObject)seg cast
 *       is impossible: SequenceSegment IS a flattened carrier class in the
 *       mirror (core-cs Sequence.cs:413) with every case field present.
 *       End-user result: the access is direct on the carrier, compile-time
 *       honest and runtime true — the object IS a SequenceSegment whatever
 *       the branch.
 *   F2. BulkResult return literals x20 (CS0029) — the reference returns
 *       object literals where the declared return is the BulkResult shape
 *       (types/types.ts:240); the mirror emits the class but the literal
 *       falls to the tree. End-user result: the return materializes the
 *       typed frame `new BulkResult { ... }`, never a tree.
 *   F3. BigInteger guard narrowing x8 (CS1503) — the reference guards
 *       `expectedVersion !== null` before the call (Repository.cs:2140
 *       specimen region); inside, the value is non-null by construction.
 *       End-user result: the mirror emits the nullable-unwrap `.Value` —
 *       honest because the guard is in the reference itself.
 *
 * Anti-vacuity doctrine: every measure asserts the positive emission, never
 * the mere absence of the broken one.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";

function generate(source: string) {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  return results.find((r) => r.coverage.source === source);
}

function memberRegion(text: string, marker: string): string {
  const at = text.indexOf(marker);
  assert.ok(at >= 0, `the region marker ${marker} exists in the emission`);
  const rest = text.slice(at);
  const nextMember = rest.slice(1).search(/\n    (?:private|public|protected|internal) /);
  return nextMember >= 0 ? rest.slice(0, nextMember + 1) : rest;
}

describe("CS-W68 wave-2i — the shape/tree boundary wide wave", () => {
  test("F1. union-carrier member access is direct — the regex builder never tree-reads a SequenceSegment", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    // the regex-builder region: the segments map that builds the scan regex
    const rxAt = text.indexOf('var rx = "^"');
    assert.ok(rxAt >= 0, "the regex-builder emission exists");
    const region = text.slice(rxAt, rxAt + 3200);
    assert.ok(
      !region.includes("(global::PrimeBrick.Core.ExtJsonObject)seg"),
      `the impossible tree-cast survives in the regex builder: ${region.slice(0, 300)}`,
    );
    // positive proof — the carrier member reads are direct, verbatim names
    assert.ok(/\bseg\.text\b/.test(region), "seg.text reads directly on the carrier");
    assert.ok(/\bseg\.width\b/.test(region), "seg.width reads directly on the carrier");
    assert.ok(/\bseg\.token\b/.test(region), "seg.token reads directly on the carrier");
  });

  test("F2. addMany returns materialize the BulkResult frame — never the tree literal", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    const region = memberRegion(text, "AddMany<TEntity>");
    assert.ok(
      !region.includes('["received"]'),
      `the tree literal survives at the BulkResult return: ${region.slice(0, 300)}`,
    );
    assert.ok(
      /new\s+(?:global::PrimeBrick\.Dal\.Pg\.)?BulkResult\s*\{[^}]*received\s*=/.test(region),
      "the return materializes the typed BulkResult frame with verbatim field names",
    );
  });

  test("F3. guard-proven bigint narrows to .Value at the call — never the nullable raw pass", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    // the DisambiguateZeroRows call sites are the census specimen — inside
    // the `expectedVersion != null` guard the reference proves non-null
    const sites = text.split("\n").filter((l) => l.includes("await RepositoryOps.DisambiguateZeroRows(") && l.includes("expectedVersion"));
    assert.ok(sites.length > 0, "the DisambiguateZeroRows call sites exist");
    for (const site of sites) {
      assert.ok(
        site.includes("expectedVersion.Value") || site.includes("expectedVersion!.Value") || /\(global::System\.Numerics\.BigInteger\)\s*expectedVersion/.test(site),
        `the guard-proven pass carries the nullable unwrap: ${site.trim().slice(0, 200)}`,
      );
    }
  });

  test("boundedness — the wave never reintroduces tree casts where direct access already compiled", { timeout: 240_000 }, () => {
    const cov = generate(REPOSITORY);
    const text = cov!.emittedText ?? "";
    // pre-wave the guard access `seg.kind` was already direct: the wave must
    // never degrade any direct carrier access back to a tree read on the
    // same object — the count of direct seg.kind reads stays positive
    const rxAt = text.indexOf('var rx = "^"');
    const region = text.slice(rxAt, rxAt + 3200);
    assert.ok(/\bseg\.kind\b/.test(region), "the direct kind discrimination survives the wave");
  });
});
