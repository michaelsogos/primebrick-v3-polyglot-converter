// CS-W68 wave-2k — the member-access tree-read wide wave end-user oracle.
// Written RED before the implementation (the lane protocol): the oracle
// measures what the USER of the generated library observes — compile-clean
// access on object-mirrored receivers — never the mechanism. Pipeline-direct
// measurement (the wave-2i/2j doctrine): in-memory, geometry-independent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";

test("CS-W68 wave-2k — member-access tree-read wide wave", { timeout: 240_000 }, async (t) => {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const repoText = results.find((r) => r.coverage.source === REPOSITORY)!.emittedText ?? "";
  assert.ok(repoText.length > 0, "the repository emission exists");

  await t.test("F-A. row member access on object-mirrored rows tree-reads — never direct on object", () => {
    // census Repository.cs:699 — the reference rows are typed by the query
    // generic `{first,last}` which evaporates in the mirror: row is object.
    // The broken emission was the direct member access.
    assert.ok(!/first = row\.first\b/.test(repoText), "no direct row.first on the object-mirrored row");
    assert.ok(!/last = row\.last\b/.test(repoText), "no direct row.last on the object-mirrored row");
    // anti-vacuity: the tree-read conversion IS present for these members
    assert.ok(repoText.includes('GetOrNull("first")'), "the first member tree-reads");
    assert.ok(repoText.includes('GetOrNull("last")'), "the last member tree-reads");
  });

  await t.test("F-B. rows-element access tree-reads — exists / _total_records / uuid", () => {
    // census :568 — rows[0]?.exists; :655 — rows[0]?._total_records;
    // :766 — r => r.uuid over switched.rows. All object-mirrored.
    assert.ok(!/\?\._total_records\b/.test(repoText.split("\n").filter((l) => l.includes("rows[0]")).join("\n")), "no direct rows[0]?._total_records");
    assert.ok(!/r => r\.uuid\b/.test(repoText), "no direct r.uuid lambda over the rows");
    assert.ok(repoText.includes('GetOrNull("_total_records")'), "the _total_records member tree-reads");
  });

  await t.test("F-C. collapsed-union member access tree-reads — s.at on the object mirror", () => {
    // census :1129 — s is the string|shape collapsed union mirroring object;
    // the null-check `s.at != null` and the parse both broke. The tree-read
    // null-check is the honest mirror (wave-2j keyof doctrine, same receiver).
    assert.ok(!/\bs\.at != null/.test(repoText), "no direct s.at null-check on the collapsed receiver");
  });

  await t.test("bounded. typed-carrier member access stays direct — the wave-2j positions never regress", () => {
    assert.ok(/=> spec\.sez\b/.test(repoText), "direct spec.sez member access preserved on the typed carrier");
    // BCL member access stays direct — Count/Length are mirror-surface truth
    assert.ok(/\.Count\b/.test(repoText), "BCL Count access preserved");
  });
});
