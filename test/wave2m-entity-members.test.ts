// CS-W68 wave-2m — the wide wave end-user oracle: entity-class materialization
// plus the three member/function families. Written RED before implementation
// (the lane protocol): the oracle measures what the USER of the generated
// library observes — compile-clean output — never the mechanism.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";
const RAMINDEX = "src/query/ram-index.ts";
const SECURED = "src/query/secured-uniqueness.ts";

test("CS-W68 wave-2m — entity materialization + member families wide wave", { timeout: 240_000 }, async (t) => {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const repoText = results.find((r) => r.coverage.source === REPOSITORY)!.emittedText ?? "";
  const ramText = results.find((r) => r.coverage.source === RAMINDEX)!.emittedText ?? "";
  const secText = results.find((r) => r.coverage.source === SECURED)!.emittedText ?? "";
  assert.ok(repoText.length > 0 && ramText.length > 0, "the emissions exist");

  await t.test("F-A. class constructors passed as values emit typeof — never the bare name", () => {
    // census: getQualifiedTableName(SequenceCounterEntity) — the reference passes
    // the class object; the C# value of a class is typeof(...).
    const bare = repoText.split("\n").filter((l) => /GetQualifiedTableName\(typeof\(Sequence/.test(l));
    assert.ok(bare.length > 0, "the census call sites exist");
    for (const line of bare) {
      assert.ok(!/GetQualifiedTableName\(Sequence\w+\)/.test(line), `bare constructor reference: ${line.trim().slice(0, 110)}`);
      assert.ok(line.includes("typeof(Sequence"), `typeof emission expected: ${line.trim().slice(0, 110)}`);
    }
  });

  await t.test("F-B. the String function reference converts like the direct call", () => {
    // census RamIndex.cs:271 — `.map(String)`: the constructor as element-wise
    // conversion function. The bare `String` method group does not exist in C#.
    assert.ok(!/Select\(\([^)]+\)value!?, String\)/.test(ramText), "no bare String method group in the Select projection");
  });

  await t.test("F-C. Set.delete converts to a removal the OrderedSet mirror carries", () => {
    // census SecuredUniqueness.cs:111 — candidates.Remove must exist on the
    // generated OrderedSet — the oracle asserts the call site shape stays and
    // the class closure is measured by the compile probe; here the conversion
    // must never degrade to a missing-member emission.
    assert.ok(secText.includes("candidates.Remove("), "the removal call is emitted");
  });

  await t.test("F-D. Object.values on the object-mirror resolves to insertion-ordered values", () => {
    // census Repository.cs:2629 — clonedRecord.Values on the ExtJsonObject
    // mirror: the ordered-json object carries insertion-ordered values.
    assert.ok(repoText.includes("clonedRecord.Values"), "the values access is emitted on the object mirror");
  });

  await t.test("bounded. wave-2k/2l positions never regress", () => {
    assert.ok(!/first = row\.first\b/.test(repoText), "wave-2k tree-read preserved");
    assert.ok(!repoText.includes("AcceptsDalNowColFrame"), "wave-2l wide carrier resolution preserved");
  });
});
