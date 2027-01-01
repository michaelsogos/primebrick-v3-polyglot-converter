import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";

test("CS-W68 wave-2s widening — outer as-casts to type-param arrays never theater-drop", { timeout: 240_000 }, async (t) => {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const repoText = results.find((r) => r.coverage.source === REPOSITORY)!.emittedText ?? "";
  assert.ok(repoText.length > 0, "the emission exists");

  await t.test("F-D. the TResult-array assertion materializes the element-wise conversion — theater-drop is dead for list targets", () => {
    assert.ok(
      repoText.includes("Cast<TResult>"),
      "the type-param element-wise conversion never materializes — the outer as TResult[] still theater-drops",
    );
  });
});
