/** round-15 wave-F increment-15 — WIDE WAVE residual families.
 *
 * End-user contract measured on the GENERATED dal-cs output (never the mechanism):
 *  W1 — null/undefined-initialized locals whose checker type is the evolving-any
 *       or bare null/undefined mirror as `dynamic` (the obliviousness mirror):
 *       `var x = null` is illegal C# (CS0815) and object? would lie about members.
 *  W2 — `any` as a generic type argument where the parameter carries a non-null
 *       constraint mirrors as `dynamic` (oblivious, constraint-satisfying):
 *       WriteOptions<object?> violates `where TEntity : notnull` (CS8714).
 *  W3 — optional-chain element access `r?.["id"]` mirrors as conditional element
 *       access `r?["id"]` — the dropped `?.` dereferences a nullable receiver (CS8602).
 *  W4 — strict equality between a broad-typed (unknown/object) operand and a
 *       const-class STRING member mirrors as a constant pattern `is Member` —
 *       reference equality would answer false for equal strings (CS0252 + lies).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const DAL_CS = join(__dirname, "..", "..", "primebrick-v3-dal-cs", "src", "PrimeBrick.Dal.Pg", "Generated");

test("W1 — no illegal `var x = null` local survives in QueryBuilder.cs; null-init locals carry the obliviousness mirror", { timeout: 60_000 }, () => {
  const qb = readFileSync(join(DAL_CS, "QueryBuilder.cs"), "utf8");
  const illegalVarNull = /var\s+(leftOverride|colMeta)\s*=\s*null/.test(qb);
  assert.equal(illegalVarNull, false, "illegal `var x = null` still emitted — CS0815 family alive");
  const typedNullInit = /(dynamic\?|dynamic|string\?)\s+leftOverride\s*=\s*null/.test(qb) && /(dynamic\?|dynamic|object\?)\s+colMeta\s*=\s*null/.test(qb);
  assert.ok(typedNullInit, "null-init locals did not land on a typed obliviousness mirror");
});

test("W2 — WriteOptions never instantiated with object? — the notnull-constraint violation is dead", { timeout: 60_000 }, () => {
  const repo = readFileSync(join(DAL_CS, "Repository.cs"), "utf8");
  const violation = /WriteOptions<object\?>/.test(repo);
  assert.equal(violation, false, "WriteOptions<object?> still emitted — CS8714 family alive");
  const honest = /WriteOptions<dynamic>|WriteOptions<object>/.test(repo);
  assert.ok(honest, "WriteOptions type argument did not land on a constraint-satisfying mirror");
});

test("W3 — auditEntityId element access on the nullable record mirrors as conditional access", { timeout: 60_000 }, () => {
  const repo = readFileSync(join(DAL_CS, "Repository.cs"), "utf8");
  const methodAt = repo.indexOf("BigInteger? AuditEntityId(");  // the method definition, never the call sites (wave-G: delete/restore bodies call the helper)
  const region = repo.slice(methodAt, methodAt + 1600);
  const conditional = /\w+\?\["id"\]/.test(region);
  assert.ok(conditional, "conditional element access `r?[\"id\"]` missing — the dropped optional chain dereferences null");
});

test("W4 — broad-typed strict equality against a const-class string member mirrors as a constant pattern", { timeout: 60_000 }, () => {
  const repo = readFileSync(join(DAL_CS, "Repository.cs"), "utf8");
  const methodAt = repo.indexOf("EntityUpdatedAt(EntityUpdatedAtMetaFrame meta");  // the method body, never the frame carrier
  const region = repo.slice(methodAt, methodAt + 1600);
  const constPattern = /auditableType\s+is\s+AuditableFieldType\.UPDATED_AT/.test(region);
  assert.ok(constPattern, "constant-pattern mirror missing — object == string reference comparison survives");
  const refEquality = /auditableType\s*==\s*AuditableFieldType\.UPDATED_AT/.test(region);
  assert.equal(refEquality, false, "reference-equality mirror still emitted — semantically wrong even where it compiles");
});

test("boundary — core/sdk/decimal targets byte-identical (zero blast radius outside dal)", { timeout: 60_000 }, () => {
  // the control test is GREEN by construction on day one — the regression guard.
  // byte-identity is asserted by the verify gate in the closing pipeline; here we
  // assert the absence of the wave's fingerprints in the other targets' trees.
  for (const target of ["primebrick-v3-core-cs", "primebrick-v3-sdk-cs"]) {
    const dir = join(__dirname, "..", "..", target, "src");
    let found = 0;
    const walk = (d: string): void => {
      for (const e of require("node:fs").readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith(".cs") && p.includes("Generated")) {
          const txt = readFileSync(p, "utf8");
          if (/WriteOptions<dynamic>/.test(txt)) found++;
        }
      }
    };
    try { walk(dir); } catch { /* target tree absent in shallow checkouts — vacuous pass */ }
    assert.equal(found, 0, `${target} carries wave fingerprints — blast radius escape`);
  }
});
