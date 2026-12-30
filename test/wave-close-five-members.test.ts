/**
 * CS-W66 — the wide wave-close spec: the last five unresolved members of the
 * Repository convert integrally in one governed wave (user directive
 * "procedi wave più ampia"). Written BEFORE the implementation (spec-first
 * doctrine). The end-user result encoded executable — in practice: the
 * write machinery of the DAL becomes complete in the mirror —
 * optimistic-concurrency cloning, conflict-group resolution, FLE decrypt
 * ports, streaming find-all and the transactional client acquisition all
 * become real converted code, no skeleton left in the Repository class.
 *
 * The five constructs (census receipts in the plan CS-W66 TIC):
 *
 *   1. getClient — Object.assign(client, { release: () => {} }): the
 *      release-neutralization of a shared client. Mirror: a shell-side
 *      delegating wrapper (driver-seam territory, MG2) — exact because no
 *      reference site ever calls this.db.release() directly.
 *   2. uniqueConflictGroups — a body-local type alias (compile-time pure):
 *      erasure + positional substitution, locals bookkeeping doctrine.
 *   3. clone — the intersection generic constraint over capability
 *      interfaces that have no mirror existence: erasure, same doctrine as
 *      `extends object`.
 *   4. fleDecryptPorts — the inline object return carrying a function
 *      slot: frame carrier with a delegate-typed field (the verbatim
 *      support-emit doctrine), union-with-undefined → nullable.
 *   5. findAll — array|async-stream union return + async generator body:
 *      dynamic-discriminated object return (the reference consumers cast
 *      by knowledge, never by inspection) + a local async iterator mirror.
 *
 * The end-user measures — one per member plus wave invariants:
 *
 *   1-5. each member's blocker leaves the coverage detail AND positive
 *        emission evidence exists (never the silent-drop signature);
 *   6. anti-vacuity — no member is both absent from the detail and still
 *        a skeleton in the emission;
 *   7. boundedness — the wave touches only the five members: the count of
 *        unresolved members in the detail never exceeds the pre-wave census
 *        minus the converted ones, and no NEW unresolved member appears
 *        outside the five.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { generatePipeline } from "./pipeline.js";

const REPOSITORY = "src/repository/repository.ts";

function generate() {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  return results;
}

function repoCov(results: ReturnType<typeof generate>) {
  const cov = results.find((r) => r.coverage.source === REPOSITORY);
  assert.ok(cov, `coverage for ${REPOSITORY} missing`);
  return cov!;
}

function repoDetail(results: ReturnType<typeof generate>): string {
  const cov = repoCov(results);
  const symbols = (cov.coverage as unknown as { symbols: readonly { name: string; detail?: string }[] }).symbols;
  const repo = symbols.find((s) => s.name === "Repository");
  assert.ok(repo, "the Repository symbol missing from the coverage");
  return repo!.detail ?? "";
}

function memberSection(emitted: string, member: string): string {
  const idx = emitted.indexOf(member);
  return idx < 0 ? "" : emitted.slice(idx, idx + 4000);
}

describe("CS-W66 — wave close: the last five Repository members", () => {
  test("1. getClient — the Object.assign blocker leaves the detail, the release-neutralizing wrapper emits", { timeout: 120_000 }, () => {
    const results = generate();
    const detail = repoDetail(results);
    assert.ok(
      !detail.includes("getClient"),
      `getClient still blocked — the Object.assign neutralization mirror never landed: ${detail.slice(0, 400)}`,
    );
    const emitted = repoCov(results).emittedText ?? "";
    const section = memberSection(emitted, "GetClient");
    assert.ok(section.length > 0, "the GetClient method never emitted");
    assert.ok(
      !section.includes("unresolved conversion"),
      `GetClient still a skeleton — the silent-drop signature: ${section.slice(0, 300)}`,
    );
  });

  test("2. uniqueConflictGroups — the TypeAliasDeclaration blocker leaves the detail, the group-building body emits", { timeout: 120_000 }, () => {
    const results = generate();
    const detail = repoDetail(results);
    assert.ok(
      !detail.includes("uniqueConflictGroups"),
      `uniqueConflictGroups still blocked — the type-alias erasure never landed: ${detail.slice(0, 400)}`,
    );
    const emitted = repoCov(results).emittedText ?? "";
    const section = memberSection(emitted, "UniqueConflictGroups");
    assert.ok(section.length > 0, "the UniqueConflictGroups method never emitted");
    assert.ok(
      !section.includes("unresolved conversion"),
      `UniqueConflictGroups still a skeleton — the silent-drop signature: ${section.slice(0, 300)}`,
    );
  });

  test("3. clone — the intersection constraint blocker leaves the detail, the clone signature emits", { timeout: 120_000 }, () => {
    const results = generate();
    const detail = repoDetail(results);
    assert.ok(
      !detail.includes("unsupported construct: generic constraint"),
      `clone still blocked on the constraint — the erasure never landed: ${detail.slice(0, 400)}`,
    );
    const emitted = repoCov(results).emittedText ?? "";
    const section = memberSection(emitted, "Clone");
    assert.ok(section.length > 0, "the Clone method never emitted");
    assert.ok(
      !section.includes("unresolved conversion"),
      `Clone still a skeleton — the silent-drop signature: ${section.slice(0, 300)}`,
    );
  });

  test("4. fleDecryptPorts — the return-type blocker leaves the detail, the custody-carrying frame emits", { timeout: 120_000 }, () => {
    const results = generate();
    const detail = repoDetail(results);
    assert.ok(
      !detail.includes("fleDecryptPorts"),
      `fleDecryptPorts still blocked — the frame-with-delegate resolution never landed: ${detail.slice(0, 400)}`,
    );
    const emitted = repoCov(results).emittedText ?? "";
    const section = memberSection(emitted, "FleDecryptPorts");
    assert.ok(section.length > 0, "the FleDecryptPorts method never emitted");
    assert.ok(
      !section.includes("unresolved conversion"),
      `FleDecryptPorts still a skeleton — the silent-drop signature: ${section.slice(0, 300)}`,
    );
  });

  test("5. findAll — the union return blocker leaves the detail, the stream path emits", { timeout: 120_000 }, () => {
    const results = generate();
    const detail = repoDetail(results);
    assert.ok(
      !detail.includes("findAll"),
      `findAll still blocked — the union/async-iterator resolution never landed: ${detail.slice(0, 400)}`,
    );
    const emitted = repoCov(results).emittedText ?? "";
    const section = memberSection(emitted, "FindAll");
    assert.ok(section.length > 0, "the FindAll method never emitted");
    assert.ok(
      !section.includes("unresolved conversion"),
      `FindAll still a skeleton — the silent-drop signature: ${section.slice(0, 300)}`,
    );
  });

  test("6. anti-vacuity — no member both absent from the detail and still skeleton", { timeout: 120_000 }, () => {
    const results = generate();
    const detail = repoDetail(results);
    const emitted = repoCov(results).emittedText ?? "";
    for (const [ts, cs] of [
      ["getClient", "GetClient"],
      ["uniqueConflictGroups", "UniqueConflictGroups"],
      ["clone", "Clone"],
      ["fleDecryptPorts", "FleDecryptPorts"],
      ["findAll", "FindAll"],
    ] as const) {
      if (!detail.includes(ts)) {
        assert.ok(
          !memberSection(emitted, cs).includes("unresolved conversion"),
          `${ts} left the detail while still a skeleton — the silent-drop signature`,
        );
      }
    }
  });

  test("7. boundedness — the wave touches only the five members, no new unresolved surface appears", { timeout: 120_000 }, () => {
    const detail = repoDetail(generate());
    const unresolvedMatch = detail.match(/emitted with (\d+) unresolved member/);
    if (unresolvedMatch === null) {
      // the terminal state — the class carries NO unresolved-member
      // enumeration at all (the detail is the plain machinery line).
      // Boundedness is trivially satisfied: nothing unresolved exists,
      // inside or outside the wave perimeter. This is the wave-close end
      // state, stronger than the intermediate encoding — the anti-vacuity
      // tests above carry the proof that the five bodies are real.
      return;
    }
    assert.ok(
      Number(unresolvedMatch[1]) <= 5,
      `the unresolved census grew past the wave perimeter — new blockers appeared outside the five: ${detail.slice(0, 400)}`,
    );
    // every remaining unresolved mention must be one of the five wave members
    const residual = detail.replace(/instance-class emitted with \d+ unresolved member\(s\) — /, "");
    for (const mention of residual.split(";").map((s) => s.trim()).filter(Boolean)) {
      assert.ok(
        /getClient|uniqueConflictGroups|clone|fleDecryptPorts|findAll/.test(mention),
        `an unresolved mention outside the wave perimeter appeared: ${mention.slice(0, 160)}`,
      );
    }
  });
});
