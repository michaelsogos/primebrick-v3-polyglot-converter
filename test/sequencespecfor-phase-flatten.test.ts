/**
 * CS-W03 round-15 wave-G increment-7 — the sequenceSpecFor phase-flatten
 * spec, written BEFORE the implementation (spec-first doctrine). The
 * end-user result encoded executable:
 *
 *   The reference return type `Promise<SequenceRowSpec & { partitions:
 *   SequencePartitions; at?: Date }>` (repository.ts:1907) is an intersection
 *   of a concrete object-shaped interface with an INLINE literal — the
 *   analyzeInlineIntersection gate refuses it (the literal is never a
 *   TypeReference) and the member stays a skeleton. The ratified doctrine
 *   cousin is already in the mirror: SequenceBound = SequenceDecl & { uuid;
 *   name } flattens the resolution-time members INTO the base carrier as
 *   nullable fields with absent-in-phase as the runtime truth (support-emit
 *   template text, generated DalTypes). The construction proof
 *   (repository.ts:1912): the spread-merge always writes partitions, writes
 *   `at` only when present; the consumption proof (:1943/:1531/:1126):
 *   `spec.at ?? new Date()` — every consumer treats `at` as possibly-absent.
 *
 *   The honest mirror: SequenceRowSpec gains the nullable resolution-time
 *   members and the intersection erases to the base carrier. Erasure WITHOUT
 *   the physical enrichment would be silent semantic loss — the two sides
 *   are coupled by the same measured key, never independent.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadManifest } from "../src/shared.js";
import { generateAll } from "../src/generate-core.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPOSITORY = "src/repository/repository.ts";

function generate() {
  const load = loadManifest(root);
  assert.equal(load.state, "loaded", "manifest must load — the spec never tests a broken pipeline");
  if (load.state !== "loaded") throw new Error("unreachable");
  const { results, failures } = generateAll(root, load.manifest);
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const cov = results.find((r) => r.coverage.source === REPOSITORY);
  assert.ok(cov, `coverage for ${REPOSITORY} missing`);
  return cov!;
}

function memberRegion(emitted: string, marker: string): string {
  const at = emitted.indexOf(marker);
  assert.ok(at >= 0, `${marker} missing from the emission — the spec never measures a missing member`);
  const rest = emitted.slice(at);
  const nextMember = rest.slice(1).search(/\n    (?:private|public|protected|internal) /);
  return nextMember >= 0 ? rest.slice(0, nextMember + 1) : rest;
}

describe("round-15 wave-G increment-7 — sequenceSpecFor phase-flatten: the return-type intersection cluster", () => {
  test("sequenceSpecFor leaves the unresolved detail — the signature converts", { timeout: 120_000 }, () => {
    const cov = generate();
    // the real coverage shape (probed 2026-12-29 — doctrine: never assume):
    // methods never appear as symbols — Repository is ONE symbol whose
    // detail aggregates unresolved members as `name: unsupported …` entries
    // separated by `;`. The measure: the member leaves the detail text.
    const symbols = (cov.coverage as unknown as { symbols: readonly { name: string; status: string; detail?: string }[] }).symbols;
    const repo = symbols.find((s) => s.name === "Repository");
    assert.ok(repo, "the Repository symbol missing from the coverage — the spec never measures a missing class");
    const detail = repo!.detail ?? "";
    assert.ok(!detail.includes("sequenceSpecFor"), `sequenceSpecFor still unresolved: ${detail.slice(0, 400)}`);
  });

  test("the SequenceRowSpec carrier physically carries the resolution-time members — never erasure without enrichment", { timeout: 120_000 }, () => {
    const cov = generate();
    const emitted = cov.emittedText ?? "";
    assert.ok(emitted.length > 1000, "emission vacuous — the spec never measures a missing module");
    // precision: `class SequenceRowSpec` is a PREFIX of `class SequenceRowSpecRaw`
    // — the newline anchor excludes the Raw sibling (emission format: the class
    // keyword line ends at the name, the brace rides the next line).
    const carrierAt = emitted.indexOf("class SequenceRowSpec\n");
    assert.ok(carrierAt >= 0, "the SequenceRowSpec carrier missing");
    // the carrier region: class body to the next class/member boundary at
    // namespace level (carriers emit at file scope, zero indentation).
    const rest = emitted.slice(carrierAt);
    const nextClass = rest.slice(1).search(/\n(?:public|internal|file)/);
    const region = nextClass >= 0 ? rest.slice(0, nextClass + 1) : rest.slice(0, 3000);
    // positive evidence — the phase-flattened members, both nullable:
    // absent-in-phase IS the runtime truth (the SequenceDecl/uuid doctrine).
    assert.ok(/public\s+[^;=]+\s+partitions\s*[;=]/.test(region) || /partitions;/.test(region), "partitions never flattened into the carrier");
    assert.ok(/\bat\s*[;=]/.test(region) || /\bat;/.test(region), "at never flattened into the carrier");
    // nullability evidence — the resolution-time members must admit absent.
    assert.ok(region.includes("partitions?") || /\?[^\n]*partitions/.test(region) || /Dictionary<[^>]+>\?\s+partitions/.test(region), "partitions must be nullable — absent-in-phase is the runtime truth");
  });

  test("the SequenceSpecFor signature erases to the base carrier — Task<SequenceRowSpec> in the emission", { timeout: 120_000 }, () => {
    const cov = generate();
    const emitted = cov.emittedText ?? "";
    // precision repair (2026-12-29 — same doctrine as the write-bodies and
    // compile-closure scoping repairs): memberRegion anchors AT the method
    // name, which in the emission FOLLOWS the return type — the region
    // structurally excluded the very text under measure, so the oracle
    // could never pass even with the conversion correct (vacuity-class
    // defect). The intent is unchanged — same assertion, same rigidity —
    // only the scoping now covers the signature line: walk back from the
    // method name to the accessibility modifier that opens the declaration.
    const nameAt = emitted.indexOf("SequenceSpecFor");
    assert.ok(nameAt >= 0, "the SequenceSpecFor method missing from the emission — the spec never measures a missing member");
    const declAt = emitted.lastIndexOf("private ", nameAt);
    assert.ok(declAt >= 0 && nameAt - declAt < 400, "the declaration opener missing within the signature window");
    const region = emitted.slice(declAt, nameAt + 320);
    // positive: the erasure — the intersection is gone, the base carrier rides.
    assert.ok(/Task<SequenceRowSpec>\s+SequenceSpecFor/.test(region), `the erased signature missing — region head: ${region.slice(0, 220)}`);
    // negative: no synthesized composite name — the converter never invents structure.
    assert.ok(!/SequenceRowSpecPartitions|SequenceRowSpecResolved|SequenceRowSpecIntersection/.test(emitted), "an invented composite carrier name reached the emission");
  });
});
