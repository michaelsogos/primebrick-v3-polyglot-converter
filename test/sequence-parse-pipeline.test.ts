/**
 * CS-W03 batch 13 round-8 — the parse-pipeline spec, written BEFORE the
 * implementation (spec-first doctrine). The end-user result encoded
 * executable:
 *
 *   the mirror of the reference's parse pipeline preserves the null
 *   semantics that the validators depend on:
 *
 *   1. REGEX EXEC is null on no-match — JS `re.exec(text)` returns null,
 *      .NET `Regex.Match` NEVER returns null (it returns an unsuccessful
 *      Match), so the direct map would be a silent semantic inversion.
 *      The mirror is the scan-gated `Exec` extension — null on no-match,
 *      exactly — and the verbatim lowercase `.exec` leak dies.
 *
 *   2. STRING DATE CONSTRUCTION can fail — JS `new Date(str)` yields an
 *      invalid-date object on impossible input (never throws), and the
 *      reference VALIDATORS turn the null-result into descriptive
 *      construction errors. `DateTimeOffset` cannot represent invalid
 *      dates and `Parse` THROWS on them (probe-verified) — a throwing
 *      mirror would escape as an unhandled FormatException where the
 *      reference produces its domain error: the worst kind of inversion.
 *      The probe-verified honest mirror is TryParse-or-null, and the
 *      mirror type is nullable because invalid dates are unrepresentable.
 *
 *   3. THE INVALID-DATE CHECK survives as a null check — the reference
 *      idiom `Number.isNaN(d.getTime())` is true exactly when the date is
 *      invalid; the mirror correspondence invalid↔null makes `d is null`
 *      the exact conversion, and ONLY for locals initialized by the
 *      nullable-parse construction (bounded, declared, never open-pattern).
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

describe("round-8 parse pipeline — null semantics preserved end-to-end", () => {
  test("regex exec mirrors null-on-no-match — helper scan-gated, verbatim leak dead", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous — the spec never tests a missing module");
    assert.ok(
      /ReviveIntervalRe\.Exec\(text\)/.test(emission),
      "ReviveIntervalRe.exec does not convert to the null-honest Exec mirror — Regex.Match never returns null, the direct map would invert the no-match semantics silently",
    );
    assert.ok(
      /static\s+global::System\.Text\.RegularExpressions\.Match\?\s+Exec\(/.test(emission),
      "the Exec extension helper is not scan-included — the null-on-no-match mirror needs its support type",
    );
    const verbatimLeaks = emission.match(/\.exec\(/g) ?? [];
    assert.equal(
      verbatimLeaks.length,
      0,
      `verbatim .exec leaks survive: ${verbatimLeaks.length} positions — CS1061 family, the method does not exist on System.Text.RegularExpressions.Regex`,
    );
  });

  test("parseInstantLiteral converts — definition present, parse-or-null construction", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    assert.ok(
      /ParseInstantLiteral\(string text, global::System\.Text\.RegularExpressions\.Regex keywordRe\)/.test(emission)
        || /ParseInstantLiteral\(string text,\s*global::System\.Text\.RegularExpressions\.Regex\s/.test(emission),
      "the ParseInstantLiteral definition is missing or its RegExp parameter does not map — the function is the revive-axis parse entry, its absence is the CS0103 family at both call sites",
    );
    assert.ok(
      /ParseOrNull\(/.test(emission),
      "string date construction does not mirror as parse-or-null — plain Parse THROWS on impossible dates (probe-verified) where the reference yields NaN and the validators produce descriptive errors: the worst kind of inversion",
    );
    const parseLeaks = emission.match(/DateTimeOffset\.Parse\(/g) ?? [];
    assert.equal(
      parseLeaks.length,
      0,
      `throwing Parse positions survive: ${parseLeaks.length} — probe-verified divergence on impossible-but-regex-valid input`,
    );
  });

  test("the invalid-date check mirrors as a null check — the NaN idiom dies honestly", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    // verbatim-leak oracle precision (round-15 wave-G inc-7): the intent is
    // the TS-verbatim `Number.isNaN` leak — never any isNaN substring. The
    // JsTruthy support table carries `Double.IsNaN`/`Single.IsNaN` LEGITIMATELY
    // (NaN falsy is contractual JS truthiness — the table without it would be
    // semantically wrong): the case-insensitive substring match false-positived
    // on correct mirror semantics, measured 2 phantom leaks.
    const nanLeaks = emission.match(/Number\.isNaN/g) ?? [];
    assert.equal(
      nanLeaks.length,
      0,
      `Number.isNaN verbatim leaks survive: ${nanLeaks.length} — the invalid-date idiom must mirror as a null check on the nullable-parse construction`,
    );
    assert.ok(
      /d is null\? null : d/.test(emission) || /d is null \? null : d/.test(emission) || /!?\(?d is null\)?\s*\?\s*null\s*:\s*d/.test(emission),
      "the invalid-date check does not mirror as `d is null ? null : d` — the correspondence invalid-date↔null is the exact semantic, and the nullable flow then compiles end-to-end",
    );
    // resolution probe — the coverage ledger must record the conversion,
    // never silently: parseInstantLiteral leaves the unresolved list
    const sym = cov!.coverage.symbols.find((s) => s.name === "parseInstantLiteral");
    assert.ok(sym, "parseInstantLiteral missing from the coverage ledger");
    assert.equal(
      sym!.status,
      "converted",
      `parseInstantLiteral still unresolved: ${sym!.detail}`,
    );
  });
});
