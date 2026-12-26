/**
 * CS-W03 batch 13 round-15 wave-F increment-8 — the element-access spec,
 * written BEFORE the implementation (spec-first doctrine). The end-user
 * result encoded executable — the three sub-roots of the CS0021 census
 * family, measured in the increment-8 TIC:
 *
 *   (a) MATCH-INDEXER — TS regex exec types `RegExpExecArray | null`; the
 *       union-with-null never matches the exact-text detection at the
 *       element-access conversion, so `eq[1]`/`eq[2]`/`bare[1]` emit as
 *       bare indexing on System.Text.RegularExpressions.Match — no indexer
 *       exists there. The mirror is Groups[N] with EXACT participation
 *       semantics: a non-participating group is undefined in JS (triggers
 *       ?? fall-through), empty-string in .NET (never triggers) — the
 *       mirror must carry the Success test, never the bare Value.
 *   (b) KEYOF-INDEXING — `spec[slot]` where slot is SequenceSezToken
 *       ("sez"|"sez2"|"sez3") and spec a nominal carrier: legal TS key
 *       indexing, illegal C#. The mirror resolves the literal union at
 *       the use site into a switch over the carrier members — `_ => null`
 *       is the exact JS undefined-for-unknown-key semantics.
 *   (c) OBJECT-INDEXING read-path — `instance[key]` over a type-parameter
 *       receiver erased to object in the mirror. The write path already
 *       converts symmetrically ((ExtJsonObject)instance)[k] = v; the read
 *       path never received the same conversion.
 *
 * The compile-layer measure is the CS0021 census: Repository.cs:355/577/
 * 684/689 + ColumnPgIo.cs:357 — five unique sites, ten raw.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadManifest } from "../src/shared.js";
import { generateAll } from "../src/generate-core.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function generate(source: string) {
  const load = loadManifest(root);
  assert.equal(load.state, "loaded", "manifest must load — the spec never tests a broken pipeline");
  if (load.state !== "loaded") throw new Error("unreachable");
  const { results, failures } = generateAll(root, load.manifest);
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const cov = results.find((r) => r.coverage.source === source);
  assert.ok(cov, `coverage for ${source} missing`);
  return cov!;
}

const REPOSITORY = "src/repository/repository.ts";
const COLUMNPGIO = "src/meta/column-pg-io.ts";

describe("round-15 wave-F increment-8 — element-access mirrors: match-indexer, keyof-indexing, object-read", () => {
  test("match-indexer never emits bare indexing on Match — Groups[N] access with participation-exact semantics", { timeout: 120_000 }, () => {
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous — the spec never measures a missing module");
    // negative: bare indexing on the match variables is the unmirrored defect.
    assert.ok(!/\beq\[\d\]/.test(emission), `bare eq[N] indexing survives — the null-union match detection never fires`);
    assert.ok(!/\bbare\[\d\]/.test(emission), `bare bare[N] indexing survives`);
    // positive: the capture access rides the MatchGroup shim — the exact
    // participation semantics lives inside the shim (Success-tested, null
    // for nonparticipating groups exactly like JS undefined, empty-string
    // for participating empty captures exactly like JS). Bare Groups[N].Value
    // at the use site would be the measured silent behavioral lie: empty
    // string never triggers the ?? fall-through.
    assert.ok(
      /\.MatchGroup\(/.test(emission),
      "no MatchGroup shim access anywhere — the match mirror never materialized",
    );
    assert.ok(
      !/\.Groups\[\d+\]\.Value/.test(emission),
      "bare Groups[N].Value at a use site — the empty-string divergence is a silent behavioral lie",
    );
  });

  test("keyof-indexing never emits bare indexing on the carrier — the literal-union switch mirror materializes", { timeout: 120_000 }, () => {
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    // negative: spec[slot] bare is the unmirrored defect.
    assert.ok(!/\bspec\[slot\]/.test(emission), "bare spec[slot] indexing survives — the keyof mirror never fires");
    // positive: the switch over the literal union, every member access
    // resolved on the carrier, the null default carrying the exact JS
    // undefined-for-unknown-key semantics.
    assert.ok(
      /slot\s+switch/.test(emission) || /switch\s*\{/.test(emission),
      "no switch mirror at the keyof indexing site",
    );
    assert.ok(
      /"sez"\s*=>/.test(emission) && /"sez2"\s*=>/.test(emission),
      "the literal-union arms never materialized — the mirror must resolve slot's union constituents to carrier members",
    );
  });

  test("object-indexing read-path mirrors the write-path record conversion — never bare indexing on object", { timeout: 120_000 }, () => {
    const cov = generate(COLUMNPGIO);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    // negative: bare instance[key] read is the unmirrored defect.
    assert.ok(!/\binstance\[key\]/.test(emission), "bare instance[key] read survives — the read-path record conversion never fires");
    // positive: the symmetric conversion — the write path already carries
    // ((ExtJsonObject)instance)[k]; the read must mirror the same shape.
    assert.ok(
      /ExtJsonObject\)\s*instance!?\s*\)\s*\[key\]/.test(emission) || /ExtJsonObject\)instance!?\)\.GetOrNull/.test(emission) || /\(global::PrimeBrick\.Core\.ExtJsonObject\)instance!?\s*\)\s*\[/.test(emission),
      "the read-path never received the ExtJsonObject conversion the write path already carries",
    );
  });

  test("the RegexExec shim emits ONLY in the assembly-owner target — never scan-driven in the consuming modules", { timeout: 120_000 }, () => {
    // Written at the chain-red measurement (spec doctrine: the failure net
    // caught what conversion-level specs never saw — the contract now
    // codified). The measured defect: scan-driven per-module emission keyed
    // on `.Exec(` orphaned the MatchGroup consumers twice over — entity-
    // decorators never scans `.Exec(` (capture indexing converts where no
    // exec call appears) and the scanning module (repository) sits outside
    // the compile perimeter under the transitional exclusions, so the chain
    // compile lost the shim while the probe masked the hole. The assembly-
    // ownership doctrine already ratified for Spread/MapAccess applies:
    // exactly one owner per assembly, unconditional emission, consumers
    // reference same-assembly.
    const repoCov = generate(REPOSITORY);
    const repoEmission = repoCov!.emittedText ?? "";
    assert.ok(
      !/public static class RegexExec/.test(repoEmission),
      "RegexExec still scan-emitted inside repository — the module sits outside the compile perimeter, consumers orphan under the transitional exclusions",
    );
    const typesCov = generate("src/types/types.ts");
    const typesEmission = typesCov!.emittedText ?? "";
    assert.ok(
      /public static class RegexExec/.test(typesEmission),
      "RegexExec missing from the assembly-owner target (types.ts) — the owner must emit unconditionally, inside the compile perimeter from the start",
    );
    assert.ok(
      /MatchGroup/.test(typesEmission),
      "MatchGroup missing from the owner emission — the shim must carry both mirrors",
    );
  });
});
