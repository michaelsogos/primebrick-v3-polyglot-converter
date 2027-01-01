import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";

test("CS-W68 wave-2q — concrete width-subsumption of narrow meta-columns views wide wave", { timeout: 240_000 }, async (t) => {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const repoText = results.find((r) => r.coverage.source === REPOSITORY)!.emittedText ?? "";
  assert.ok(repoText.length > 0, "the emission exists");

  await t.test("F-A. the narrow columns-value frame never materializes — positions resolve to the wide carrier", () => {
    assert.ok(
      !repoText.includes("class EntityUpdatedAtMetaColumnsFrame"),
      "the narrow frame class EntityUpdatedAtMetaColumnsFrame still materializes",
    );
  });

  await t.test("F-B. the meta-frame columns member is the wide dictionary — the assignment type-matches", () => {
    const memberLines = repoText.split("\n").filter((l) => l.includes("Dictionary<string,") && l.includes("columns = null!") && l.includes("EntityPersistenceColumnMeta"));
    assert.ok(memberLines.length >= 1, "no Dictionary<string, EntityPersistenceColumnMeta> columns member exists anywhere");
    const narrowMembers = repoText.split("\n").filter((l) => l.includes("EntityUpdatedAtMetaColumnsFrame"));
    assert.equal(narrowMembers.length, 0, `narrow frame references survive: ${(narrowMembers[0] ?? "").trim().slice(0, 120)}`);
  });

  await t.test("F-C. the call-site wrapping passes meta.columns unwrapped — same mirror type end to end", () => {
    const calls = repoText.split("\n").filter((l) => l.includes("EntityUpdatedAt(") && !l.includes("public static") && !l.includes("internal static"));
    assert.ok(calls.length >= 2, `fewer than 2 call sites: ${calls.length}`);
    assert.ok(
      calls.every((l) => l.includes("columns = meta.columns")),
      `a call site does not assign meta.columns: ${(calls.find((l) => !l.includes("columns = meta.columns")) ?? "").trim().slice(0, 140)}`,
    );
  });
});
