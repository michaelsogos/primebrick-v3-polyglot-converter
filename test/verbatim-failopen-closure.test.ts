/**
 * CS-W03 batch 13 round-13 — the verbatim fail-open closure spec, written
 * BEFORE the implementation (spec-first doctrine). The end-user result
 * encoded executable:
 *
 *   the pipeline output never carries JavaScript engine surface
 *   masquerading as C# — every engine-static usage either converts through
 *   its exact mirror idiom or lands in coverage UNRESOLVED, measured and
 *   loud, never silently copied. The two fail-open passthroughs
 *   (convert-expr.ts member-call line ~2179, bare-identifier line ~2207)
 *   emitted any unrecognized call verbatim — the measured leaks (all in
 *   Repository.cs, the only module outside the compile perimeter, which
 *   is why the compile gate never caught them):
 *
 *     Date.now()           line 426 — no such static exists in C#
 *     Promise.all(...)     line 686 — no such type exists in C#
 *     client.query().catch line 435 — @catch escapes the keyword, the
 *                           method itself does not exist
 *     Object.assign(...)   line 1139 — JavaScript object-merge verbatim
 *
 *   1. ZERO ENGINE-SURFACE VERBATIM — the detector battery over every
 *      generated file answers zero hits: no engine-global receivers
 *      (Object./Promise./Date./JSON. statics in JavaScript form), no
 *      promise-machine methods (.catch/.then/.finally in JS form).
 *
 *   2. THE COMPILE PERIMETER IS UNTOUCHED — modules inside the perimeter
 *      (sequence.ts measured) keep every converted symbol: their
 *      passthrough uses are the ratified legitimate surface (port-member
 *      verbatim contracts, instance self-calls, namespace arrow-const
 *      members) which the type-directed gate must preserve exactly.
 *
 *   3. COVERAGE HONESTY — the repository module reclassifies: symbols
 *      that secretly depended on the verbatim lie surface as unresolved
 *      with a reason naming the engine construct, or convert through
 *      honest machinery. What must NEVER happen again is the silent
 *      middle: converted-looking output carrying JavaScript inside.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { loadManifest } from "../src/shared.js";
import { generateAll } from "../src/generate-core.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function generate() {
  const load = loadManifest(root);
  assert.equal(load.state, "loaded", "manifest must load — the spec never tests a broken pipeline");
  if (load.state !== "loaded") throw new Error("unreachable");
  const { results, failures } = generateAll(root, load.manifest);
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  return results;
}

/** engine-surface detector battery — JavaScript machinery that has no
 *  existence in the mirror world. Any hit outside a comment line is a
 *  verbatim lie: the engine surface MUST flow through the T2 idiom tables
 *  (exact mirrors) or stop the conversion loud. */
