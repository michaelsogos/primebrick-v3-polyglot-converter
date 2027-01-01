import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

// wave-2v oracles — union-carrier nullability fidelity: the reference union
// carries no null/undefined, so the flattened divergent field is non-nullable
// object — the phantom nullability the mirror invented is dead.

test("CS-W68 wave-2v — union-carrier divergent-field nullability fidelity", { timeout: 240_000 }, async (t) => {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const sequence = results.find((r) => r.coverage.source === "src/sequence.ts")!.emittedText ?? "";
  const repoText = results.find((r) => r.coverage.source === "src/repository/repository.ts")!.emittedText ?? "";

  await t.test("F-A. the divergent seq field present-in-every-case is non-nullable object", () => {
    // the reference truth (sequence.ts:989-993): seq present in EVERY case,
    // never question-optional, never null-valued — the mirror field must carry
    // exactly that: object, never object?.
    const fieldLine = sequence.split("\n").filter((l) => /public object\??\s+seq/.test(l)).slice(0, 1).join("").trim();
    assert.ok(
      /public object seq/.test(sequence) && !/public object\? seq/.test(sequence),
      `the phantom nullability survives — emission: ${fieldLine.slice(0, 120)}`,
    );
  });

  await t.test("F-B. absent-in-some-case or optional union-case fields stay nullable — the correction never strips blanket-wide", () => {
    // corpus-scan control (coarse but honest): union-case fields are emitted
    // with the `Union case field` summary marker. Across the whole corpus the
    // discriminated unions carry case-specific fields (absent in sibling
    // cases) which are nullable by construction — if NONE survive anywhere,
    // the mechanism stripped blanket-wide instead of deciding per-field.
    let nullableUnionCase = 0;
    let totalUnionCase = 0;
    for (const r of results) {
      const text = r.emittedText ?? "";
      const lines = text.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i]!.includes("Union case field")) continue;
        const decl = lines.slice(i + 1, i + 4).find((l) => /public \S/.test(l)) ?? "";
        if (!/public /.test(decl)) continue;
        totalUnionCase++;
        if (/public object\?/.test(decl) || /public \w+\? /.test(decl)) nullableUnionCase++;
      }
    }
    assert.ok(totalUnionCase > 0, "no union-case fields found at all — the scan premise is void");
    assert.ok(
      nullableUnionCase > 0,
      `zero nullable union-case fields survive across the corpus (${totalUnionCase} scanned) — blanket strip, never fidelity`,
    );
  });

  await t.test("F-C. the downstream var-inference chain reads non-nullable — the cast positions compile-clean", () => {
    // end-user truth at Repository.cs:1129 family: `var s = dir.seq` inherits
    // the now-non-nullable field type — the CS8600/CS8602 positions die at the
    // source. Positive emission evidence: the sequenceSpecFor body still reads
    // through the same var-chain (never restructured away — anti-vacuity).
    assert.ok(
      repoText.includes("var s = dir.seq;"),
      `the var-chain emission changed shape — the oracle's premise is void: ${repoText.split("\n").filter((l) => l.includes("dir.seq")).slice(0, 1).join("").slice(0, 160)}`,
    );
  });
});
