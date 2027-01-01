import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";

test("CS-W68 wave-2t — rest-parameter call sites marshal positional args into a collection", { timeout: 240_000 }, async (t) => {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const repoText = results.find((r) => r.coverage.source === REPOSITORY)!.emittedText ?? "";
  assert.ok(repoText.length > 0, "the emission exists");

  await t.test("F-A. single-arg rest call marshals into a one-element collection expression", () => {
    assert.ok(
      repoText.includes("AuditEntityId([insertedRecord])") || repoText.includes("AuditEntityId([ insertedRecord"),
      `the bare-arg rest call passes the record naked — the marshalling never materializes.\n` +
      `emission sample: ${repoText.split("\n").filter((l) => l.includes("AuditEntityId(") && !l.includes("static")).slice(0, 2).join(" | ").slice(0, 220)}`,
    );
  });

  await t.test("F-B. two-arg rest call marshals both positions into one collection expression", () => {
    assert.ok(
      /AuditEntityId\(\[\s*updated\s*,\s*oldRecord\s*\]\)/.test(repoText),
      `the two-arg rest call never collects — emission: ${repoText.split("\n").filter((l) => l.includes("AuditEntityId(updated") || l.includes("AuditEntityId([updated") || l.includes("AuditEntityId([ updated")).slice(0, 1).join("").slice(0, 200)}`,
    );
  });

  await t.test("F-C. no bare rest call survives — zero naked-argument positions", () => {
    const naked = repoText.split("\n").filter((l) =>
      /AuditEntityId\((?!\[|\s*\[)\w/.test(l) && !l.includes("static") && !l.includes("List<"),
    );
    assert.equal(naked.length, 0, `naked rest calls survive: ${naked.slice(0, 2).join(" | ").slice(0, 200)}`);
  });
});
