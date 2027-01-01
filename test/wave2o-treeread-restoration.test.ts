// CS-W68 wave-2o — tree-read typed restoration from the declared property type.
// Written RED before implementation (lane protocol): the oracle measures what
// the generated-library compile consumes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";

test("CS-W68 wave-2o — tree-read declared-type restoration wide wave", { timeout: 240_000 }, async (t) => {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const repoText = results.find((r) => r.coverage.source === REPOSITORY)!.emittedText ?? "";
  assert.ok(repoText.length > 0, "the emission exists");

  await t.test("F-A. the splits base read carries the declared-type restoration", () => {
    // census: splits.map((x) => x.base) — x is the structural split object,
    // the `base` property declares Record<string, unknown> → ExtJsonObject.
    // The mirror GetOrNull must carry the typed restore or the Select result
    // collapses to IEnumerable<object?> and generic inference dies cascading.
    const lines = repoText.split("\n").filter((l) => l.includes("GetOrNull(\"base\")"));
    assert.ok(lines.length >= 1, "the base read exists");
    assert.ok(
      lines.some((l) => /\(global::PrimeBrick\.Core\.ExtJsonObject\?\)\s*\(?.*GetOrNull\("base"\)/.test(l) || /\(global::PrimeBrick\.Core\.ExtJsonObject\?\)\s*\(/.test(l)),
      `no typed restoration on the base read: ${(lines[0] ?? "").trim().slice(0, 160)}`,
    );
  });

  await t.test("F-B. the restored reads feed typed collections — no raw object? list flows into AddMany", () => {
    // the end-user shape: the AddMany argument chain restores element types,
    // so the call is no longer a List<object?> → List<ExtJsonObject> violation.
    // wave-2x evolution — the operands carry the authorial-assertion forgiveness
    // (`entity as never` verbatim in the reference, repository.ts:4676) — the filter
    // is shape-tolerant on the operand spelling, the INVARIANT never moves: the
    // element restoration must sit inside the splits Select chain either way.
    const addManyLines = repoText.split("\n").filter((l) => /this\.AddMany\(entity!?,/.test(l) && l.includes("Select(splits"));
    assert.ok(addManyLines.length >= 1, "the splits-driven AddMany call exists");
    assert.ok(
      addManyLines.every((l) => l.includes("ExtJsonObject?)") ),
      `the AddMany splits argument does not carry the element restoration: ${(addManyLines[0] ?? "").trim().slice(0, 160)}`,
    );
  });

  await t.test("F-C. the spread-only tree copies materialize as trees, never naked dictionaries", () => {
    // census: `const rec = { ...(row as Record<string, unknown>) }` — the
    // spread copy of a tree-shaped record IS a tree by the record-fold
    // doctrine. The naked-dictionary copy constructor was the converter-
    // internal incoherence behind the updateMany/insertMany splits cascades.
    const dictCopyLines = repoText.split("\n").filter((l) => l.includes("new global::System.Collections.Generic.Dictionary<string, object?>((global::PrimeBrick.Core.ExtJsonObject)row"));
    assert.equal(dictCopyLines.length, 0, `naked-dictionary tree copies survive: ${(dictCopyLines[0] ?? "").trim().slice(0, 140)}`);
    const treeCopyLines = repoText.split("\n").filter((l) => l.includes("Spread.TreeCopy("));
    assert.ok(treeCopyLines.length >= 2, `the splits cascades copy as trees (insert+update): found ${treeCopyLines.length}`);
  });

  await t.test("bounded. wave-2n/m positions never regress", () => {
    assert.ok(repoText.includes("RepositoryOps.NoopLogger"), "wave-2n noop singleton preserved");
    assert.ok(repoText.includes("string? alias = null"), "wave-2n optional default preserved");
    assert.ok(repoText.includes("GetQualifiedTableName(typeof(Sequence"), "wave-2m typeof emission preserved");
  });
});
