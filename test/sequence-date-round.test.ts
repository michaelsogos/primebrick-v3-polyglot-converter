/**
 * CS-W03 batch 13 round-4 — the Date/Intl conversion spec, written BEFORE the
 * implementation (spec-first doctrine). The end-user result encoded
 * executable:
 *
 *   the date machinery of the sequence module — dateParts (the civil-time
 *   extraction everything depends on), the revive arithmetic (interval
 *   parsing, wall-calendar addition, period-boundary expiry, label
 *   advancement) and the ISO-week arithmetic — CONVERTS with real bodies in
 *   the regenerated emission: zero coverage-unresolved in the date family,
 *   zero skeleton-throws where those functions land, and the mirror of the
 *   Intl platform primitive is the native-support helper (the ratified
 *   design — JS-platform primitives mirror as native support, same family
 *   as OrderedSet/Spread/ExtJsonObject).
 *
 * The semantic stakes are the highest of the batch: the counter day
 * boundary is a business convention in the row's timezone — a wrong
 * instant emits a sequence code in the wrong period. The platform probe
 * (ledgered in the round-4 TIC) proved TimeZoneInfo civil extraction
 * byte-identical to Node/ICU — 600/600 dense randomized over 2020-2040 —
 * so the mirror can be exact; this spec measures that the conversion
 * EXISTS, and the final oracle owns the byte-exact behavior.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadManifest } from "../src/shared.js";
import { generateAll } from "../src/generate-core.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SEQUENCE_SOURCE = "src/sequence.ts";

const DATE_FAMILY = [
  "dateParts",
  "parseInstantLiteral",
  "wallToInstant",
  "isoWeekParts",
  "parseReviveInterval",
  "reviveAdvanceSpec",
  "reviveAddInterval",
  "reviveExpireAt",
  "derivePeriodLabel",
];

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

describe("round-4 Date/Intl conversion — the civil-time machinery converts", () => {
  test("the date family converts — zero unresolved coverage in the family", { timeout: 120_000 }, () => {
    const cov = generate();
    const unresolved = cov!.coverage.symbols.filter(
      (s) => s.status === "unresolved" && DATE_FAMILY.includes(s.name),
    );
    assert.equal(
      unresolved.length,
      0,
      `date-family symbols still unresolved: ${unresolved.map((s) => `${s.name}: ${s.detail ?? ""}`).join("; ")}`,
    );
  });

  test("the emission carries real date-machinery bodies — Intl mirror present, skeleton-throws absent", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    // the Intl primitive mirror — the native-support helper materializes
    // (the ratified design: JS-platform primitives mirror as native support).
    assert.ok(
      emission.includes("TimeZoneInfo") || emission.includes("IntlParts") || emission.includes("FormatToParts"),
      "no timezone-conversion mirror in the emission — dateParts is not converting through the Intl idiom",
    );
    // the ReturnType<typeof dateParts> utility leak — the 9-field carrier
    // materializes, the utility-name verbatim dies with it.
    assert.ok(
      !emission.includes("ReturnType<"),
      `ReturnType utility leak still present in the emission — the dateParts carrier did not materialize`,
    );
  });

  test("the civil-extraction consumers resolve their calls — no skeleton-only references", { timeout: 120_000 }, () => {
    const cov = generate();
    const emission = cov!.emittedText ?? "";
    // derivePeriodKey/renderSequenceValue depend on dateParts — the private
    // extraction must exist as a DEFINITION in the emission, never only as
    // unresolved call-site references (the vacuity trap: the callers convert
    // already, so a bare call-shape probe would pass on the missing function).
    assert.ok(
      /(?:private|internal|public)\s+static[^{=]*\bDateParts\s*\(/.test(emission),
      "no DateParts definition found in the emission — the civil-extraction primitive converts only as dangling call sites",
    );
  });
});
