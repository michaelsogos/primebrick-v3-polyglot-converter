/**
 * CS-W03 batch 13 round-5 — the carrier-plumbing spec, written BEFORE the
 * implementation (spec-first doctrine). The end-user result encoded
 * executable:
 *
 *   carrier-typed values flow as CARRIERS through the converted bodies of
 *   the sequence module — the union-carrier case objects (ReviveSpec,
 *   SequenceSegment) and the frame carriers (TokenCtxFrame, the opts
 *   frames) are accessed as the typed objects they ARE in the mirror,
 *   never cast to the ext-json tree and read by key. Control-flow
 *   narrowing is compile-time theater (the union-carrier design ledgered
 *   in round-1): the runtime object is the flattened carrier on every
 *   path, so member access converts to direct field access whatever the
 *   narrowed print. Spread construction `{ kind, ...frame }` materializes
 *   the carrier memberwise, never a tree-merge dictionary.
 *
 * The compile-layer measure of this round is the deep-census CS0030/CS0029
 * families (the impossible casts) — this spec measures the conversion facts
 * that produce them, fail-closed against vacuity: a converted body that
 * never mentions its carriers proves nothing.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadManifest } from "../src/shared.js";
import { generateAll } from "../src/generate-core.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SEQUENCE_SOURCE = "src/sequence.ts";

function generate() {
  const load = loadManifest(root);
  assert.equal(load.state, "loaded", "manifest must load — the spec never tests a broken pipeline");
  if (load.state !== "loaded") throw new Error("unreachable");
  const { results, failures } = generateAll(root, load.manifest);
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const cov = results.find((r) => r.coverage.source === SEQUENCE_SOURCE);
  assert.ok(cov, `coverage for ${SEQUENCE_SOURCE} missing`);
  return cov!;
}

/** carrier-receiver tree casts — the exact inventory of the CS0030 family:
 *  union-carrier receivers (spec/iv/seg/s), frame receivers (opts/c), call
 *  receivers returning frames (TokenCtx). The cast to ExtJsonObject on a
 *  sealed carrier class is the type-system impossibility the census counts. */
const CARRIER_TREE_CASTS = [
  "(global::PrimeBrick.Core.ExtJsonObject)spec",
  "(global::PrimeBrick.Core.ExtJsonObject)iv",
  "(global::PrimeBrick.Core.ExtJsonObject)seg",
  "(global::PrimeBrick.Core.ExtJsonObject)opts",
  "(global::PrimeBrick.Core.ExtJsonObject)TokenCtx",
  "(global::PrimeBrick.Core.ExtJsonObject)c)",
];

describe("round-5 carrier plumbing — carrier values flow as carriers", () => {
  test("zero tree-casts on carrier receivers — member access converts to direct field access", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous — the spec never measures a missing module");
    const leaks = CARRIER_TREE_CASTS.filter((p) => emission.includes(p));
    assert.equal(
      leaks.length,
      0,
      `carrier receivers still cast to the tree: ${leaks.join("; ")} — control-flow narrowing is compile-time theater, the runtime object IS the flattened carrier`,
    );
  });

  test("the union-carrier case reads are direct field accesses — the anti-vacuity positive probe", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    // the negative probe alone is vacuous — a body that never reads its
    // carrier passes trivially. The interval-count consumption MUST exist
    // as a direct member read (value extraction shape allowed — the mirror
    // of the constructor-enforced presence).
    assert.ok(
      /iv\.count(?:\.Value)?/.test(emission),
      "no direct iv.count read in the emission — the union-carrier consumption machinery is absent, not just leaky",
    );
    assert.ok(
      /seg\.(text|width|token|slot)/.test(emission),
      "no direct seg.* read in the emission — the SequenceSegment consumption machinery is absent",
    );
  });

  test("spread-into-carrier materializes the carrier memberwise — no tree-merge in ReviveSpec construction", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    // `{ kind: "interval", ...iv }` — the reference spreads the parsed frame
    // into the union case. The mirror is a ReviveSpec object-initializer
    // copying the frame members, never a Spread.Merge dictionary (the
    // CS0029 family — a Dictionary is never a ReviveSpec).
    assert.ok(
      /new ReviveSpec\s*\{\s*kind = "interval", count = iv\.count/.test(emission.replace(/\s+/g, " ").replace(/new ReviveSpec/g, "new ReviveSpec")) ||
      /new ReviveSpec \{ kind = "interval"/.test(emission),
      "no memberwise ReviveSpec construction in the emission — the spread-into-carrier machinery is absent",
    );
    const mergeLeak = /return Spread\.Merge\(new global::System\.Collections\.Generic\.Dictionary<string, object\?> \{ \["kind"\] = "interval"/.test(emission);
    assert.ok(!mergeLeak, "the interval spread still materializes as a tree-merge dictionary — never a ReviveSpec");
  });
});
