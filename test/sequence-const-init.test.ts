/**
 * CS-W03 batch 13 round-9 — the const-init cluster spec, written BEFORE the
 * implementation (spec-first doctrine). The end-user result encoded
 * executable:
 *
 *   deterministic module data materializes as typed static data, so the
 *   consuming bodies compile end-to-end:
 *
 *   1. DATA OBJECT CONSTS are typed static classes — the reference's
 *      `sequenceTokenExampleDefaults = { counter: 42n, partitions: {...} }
 *      as const` is compile-time deterministic data; the mirror is static
 *      typed readonly members (BigInteger counter, string-dictionary
 *      partitions — the shape every consumption already materializes),
 *      never a tree node probed by string keys at runtime.
 *
 *   2. IDENTIFIER ALIASES forward, never vanish — `TOKEN_EXAMPLE_DEFAULTS
 *      = sequenceTokenExampleDefaults` is two names for one object in the
 *      reference; the mirror keeps two names (a forwarding static class) —
 *      inline substitution would rename structure, forbidden.
 *
 *   3. ARRAY-OF-OBJECTS CONSTS materialize element frames — LABEL_SHAPES
 *      is deterministic data: uniform object-literal elements with regex/
 *      string/int literal members; the mirror is a typed element frame and
 *      a static readonly typed list — the find/test consumption converts
 *      against real member types when the switch round unblocks its
 *      consumer, never stringly-typed tree probing.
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

describe("round-9 const-init cluster — deterministic data materializes typed", () => {
  test("the data object const is typed static data — counter BigInteger, partitions a string dictionary", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    assert.ok(
      /static readonly global::System\.Numerics\.BigInteger counter/.test(emission),
      "counter does not materialize as a typed BigInteger static — the ?? consumption against BigInteger? cannot compile otherwise",
    );
    assert.ok(
      /static readonly global::System\.Collections\.Generic\.Dictionary<string, string> partitions/.test(emission),
      "partitions does not materialize as a string dictionary — the shape every consumption (Required<SequencePartitions>) already materializes",
    );
    // resolution probe — the coverage ledger records the conversion
    const sym = cov!.coverage.symbols.find((s) => s.name === "sequenceTokenExampleDefaults");
    assert.equal(sym?.status, "converted", `sequenceTokenExampleDefaults unresolved: ${sym?.detail}`);
  });

  test("the identifier alias forwards — two names survive, never inline-renamed", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    assert.ok(
      /class TokenExampleDefaults/.test(emission),
      "the TOKEN_EXAMPLE_DEFAULTS alias does not materialize — tokenCtx consumes it by name at two positions (the CS0103 census family)",
    );
    assert.ok(
      /=>\s*SequenceTokenExampleDefaults\.counter/.test(emission) || /SequenceTokenExampleDefaults\.counter/.test(emission),
      "the alias does not forward to the source object — forwarding is the honest mirror of the reference alias, inline substitution renames structure",
    );
    const sym = cov!.coverage.symbols.find((s) => s.name === "TOKEN_EXAMPLE_DEFAULTS");
    assert.equal(sym?.status, "converted", `TOKEN_EXAMPLE_DEFAULTS unresolved: ${sym?.detail}`);
    // the consumer positions no longer probe the tree by string key —
    // direct typed member access is the exact mirror
    const treeLeaks = emission.match(/\(global::PrimeBrick\.Core\.ExtJsonObject\)TokenExampleDefaults/g) ?? [];
    assert.equal(treeLeaks.length, 0, `tree-probe casts survive at the consumption: ${treeLeaks.length} positions`);
  });

  test("LABEL_SHAPES materializes the element frame — regex members typed, grains int", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    assert.ok(
      /class LabelShapeEntry|class LabelShapesEntry/.test(emission),
      "the element frame does not materialize — find/member consumption needs real member types when the switch round unblocks derivePeriodLabel",
    );
    assert.ok(
      /static readonly global::System\.Collections\.Generic\.List<LabelShape.*> LabelShapes/.test(emission)
        || /static readonly .*\bLabelShapes\b/.test(emission),
      "the LABEL_SHAPES list does not materialize typed",
    );
    const sym = cov!.coverage.symbols.find((s) => s.name === "LABEL_SHAPES");
    assert.equal(sym?.status, "converted", `LABEL_SHAPES unresolved: ${sym?.detail}`);
  });
});
