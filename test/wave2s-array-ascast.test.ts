import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";

test("CS-W68 wave-2s — authorial array as-casts emit element-wise conversion, never invariant-list direct casts", { timeout: 240_000 }, async (t) => {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const repoText = results.find((r) => r.coverage.source === REPOSITORY)!.emittedText ?? "";
  assert.ok(repoText.length > 0, "the emission exists");

  await t.test("F-A. no direct cast to List<...> survives on rows assertions — List invariance makes them uncompilable", () => {
    const directCasts = repoText.split("\n").filter((l) => /\(global::System\.Collections\.Generic\.List<[^)]+\>\)\(/.test(l) || /\(global::System\.Collections\.Generic\.List<[^)]+\>\)\(r\.rows/.test(l));
    assert.equal(directCasts.length, 0, `direct list casts survive: ${(directCasts[0] ?? "").trim().slice(0, 120)}`);
  });

  await t.test("F-B. the rows assertion emits the element-wise idiom — Cast element type then ToList", () => {
    const idioms = repoText.split("\n").filter((l) => l.includes("Enumerable") && l.includes("Cast<") && l.includes("rows"));
    assert.ok(idioms.length >= 2, `fewer than 2 element-wise rows conversions: ${idioms.length}`);
  });

  await t.test("F-C. the asserted element type is the mirror of the authorial claim — ExtJsonObject for Record<string,unknown>", () => {
    assert.ok(
      repoText.includes("Cast<global::PrimeBrick.Core.ExtJsonObject>"),
      "the Cast never carries the asserted element type ExtJsonObject",
    );
  });
});
