import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

// wave-2u oracles — byte-explicit assertions (the apostrophe/backslash escaping
// maze cost oracle corrections in-wave: String.fromCharCode never lies).
const APOSTROPHE_CHARLIT = String.fromCharCode(39, 92, 39, 39); // the C# char literal of an apostrophe
const APOS_IN_DQUOTE = String.fromCharCode(34, 39, 34); // the string literal "'" — the error shape

test("CS-W68 wave-2u — char-literal equality, truthiness-bool coercion, comparator sign mirror", { timeout: 240_000 }, async (t) => {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const normalize = results.find((r) => r.coverage.source === "src/schema-diff/schema-type-normalize.ts")!.emittedText ?? "";
  const repoText = results.find((r) => r.coverage.source === "src/repository/repository.ts")!.emittedText ?? "";
  const ramIndex = results.find((r) => r.coverage.source === "src/query/ram-index.ts")!.emittedText ?? "";

  await t.test("F-A. the for-of-over-string variable compares as char — the compile-error family mirror", () => {
    // `for (const c of inner)` — the reference quote/paren scanner: the mirror's
    // foreach-over-string yields char by C# construction, so the equality against
    // the apostrophe literal must be char equality (the CS0019 x6 family).
    const sample = normalize.split("\n").filter((l) => l.includes("c ==")).slice(0, 1).join("").slice(0, 160);
    assert.ok(
      normalize.includes("c == " + APOSTROPHE_CHARLIT),
      `the for-of char equality never materializes — emission: ${sample}`,
    );
  });

  await t.test("F-B. the for-of variable never compares against a STRING literal — the error shape is dead", () => {
    // the compile-error shape was `c == "'"` — char variable vs string literal.
    // The plain-declaration scanner local `ch` legitimately compares as string
    // (the mirror's Substring emission types it string — string==string compiles):
    // never part of the error family, never asserted dead here.
    const surviving = normalize.split("\n").filter((l) => l.includes("c == " + APOS_IN_DQUOTE));
    assert.equal(surviving.length, 0, `char-vs-string comparisons survive: ${surviving.slice(0, 1).join("").slice(0, 160)}`);
  });

  await t.test("F-C. mirror-nullable boolean operands in boolean position carry the coercion", () => {
    assert.ok(
      repoText.includes("usePostgresIdentity is true"),
      `the truthiness coercion never materializes — emission: ${repoText.split("\n").filter((l) => l.includes("usePostgresIdentity")).slice(0, 1).join("").slice(0, 190)}`,
    );
  });

  await t.test("F-D. sort comparator subtraction bodies carry the sign mirror", () => {
    assert.ok(
      ramIndex.includes("Math.Sign(") || repoText.includes("Math.Sign("),
      "the comparator sign mirror never materializes — subtraction bodies still return double into Comparison<T>",
    );
  });
});