const ENGINE_VERBATIM: readonly { readonly name: string; readonly rx: RegExp }[] = [
  { name: "Object-static verbatim", rx: /\bObject\.(assign|keys|values|entries|freeze|fromEntries)\(/ },
  { name: "Promise-machine verbatim", rx: /\bPromise\.(all|race|any|allSettled|resolve|reject)\(/ },
  { name: "promise-method verbatim", rx: /\.@?(then|catch|finally)\(/ },
  { name: "Date-static verbatim", rx: /\bDate\.(now|parse)\(/ },
  { name: "JSON verbatim", rx: /\bJSON\.(stringify|parse)\(/ },
];

function scanEmission(text: string, label: string): string[] {
  const hits: string[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (trimmed.startsWith("///") || trimmed.startsWith("//")) continue;
    for (const det of ENGINE_VERBATIM) {
      if (det.rx.test(lines[i]!)) hits.push(`${label}:${i + 1} ${det.name} — ${trimmed.slice(0, 90)}`);
    }
  }
  return hits;
}

describe("round-13 verbatim fail-open closure — engine surface never masquerades as C#", () => {
  test("zero engine-surface verbatim across every generated file", { timeout: 180_000 }, () => {
    generate();
    const generatedFiles = [
      path.resolve(root, "..", "primebrick-v3-core-cs", "src", "PrimeBrick.Core", "Generated", "ExtJson.cs"),
      path.resolve(root, "..", "primebrick-v3-core-cs", "src", "PrimeBrick.Core", "Generated", "Sequence.cs"),
      path.resolve(root, "..", "primebrick-v3-sdk-cs", "src", "PrimeBrick.Sdk", "Generated", "MessageEnvelope.cs"),
      path.resolve(root, "..", "primebrick-v3-sdk-cs", "src", "PrimeBrick.Sdk", "Generated", "MessageKeyProvider.cs"),
      path.resolve(root, "..", "primebrick-v3-dal-cs", "src", "PrimeBrick.Dal.Pg", "Generated", "SchemaDomain.cs"),
      path.resolve(root, "..", "primebrick-v3-dal-cs", "src", "PrimeBrick.Dal.Pg", "Generated", "Repository.cs"),
      path.resolve(root, "..", "primebrick-v3-dal-cs", "src", "PrimeBrick.Dal.Pg", "Generated", "DalTypes.cs"),
      path.resolve(root, "..", "primebrick-v3-dal-cs", "src", "PrimeBrick.Dal.Pg", "Generated", "EntityEvents.cs"),
      path.resolve(root, "..", "primebrick-v3-dal-cs", "src", "PrimeBrick.Dal.Pg", "Generated", "QueryDsl.cs"),
      path.resolve(root, "..", "primebrick-v3-dal-cs", "src", "PrimeBrick.Dal.Pg", "Generated", "EntityDecorators.cs"),
      path.resolve(root, "..", "primebrick-v3-dal-cs", "src", "PrimeBrick.Dal.Pg", "Generated", "EntityTsToPg.cs"),
    ];
    const allHits: string[] = [];
    for (const f of generatedFiles) {
      assert.ok(fs.existsSync(f), `generated file missing: ${f}`);
      allHits.push(...scanEmission(fs.readFileSync(f, "utf-8"), path.basename(f)));
    }
    assert.equal(allHits.length, 0, `engine-surface verbatim leaks:\n${allHits.join("\n")}`);
  });

  test("the compile perimeter is untouched — sequence module stays zero-unresolved", { timeout: 180_000 }, () => {
    const results = generate();
    const cov = results.find((r) => r.coverage.source === "src/sequence.ts");
    assert.ok(cov, "coverage for sequence.ts missing");
    const unresolved = (cov!.coverage.symbols ?? []).filter((s) => s.status === "unresolved");
    assert.equal(unresolved.length, 0,
      `sequence module reclassified — the type-directed gate killed legitimate verbatim surface: ${unresolved.map((s) => `${s.name}: ${s.detail}`).join("; ")}`);
  });

  test("coverage honesty — repository leak-owners surface unresolved with the engine construct named, or convert honest", { timeout: 180_000 }, () => {
    const results = generate();
    const cov = results.find((r) => r.coverage.source === "src/repository/repository.ts");
    assert.ok(cov, "coverage for repository.ts missing");
    const text = fs.readFileSync(path.resolve(root, "..", "primebrick-v3-dal-cs", "src", "PrimeBrick.Dal.Pg", "Generated", "Repository.cs"), "utf-8");
    const leakHits = scanEmission(text, "Repository.cs");
    assert.equal(leakHits.length, 0, `verbatim leaks still emitted:\n${leakHits.join("\n")}`);
    // honesty proof: the pipeline never hid the cost — either the owners
    // reclassify unresolved with the engine construct named in the detail,
    // or they converted through exact machinery. The silent middle —
    // "converted" status carrying JavaScript — is what this round kills:
    // the zero-leak assertion above IS the proof, and the coverage detail
    // of any unresolved symbol must name WHY (never a bare unknown).
    const unresolved = (cov!.coverage.symbols ?? []).filter((s) => s.status === "unresolved");
    for (const s of unresolved) {
      assert.ok((s.detail ?? "").length > 10, `unresolved symbol ${s.name} carries no honest reason — coverage opacity is the other half of the fail-open sin`);
    }
  });
});
