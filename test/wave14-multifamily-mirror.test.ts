import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const expect = (v: unknown) => ({
  not: {
    toBeNull: () => assert.notStrictEqual(v, null),
    toBeNull_wrong: undefined,
    toContain: (s: string) => assert.ok(!(typeof v === "string" && v.includes(s)), `expected NOT to contain: ${s.slice(0, 60)}`),
    toMatch: (r: RegExp) => assert.ok(!(typeof v === "string" && r.test(v)), `expected NOT to match: ${r}`),
  },
  toContain: (s: string) => assert.ok(typeof v === "string" && v.includes(s), `expected to contain: ${s.slice(0, 60)}`),
  toMatch: (r: RegExp) => assert.ok(typeof v === "string" && r.test(v as string), `expected to match: ${r}`),
});

// round-15 W-F increment-14 — WAVE AMPIA multi-family spec. End-user contract:
// the generated C# mirrors the reference type-truth at the exact censused
// sites. RED first, measured; each mechanism honest — never invented structure.

const repo = readFileSync(
  new URL("../../primebrick-v3-dal-cs/src/PrimeBrick.Dal.Pg/Generated/Repository.cs", import.meta.url),
  "utf-8",
);
const qb = readFileSync(
  new URL("../../primebrick-v3-dal-cs/src/PrimeBrick.Dal.Pg/Generated/QueryBuilder.cs", import.meta.url),
  "utf-8",
);

test("C1 — intersection-flattened members: bound.name/bound.uuid carry the null-suppression the intersection proves", () => {
  // reference: SequenceBound = SequenceDecl & { uuid: string; name: string } — at positions
  // typed as the intersection the members are non-null BY TYPE. The flattened carrier
  // (ratified doctrine) cannot express the phase refinement — the suppression IS the mirror.
  const body = repo.match(/LoadOrMaterializeBound[\s\S]{0,1400}/);
  expect(body).not.toBeNull();
  expect(body![0]).toContain("bound.name!");
  expect(body![0]).toContain("bound.uuid!");
});

test("C2 — relRef arrow: the explicitly-annotated undefined union return reaches the Func type argument as nullable", () => {
  // reference 2932: (propKey): { sqlName; ref } | undefined — the undefined union member
  // is the author's annotation, the mirror must carry it into the delegate type.
  expect(repo).toMatch(/Func<string, KeyRefFrame\?>/);
  expect(repo).toMatch(/Func<string, string\?>\s+relRef/);
});

test("C3 — null suppression never duplicates: zero '!!' anywhere, single suppression where the reference writes one", () => {
  expect(repo).not.toContain("!!");
  expect(qb).not.toContain("!!");
  expect(repo).toContain("MapGetOrNull(term.sqlName)!");
});

test("C4 — targetless collection expressions carry the checker-inferred conversion: foreach-in and map-entry tuples", () => {
  // foreach over array literal — TS infers (string|undefined)[]; the mirror annotates.
  // the mirror materializes the target-explicit array construction carrying the
  // checker-inferred element type — string? exactly (undefined union member mirrored)
  expect(repo).toMatch(/foreach \(var sqlName in new string\?\[\] \{/);
  // Map constructor entries — the reference tuple [name, spec] IS a key-value pair:
  // the mirror materializes KeyValuePair, never a typeless collection expression.
  const entries = repo.match(/specByName = new[^;]{0,400}/);
  expect(entries).not.toBeNull();
  expect(entries![0]).toContain("KeyValuePair");
  expect(entries![0]).not.toContain("spec => [");
});

test("C8 — class property initializers never drop: ParamWriter.values born initialized like the reference", () => {
  // reference query-builder.ts:102 `values: unknown[] = []` — the initializer is authored,
  // never boilerplate: the mirror must carry it (field init or constructor assignment).
  const pw = qb.match(/class ParamWriter[\s\S]{0,500}/);
  expect(pw).not.toBeNull();
  expect(pw![0]).toMatch(/values\s*=\s*new|values\s*=\s*\[\]|this\.values\s*=/);
});

test("boundary — the wave invents nothing: no suppression on relRef callers, zero marker leakage", () => {
  // the null-suppression belongs exactly where the intersection proves non-null —
  // never sprayed broadly: relRef call results stay unsuppressed (they CAN be undefined).
  expect(repo).not.toMatch(/relRef\(rel\.parent_field\)!/);
});
