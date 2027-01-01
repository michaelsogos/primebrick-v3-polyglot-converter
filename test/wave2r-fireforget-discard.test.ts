import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";

test("CS-W68 wave-2r — fire-and-forget audit writes emit the C# discard idiom", { timeout: 240_000 }, async (t) => {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const repoText = results.find((r) => r.coverage.source === REPOSITORY)!.emittedText ?? "";
  assert.ok(repoText.length > 0, "the emission exists");

  await t.test("F-A. every writeAudit continuation statement opens with the discard — intentional non-observation declared", () => {
    const stmts = repoText.split("\n").filter((l) => l.includes(".writeAudit(") && l.includes("ContinueWith"));
    assert.ok(stmts.length >= 3, `fewer than 3 writeAudit continuation statements: ${stmts.length}`);
    assert.ok(
      stmts.every((l) => l.trimStart().startsWith("_ = ")),
      `a writeAudit continuation lacks the discard: ${(stmts.find((l) => !l.trimStart().startsWith("_ = ")) ?? "").trim().slice(0, 120)}`,
    );
  });

  await t.test("F-B. the fault observation is preserved — OnlyOnFaulted with the error log survives the discard", () => {
    const stmts = repoText.split("\n").filter((l) => l.includes(".writeAudit(") && l.includes("ContinueWith"));
    assert.ok(
      stmts.every((l) => l.includes("OnlyOnFaulted") && l.includes("DAL Audit Error")),
      "the fault-observation continuation degraded — the discard swallowed the error channel",
    );
  });
});
