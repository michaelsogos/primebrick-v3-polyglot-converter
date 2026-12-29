/**
 * CS-W03 round-15 wave-G increment-7 — the fire-and-forget condmember-catch
 * spec, written BEFORE the implementation (spec-first doctrine). The
 * end-user result encoded executable:
 *
 *   `void options.events?.emit(d).catch((err) => ...)` — the entity-event
 *   drain inside withSeqTx (reference repository.ts:1676). The rejection-
 *   observation machinery (.catch → ContinueWith/OnlyOnFaulted) already
 *   converts the null-ASSERTED sibling (`events!.emit` at :584, inside
 *   EmitEntityEvent — guard-proven by the early return). The condmember
 *   form is refused: `x?.m()` short-circuits the ENTIRE chain in JS —
 *   `.catch` never evaluates when the port is absent. The honest mirror is
 *   the presence guard wrapping emission+continuation, never a bare
 *   null-forgiving access (that would throw NullReference exactly where
 *   the reference skips silently).
 *
 * The end-user measure: withSeqTx converts INTEGRALLY — the method is the
 * transaction wrapper every sequence-bound write path rides, and the
 * compile-closure oracle names it explicitly.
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

function withSeqTxRegion(emitted: string): string {
  const at = emitted.indexOf("WithSeqTx<T>");
  assert.ok(at >= 0, "the WithSeqTx member must exist in the emission — the spec never measures a missing member");
  // method-body scoping (the precision doctrine — never a fixed window that
  // bleeds into neighbour members as they materialize).
  const rest = emitted.slice(at);
  const nextMember = rest.search(/\n    (?:private|public|protected|internal) (?!async global::System\.Threading\.Tasks\.Task<T> WithSeqTx)/);
  return nextMember > 0 ? rest.slice(0, nextMember) : rest;
}

describe("round-15 wave-G increment-7 — fire-and-forget condmember-catch: the withSeqTx event drain", () => {
  test("withSeqTx converts integrally — its coverage symbol reaches the converted status", { timeout: 120_000 }, () => {
    const cov = generate();
    // the real coverage shape (probed twice 2026-12-29 — the first draft of
    // this spec asserted a coverage.unresolved array that DOES NOT EXIST and
    // passed vacuously; the precision doctrine applies to specs first):
    // individual methods never appear as symbols — Repository is ONE symbol
    // whose detail aggregates the unresolved members as
    // `name body: unsupported construct: …` entries separated by `;`.
    // The measure: the member leaves the detail text. Anti-vacuity lives in
    // the sibling tests — they positively assert the mirror shape.
    const symbols = (cov.coverage as unknown as { symbols: readonly { name: string; status: string; detail?: string }[] }).symbols;
    const repo = symbols.find((s) => s.name === "Repository");
    assert.ok(repo, "the Repository symbol missing from the coverage — the spec never measures a missing class");
    const detail = repo!.detail ?? "";
    assert.ok(!detail.includes("withSeqTx"), `withSeqTx still unresolved: ${detail.slice(0, 400)}`);
  });

  test("the emission carries the drain — eventBuffer assignment and rejection observation inside the method body", { timeout: 120_000 }, () => {
    const cov = generate();
    const emitted = cov.emittedText ?? "";
    assert.ok(emitted.length > 1000, "emission vacuous — the spec never measures a missing module");
    const region = withSeqTxRegion(emitted);
    assert.ok(!region.includes("NotImplementedException"), "withSeqTx still a skeleton");
    // positive evidence 1: the tx-repo event buffer is installed — the drain
    // setup converted (the compile-closure oracle names exactly this). The
    // measured mirror is the C# 12 collection expression `= []` — the exact
    // target-typed mirror of the empty array literal; the `new List` form is
    // its equivalent sibling. The intent is the installation, never the
    // constructor syntax (measured 2026-12-29 — the first draft asserted the
    // `new` mechanism and failed on the correct emission).
    assert.ok(/eventBuffer\s*=\s*(?:new|\[)/.test(region), "the eventBuffer installation never reached the mirror");
    // positive evidence 2: the rejection observation survives — the
    // fire-and-forget continuation with the faulted-only filter.
    assert.ok(region.includes("ContinueWith"), "the rejection observation (ContinueWith) missing");
    assert.ok(region.includes("OnlyOnFaulted"), "the faulted-only filter missing");
  });

  test("the condmember short-circuit mirrors as a presence guard — never a bare null-forgiving access on the events port", { timeout: 120_000 }, () => {
    const cov = generate();
    const emitted = cov.emittedText ?? "";
    const region = withSeqTxRegion(emitted);
    // negative: `events!` inside withSeqTx would be the unmirrored defect —
    // the reference uses the condmember BECAUSE the port may be absent here
    // (unlike EmitEntityEvent where the early return proves presence).
    assert.ok(!/events!/.test(region), "null-forgiving events access in the drain — the absent-port path would throw where the reference skips");
    // positive: the short-circuit mirror — either form of the semantic
    // family (the IR census revealed the null-conditional chain `events?.`
    // is expressible natively and is the closest mirror of the JS chain
    // short-circuit; the presence-guard `!= null`/`is not null` wrap is its
    // equivalent sibling). Both carry the exact semantics: absent port →
    // nothing evaluates, never a throw.
    assert.ok(
      /events\?\./.test(region) || /options\.events\s*!=\s*null|options\.events\s+is\s+not\s+null/.test(region),
      "the events short-circuit mirror missing — neither the null-conditional chain nor the presence guard emitted",
    );
  });
});
