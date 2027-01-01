/**
 * CS-W03 batch 13 round-15 wave-F increment-9 — the structural-shape
 * survival spec, written BEFORE the implementation (spec-first doctrine).
 * The end-user result encoded executable — the three roots of the CS1503
 * census decomposition, measured in the increment-9 TIC:
 *
 *   (a) ALIAS/FRAME UNIFICATION — FieldRef<TEntity,K> in dsl.ts:44 IS the
 *       transparent alias of the shape `{ entity: EntityClass; key: K }`;
 *       the inline param shape of fleIsSecuredRef (query-builder.ts:38) is
 *       structurally the same type in TypeScript. The converter minted a
 *       second nominal class (FleIsSecuredRefRefFrame) and C# nominal typing
 *       rejects every cross-assignment — QueryBuilder.cs:261/916 measured.
 *       The mirror: the inline shape resolves to the EXISTING alias carrier,
 *       never a fresh frame — the transparency of TS type aliases is the
 *       semantics being mirrored.
 *   (b) FLATTENED-CARRIER MEMBER TYPING — union-case members referencing
 *       generic aliases evaporate: FilterExpr.left (declared FieldRef<any,
 *       any> in dsl.ts) flattens to object?, and GroupByOperand inlines the
 *       FieldRef case with the bare K type parameter meaningless outside its
 *       generic context. The mirror resolves the generic application with
 *       string-constraint-aware instantiation (the ratified W-F doctrine:
 *       keys are always strings at runtime). The reference `as` casts at the
 *       consumption sites are pure compile-time theater even in the mirror —
 *       the flattened carrier already IS the runtime object, so typed
 *       members make the accesses compile with zero casts, exactly.
 *   (c) NESTED-RECORD SHAPES — repository.ts:215 types `meta.columns` as
 *       Record<string, { auditableType?: unknown; sqlName: string }>; the
 *       scan recursion (generate-core.ts:497-513) never visits type-reference
 *       arguments, so the value shape evaporates to object and col.sqlName
 *       tree-probes. The mirror: the nested literal registers a carrier and
 *       the member types as Dictionary<string, NestedFrame>.
 *
 * The compile-layer measure is the CS1503 census: QueryBuilder.cs:261/805/
 * 900/916 + Repository.cs:1313 — five unique sites.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { generatePipeline } from "./pipeline.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function generate(source: string) {
  const { results, failures } = generatePipeline();
  assert.equal(failures.length, 0, `generation failures: ${failures.flatMap((f) => f.errors).join("; ")}`);
  const cov = results.find((r) => r.coverage.source === source);
  assert.ok(cov, `coverage for ${source} missing`);
  return cov!;
}

const QUERYBUILDER = "src/query/query-builder.ts";
const DSL = "src/query/dsl.ts";
const REPOSITORY = "src/repository/repository.ts";

describe("round-15 wave-F increment-9 — structural shape survival: alias unification, as-cast mirror, nested-record carriers", () => {
  test("alias unification — the fleIsSecuredRef param resolves to the FieldRef alias carrier, never a fresh frame for the same shape", { timeout: 120_000 }, () => {
    const cov = generate(QUERYBUILDER);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous — the spec never measures a missing module");
    // negative: a second nominal class for the identical shape is the defect —
    // structural identity in the reference must mean one carrier in the mirror.
    assert.ok(
      !/class\s+FleIsSecuredRefRefFrame/.test(emission),
      "FleIsSecuredRefRefFrame survives — the inline shape minted a second nominal type for the FieldRef shape",
    );
    // positive: the param type is the alias carrier — the transparency mirror.
    assert.ok(
      /FleIsSecuredRef\(global::System\.Type\s+baseEntity,\s+global::PrimeBrick\.Dal\.Pg\.FieldRef</.test(emission)
        || /FleIsSecuredRef\(global::System\.Type\s+baseEntity,\s*FieldRef</.test(emission),
      "the fleIsSecuredRef param never resolved to the FieldRef alias carrier",
    );
  });

  test("flattened-carrier member typing — inlined union-case type parameters substitute string-constraint-aware: GroupByOperand.key is string", { timeout: 120_000 }, () => {
    const cov = generate(DSL);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    // the reference truth (dsl.ts): FilterExpr.left is MULTI-TYPED across the
    // union cases — FieldRef in field_value/field_field, string in raw,
    // ExprOperand in expr — so object? IS the honest common representation
    // per the flattening doctrine (never asserted here: the QueryBuilder.cs:
    // 900 consumption site belongs to the boundary-cast family, scoped to
    // increment-10 by the TIC decomposition). What this contract pins: the
    // member must exist and the kind discriminator must stay string-typed —
    // the flattening itself must survive.
    const filterExprBlock = /class FilterExpr\n\{([\s\S]*?)\n\}/.exec(emission);
    assert.ok(filterExprBlock, "FilterExpr carrier missing from the emission");
    assert.ok(
      /public object\? left;/.test(filterExprBlock![1]!),
      "FilterExpr.left drifted from the honest multi-type flattening — investigate before changing the doctrine",
    );
    // GroupByOperand inlines the FieldRef<any,any> union case — the K type
    // parameter is string-constrained in the reference (keys are always
    // strings at runtime, the ratified PropertyKey collapse), so the inlined
    // key member is string exactly, never object.
    const groupByBlock = /class GroupByOperand\n\{([\s\S]*?)\n\}/.exec(emission);
    assert.ok(groupByBlock, "GroupByOperand carrier missing from the emission");
    assert.ok(
      !/public object\? key;/.test(groupByBlock![1]!),
      "GroupByOperand.key still evaporates to object? — the string-constraint substitution never reached the inlined case",
    );
    assert.ok(
      /public string\?? key;/.test(groupByBlock![1]!),
      "GroupByOperand.key never typed string",
    );
  });

  test("nested-record carrier — meta.columns value shape materializes, col.sqlName is typed member access never tree-probe", { timeout: 120_000 }, () => {
    const cov = generate(REPOSITORY);
    const emission = cov!.emittedText ?? "";
    assert.ok(emission.length > 1000, "emission vacuous");
    // negative: the evaporated dictionary value is the defect.
    assert.ok(
      !/class EntityUpdatedAtMetaFrame[\s\S]{0,300}Dictionary<string, object\?>/.test(emission),
      "EntityUpdatedAtMetaFrame.columns still evaporates to Dictionary<string, object?>",
    );
    // positive: the sqlName access at the entityUpdatedAt site is a typed
    // member access — never the GetOrNull tree-probe on a cast receiver.
    assert.ok(
      !/returningRecord\[\(\(global::PrimeBrick\.Core\.ExtJsonObject\)col\)\.GetOrNull\("sqlName"\)\]/.test(emission),
      "the sqlName key access still tree-probes — the nested carrier never materialized",
    );
    assert.ok(
      /returningRecord\[col\.sqlName/.test(emission),
      "typed col.sqlName member access missing at the entityUpdatedAt site",
    );
    // CS-W68 wave-2q — concrete width-subsumption supersedes the narrow frame:
    // the flowing values ARE EntityPersistenceColumnMeta (call sites pass
    // meta.columns verbatim), so the narrow view resolves to the wide carrier
    // and the narrow frame class NEVER materializes — the wave-F narrow frame
    // compiled inside but lied at the boundary (the CS0029 x8 family was the
    // measured proof: Dictionary<string, wide> is not assignable to
    // Dictionary<string, narrow> in C#). The member now types against the real
    // wide carrier — semantically stronger, never weaker.
    assert.ok(
      !/class EntityUpdatedAtMetaColumnsFrame/.test(emission),
      "the narrow frame still materializes — the width-subsumption resolution never reached the shape",
    );
    assert.ok(
      /Dictionary<string, EntityPersistenceColumnMeta> columns/.test(emission),
      "the meta-frame columns member never typed as the wide carrier dictionary",
    );
  });
});
