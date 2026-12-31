// CS-W68 wave-2n — optional module-function parameters + the behavioral
// object-literal const. Written RED before implementation (lane protocol):
// the oracle measures what the generated-library consumer compiles against.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";

test("CS-W68 wave-2n — optional params + behavioral const wide wave", { timeout: 240_000 }, async (t) => {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const repoText = results.find((r) => r.coverage.source === REPOSITORY)!.emittedText ?? "";
  assert.ok(repoText.length > 0, "the emission exists");

  await t.test("F-A. optional module-function parameters carry the C# default marker", () => {
    // census: identityWhere(conditions, paramStart, alias?: string) — the mirror
    // must be callable with two arguments exactly like the reference.
    const sig = repoText.split("\n").find((l) => l.includes("static string IdentityWhere("));
    assert.ok(sig !== undefined, "the signature exists");
    assert.ok(/string\? alias = null\)/.test(sig), `optional default missing: ${sig.trim().slice(0, 120)}`);
  });

  await t.test("F-B. the behavioral object-literal const materializes as an interface implementation", () => {
    // census: noopLogger — object literal annotated LoggerPort with empty
    // method shorthands. The mirror: a nested implementation + static instance.
    assert.ok(/NoopLogger/.test(repoText), "the NoopLogger name exists in the emission");
    const decl = repoText.split("\n").find((l) => /static readonly .*NoopLogger|NoopLogger =/.test(l) && !l.includes("??"));
    assert.ok(decl !== undefined, "the instance declaration exists");
    assert.ok(!/^\s*internal static readonly LoggerPort NoopLogger;\s*$/.test(decl ?? ""), "never a null-initialized shell");
  });

  await t.test("F-C. the logger member calls bind against the implementation", () => {
    // measured truth (wave-2n implementation): the reference carries 9 lines
    // with `(options.logger ?? noopLogger)`; the mirror converts 8 — the gap
    // is one site inside the bulk-write diagnose machinery whose conversion is
    // outside the frontier at this wave (the CS0117 probe count is the
    // end-user measure; this floor pins the conversion never regressing).
    const sites = repoText.split("\n").filter((l) => l.includes("?? RepositoryOps.NoopLogger"));
    assert.ok(sites.length >= 8, `the census call sites survive (found ${sites.length})`);
    assert.ok(sites.every((l) => l.includes(".error(")), "every site binds the error member verbatim");
  });

  await t.test("bounded. wave-2m positions never regress", () => {
    assert.ok(repoText.includes("GetQualifiedTableName(typeof(Sequence"), "wave-2m typeof emission preserved");
    assert.ok(!repoText.includes("AcceptsDalNowColFrame"), "wave-2l preserved");
  });
});
