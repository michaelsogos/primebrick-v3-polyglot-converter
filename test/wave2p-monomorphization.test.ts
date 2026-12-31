import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const FIELD_WRITE_PATH = "src/crypto/field-write-path.ts";
const REPOSITORY = "src/repository/repository.ts";

test("CS-W68 wave-2p — measured monomorphization of Record<string, TParam> wide wave", { timeout: 240_000 }, async (t) => {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const fwpText = results.find((r) => r.coverage.source === FIELD_WRITE_PATH)!.emittedText ?? "";
  const repoText = results.find((r) => r.coverage.source === REPOSITORY)!.emittedText ?? "";
  assert.ok(fwpText.length > 0, "the field-write-path emission exists");

  await t.test("F-A. the signature monomorphizes — measured unique instantiation, never the tree collapse", () => {
    const sigLines = fwpText.split("\n").filter((l) => l.includes("PartitionSecuredKeys(") && l.includes("public static"));
    assert.equal(sigLines.length, 1, "exactly one signature");
    assert.ok(
      sigLines[0]!.includes("global::System.Collections.Generic.Dictionary<string, EntityPersistenceColumnMeta> columns"),
      `the columns param is not the measured monomorphized dictionary: ${sigLines[0]!.trim().slice(0, 180)}`,
    );
    assert.ok(!sigLines[0]!.includes("ExtJsonObject columns"), "the tree collapse survives in the signature");
  });

  await t.test("F-B. the body member accesses are typed — the tree-read machinery dies on the monomorphized param", () => {
    const shapeReads = fwpText.split("\n").filter((l) => l.includes("ShapeRead.MemberOrNull(columns"));
    assert.equal(shapeReads.length, 0, `shape-read reflection survives on the monomorphized param: ${(shapeReads[0] ?? "").trim().slice(0, 140)}`);
    const typedAccess = fwpText.split("\n").filter((l) => l.includes("columns.MapGetOrNull(sqlName)") && l.includes(".fieldSecured"));
    assert.ok(typedAccess.length >= 1, "the typed compile-enforced fieldSecured access missing");
  });

  await t.test("F-C. the call sites pass meta.columns verbatim — same mirror type, zero adaptation", () => {
    const callLines = repoText.split("\n").filter((l) => l.includes("PartitionSecuredKeys(") && !l.includes("public static"));
    assert.ok(callLines.length >= 3, `fewer than 3 call sites: ${callLines.length}`);
    assert.ok(
      callLines.every((l) => /PartitionSecuredKeys\(meta\.columns,/.test(l)),
      `a call site does not pass meta.columns verbatim as the first argument: ${(callLines.find((l) => !/PartitionSecuredKeys\(meta\.columns,/.test(l)) ?? "").trim().slice(0, 140)}`,
    );
  });
});
