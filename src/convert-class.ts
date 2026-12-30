/**
 * convert-class — instance-class conversion machinery (CS-W03 capstone).
 *
 * The reference Repository is a true OO class: constructor-injected
 * dependencies, instance state, private/public instance methods, heavy
 * generics. The conversion is structural isomorphism, never invention:
 *
 *   parameter properties  → explicit fields + constructor assignments
 *                           (the sugar expands — TS parameter properties ARE
 *                           field+param+assignment, never anything else)
 *   constructor token     → object-typed identity gate (unique symbol =
 *                           reference identity — the exact mirror)
 *   instance methods      → scoped instance methods, bodies through the
 *                           standard statement pipeline; unconvertible bodies
 *                           land in the honest NotImplementedException seam
 *   generics              → type parameters verbatim; `extends object` →
 *                           `where T : notnull` (non-nullability IS the TS
 *                           semantics); default type arguments — absent from
 *                           C# — emit the forwarding-overload pair, the exact
 *                           call-site binding mirror
 *
 * Total or loud: structural deviations throw ConversionUnsupported; member
 * bodies that fail conversion count in the unresolved-member detail — the
 * class emission still happens, exactly like function-level seams.
 */
import type { ClassDeclaration, MethodDeclaration, ParameterDeclaration, TypeNode } from "ts-morph";
import { SyntaxKind } from "ts-morph";
import type { CsStmt } from "./csharp-emit.js";
import { emitStatements, emitExpr } from "./csharp-emit.js";
import { convertStatements, typeNodeToCs } from "./convert-stmt.js";
import { ConversionUnsupported, convertExpr } from "./convert-expr.js";
import { csIdent, pascal, resolveTypeViaChecker, resolveStructuralText } from "./transpile.js";
import { buildCtx, inferUnannotatedReturnCs, type ConversionExtras } from "./convert-module.js";

export interface ClassConversionResult {
  /** The namespace-level class text — verbatim pipeline-owned. */
  readonly classText: string;
  /** Per-member conversion detail for honest coverage enumeration. */
  readonly unresolvedMembers: readonly { readonly name: string; readonly reason: string }[];
  readonly convertedMembers: number;
}

/** round-15 wave-G increment-4 — inline-intersection analysis, SHARED between
 *  the signature conversion (annotationToCs) and the scan-side carrier
 *  emission (generate-core) — one analysis, one name, never two tables.
 *  Bounded shape: every member is an object-shaped type reference after the
 *  checker-proven union collapse; the carrier name is the concatenation of
 *  the collapsed member names in source order (deterministic, never
 *  improvised). Returns null outside the bounded shape — the loud path owns
 *  everything else. */
export function analyzeInlineIntersection(
  node: import("ts-morph").IntersectionTypeNode,
): { readonly carrierName: string; readonly memberNames: readonly string[]; readonly memberNodes: readonly import("ts-morph").TypeNode[] } | null {
  const members = node.getTypeNodes();
  const names: string[] = [];
  const nodes: import("ts-morph").TypeNode[] = [];
  for (const m of members) {
    let cur = m;
    // parenthesized members unwrap — `(A | B) & C` prints the union nested.
    while (cur.getKind() === SyntaxKind.ParenthesizedType) {
      cur = (cur as import("ts-morph").ParenthesizedTypeNode).getTypeNode();
    }
    if (cur.getKind() === SyntaxKind.UnionType) {
      const parts = (cur as import("ts-morph").UnionTypeNode).getTypeNodes();
      if (parts.length !== 2) return null;
      const [pa, pb] = parts;
      let survivor: import("ts-morph").TypeNode | undefined;
      if (pa!.getType().isAssignableTo(pb!.getType())) survivor = pb;
      else if (pb!.getType().isAssignableTo(pa!.getType())) survivor = pa;
      if (survivor === undefined) return null;
      cur = survivor;
    }
    if (cur.getKind() !== SyntaxKind.TypeReference) return null;
    const refName = (cur as import("ts-morph").TypeReferenceNode).getTypeName().getText();
    // object-shaped alias gate: the reference must resolve to a type alias
    // whose body is an object literal — the flattening is lossless only over
    // flat field sets. Interface declarations join the same family (the
    // WriteOptions census: type aliases in types.ts).
    // import-alias resolution — a cross-module reference's local symbol
    // declares only the ImportSpecifier; the object-shape gate must see the
    // REAL declaration through the alias chain (the generate-core:330
    // precedent — never a bare name match).
    const rawSym = (cur as import("ts-morph").TypeReferenceNode).getTypeName().getSymbol();
    const sym = rawSym?.getAliasedSymbol() ?? rawSym;
    const decl = sym?.getDeclarations()[0];
    if (!decl) return null;
    const k = decl.getKind();
    if (k === SyntaxKind.TypeAliasDeclaration) {
      const aliased = (decl as import("ts-morph").TypeAliasDeclaration).getTypeNode();
      if (!aliased || aliased.getKind() !== SyntaxKind.TypeLiteral) return null;
    } else if (k !== SyntaxKind.InterfaceDeclaration) {
      return null;
    }
    names.push(refName);
    nodes.push(cur);
  }
  if (names.length < 2) return null;
  return { carrierName: names.join(""), memberNames: names, memberNodes: nodes };
}

/** annotation → C# type with checker fallback — same rule as internalSignature. */
function annotationToCs(typeNode: TypeNode | undefined, typeParamsInScope: ReadonlySet<string> = new Set<string>()): string {
  const text = typeNode?.getText() ?? "unknown";
  // union assignability collapse — A|B where either member is assignable to
  // the other IS the wider member exactly: the union admits precisely the
  // values the wider type admits (the round-15 W-B WriteOptions<TEntity> |
  // AuditableWriteOptions<TEntity> census — the intersection subtype IS-A
  // base, the union is compile-time refinement over the same domain).
  // Checker-proven through isAssignableTo, never textual; null/undefined
  // unions never collapse (neither direction assigns), literal unions never
  // collapse — the rule fires exactly on the subtype family.
  if (typeNode && typeNode.getKind() === SyntaxKind.UnionType) {
    const unionParts = (typeNode as import("ts-morph").UnionTypeNode).getTypeNodes();
    if (unionParts.length === 2) {
      const [pa, pb] = unionParts;
      if (pa!.getType().isAssignableTo(pb!.getType())) return annotationToCs(pb, typeParamsInScope);
      if (pb!.getType().isAssignableTo(pa!.getType())) return annotationToCs(pa, typeParamsInScope);
    }
  }
  // round-15 wave-G increment-4 M1 — inline INTERSECTION annotations in
  // signature position (the write-path family: `(WriteOptions |
  // AuditableWriteOptions) & MatchByOptions<TEntity>`). The composition of
  // two ratified mechanisms, never a new invention: union members inside the
  // intersection collapse by the same checker-proven assignability rule as
  // the top-level union branch above; the surviving object-shaped references
  // flatten into a deterministic carrier (the scan-side emission doctrine —
  // concatenated member names, source order, never improvised). Anything
  // outside the bounded shape (non-object members, uncollapsible unions)
  // falls through to the loud path exactly like before.
  if (typeNode && typeNode.getKind() === SyntaxKind.IntersectionType) {
    // CS-W66 — `EntityClass & { new (): TEntity }` (the clone entity
    // parameter): the constructor-signature member is compile-time
    // constructorness evidence. In the mirror world System.Type IS the
    // constructor carrier intrinsically — entity instantiation happens
    // through the reflection seam on the Type itself — so the intersection
    // adds zero information the plain EntityClass mirror lacks. Erasure to
    // System.Type is exact, never lossy. Bounded exact-shape: EntityClass
    // head + constructor-only literal member; anything richer falls to the
    // general analysis below.
    const ixText = text.replace(/\s+/g, " ").trim();
    if (/^EntityClass\s*&\s*\{\s*new\s*\(\s*\)\s*:\s*[A-Z][A-Za-z0-9_]*\s*;?\s*\}$/.test(ixText)) {
      return "global::System.Type";
    }
    const analyzed = analyzeInlineIntersection(typeNode as import("ts-morph").IntersectionTypeNode);
    if (analyzed !== null) {
      // round-15 wave-G inc-7 wide-carrier collapse (TIC ledger 2026-12-29):
      // intersections whose members are ALL inside the measured write-options
      // algebra (WriteOptions/AuditableWriteOptions/MatchByOptions/
      // UpsertOptions/BulkOptions — the closure censused in types.ts:156-277)
      // collapse to the ONE wide carrier. The reference runtime contract is
      // the open bag — the five as-cast re-reads prove it — and the carrier
      // now physically carries every algebra member, so the collapse is
      // lossless in mirror-world. Bounded by exact name set after the shared
      // analysis own alias-resolution; anything outside falls to the
      // composite path exactly like before.
      const OPTIONS_ALGEBRA = new Set(["WriteOptions", "AuditableWriteOptions", "MatchByOptions", "UpsertOptions", "BulkOptions"]);
      if (analyzed.memberNames.every((n) => OPTIONS_ALGEBRA.has(n))) {
        const firstRef = analyzed.memberNodes.find((mn) => mn.getKind() === SyntaxKind.TypeReference) as import("ts-morph").TypeReferenceNode | undefined;
        const typeArgs = firstRef?.getTypeArguments().map((a) => annotationToCs(a, typeParamsInScope)) ?? [];
        return typeArgs.length > 0 ? `WriteOptions<${typeArgs.join(", ")}>` : "WriteOptions<dynamic>";
      }
      return analyzed.carrierName;
    }
    // round-15 wave-G inc-7 — the phase-flattened erasure lives in the
    // TEXTUAL channel (typeNodeToCs, convert-stmt.ts), never here: the
    // measured shape `SequenceRowSpec & { partitions: SequencePartitions;
    // at?: Date }` (repository.ts:1907) only ever appears NESTED inside
    // Promise<> — the generic-application recursion is text-based, so a
    // node-kind branch in this position would be dead speculative machinery.
    // Both sides still couple on the shared PHASE_FLATTENED_MEMBERS key set.
  }
  // round-15 wave-G increment-4 M2 — primitive string-or-array union erasure
  // (the matchBy family: `string | readonly string[] | undefined`). The union
  // never collapses (neither member IS-A the other) and no carrier doctrine
  // exists for primitive unions — but the reference consumption is ALWAYS
  // runtime discrimination (typeof === "string" ternary normalization, probe
  // repository.ts:2553), never static. The honest mirror is object? — the
  // same erasure TypeScript itself performs at runtime — and the body mirror
  // discriminates via `is string` exactly like the reference typeof.
  if (typeNode && typeNode.getKind() === SyntaxKind.UnionType) {
    const parts = (typeNode as import("ts-morph").UnionTypeNode).getTypeNodes();
    const stringish = (tn: import("ts-morph").TypeNode): boolean => {
      const k = tn.getKind();
      if (k === SyntaxKind.StringKeyword) return true;
      const tx = tn.getText().replace(/\s+/g, " ").trim();
      return tx === "readonly string[]" || tx === "string[]" || tx === "ReadonlyArray<string>" || tx === "Array<string>";
    };
    const meaningful = parts.filter((pp) => pp.getKind() !== SyntaxKind.UndefinedKeyword && pp.getKind() !== SyntaxKind.NullKeyword);
    if (meaningful.length === 2 && meaningful.every(stringish)) return "object?";
  }
  // primitive opaque-value union erasure (round-15 wave-G inc-7 closure-
  // grind): `bigint | string` (findById id) and `number[] | string`
  // (vectorSearch queryVector). Neither member IS-A the other, no carrier
  // doctrine exists — but the measured consumption is OPAQUE VALUE in both
  // cases: id flows to the filter value position and error interpolation
  // verbatim, queryVector to the pg-vector serialization — never arithmetic,
  // never runtime discrimination. The honest mirror is object — the same
  // erasure TypeScript itself performs at runtime, exactly like the M2
  // stringish doctrine. Bounded to the two measured shapes by exact member
  // sets: any other primitive union is a conversion decision, loud.
  if (typeNode && typeNode.getKind() === SyntaxKind.UnionType) {
    const primParts = (typeNode as import("ts-morph").UnionTypeNode).getTypeNodes()
      .map((pp) => pp.getText().replace(/\s+/g, " ").trim())
      .filter((tx) => tx !== "undefined" && tx !== "null")
      .sort();
    const key = primParts.join(" | ");
    if (key === "bigint | string" || key === "number[] | string") return "object";
  }
  // inline string-literal union — `"ASC" | "DESC"` (round-15 wave-G inc-7:
  // the sortUuids dir parameter in ram-index). The batch-6 ratified doctrine
  // for string-literal-union ALIASES applies verbatim to the inline form:
  // the literals ARE strings with zero runtime type presence, the mirror is
  // plain string. Bounded: EVERY member a string literal — mixed unions are
  // a different construct, loud through the fallthrough.
  if (typeNode && typeNode.getKind() === SyntaxKind.UnionType) {
    const litParts = (typeNode as import("ts-morph").UnionTypeNode).getTypeNodes();
    if (litParts.length >= 2 && litParts.every((pp) => pp.getKind() === SyntaxKind.LiteralType
      && (pp as import("ts-morph").LiteralTypeNode).getLiteral().getKind() === SyntaxKind.StringLiteral)) {
      return "string";
    }
  }
  // typeof-token type query — `typeof REPO_INTERNAL` is the identity-token
  // type; the converted token is object-typed, so the parameter is object.
  if (/^typeof [A-Z][A-Z0-9_]*$/.test(text)) return "object";
  try {
    return typeNodeToCs(text, typeParamsInScope);
  } catch (e) {
    if (!(e instanceof ConversionUnsupported) || typeNode === undefined) throw e;
    const resolved = resolveTypeViaChecker(typeNode);
    if (resolved !== null) {
      try {
        return typeNodeToCs(resolved, typeParamsInScope);
      } catch {
        return resolved;
      }
    }
    // round-15 wave-G inc-7 — structural fallback for type-computation
    // annotations, the declType doctrine (convert-stmt.ts) extended to the
    // signature channel. The measured case: `Awaited<ReturnType<
    // Repository["sequenceSpecFor"]>>` (allocateAndRender's spec parameter,
    // repository.ts:1935) — the name resolution is null (intersections are
    // anonymous), but the checker's own evaluation prints the expanded
    // intersection `SequenceRowSpec & { partitions: SequencePartitions;
    // at?: Date }`, which the phase-flattened erasure in the textual channel
    // resolves exactly. Ordered AFTER the name resolution so every existing
    // conversion keeps its current path bit-for-bit; the structural print
    // re-enters the SAME textual table, so anything unhandled stays loud.
    const structural = resolveStructuralText(typeNode);
    if (structural !== null && structural !== text) {
      return typeNodeToCs(structural, typeParamsInScope);
    }
    throw e;
  }
}

interface CtorParamInfo {
  readonly name: string;
  readonly csType: string;
  readonly isProperty: boolean;
  readonly scope: string | undefined;
  readonly isReadonly: boolean;
  readonly hasDefault: boolean;
  readonly defaultText: string | undefined;
  readonly optional: boolean;
}

function analyzeCtorParam(p: ParameterDeclaration): CtorParamInfo {
  const scope = p.getScope();
  const typeNode = p.getTypeNode();
  const csType = annotationToCs(typeNode);
  const init = p.getInitializer();
  return {
    name: p.getName(),
    csType,
    isProperty: scope !== undefined || p.isReadonly(),
    scope,
    isReadonly: p.isReadonly(),
    hasDefault: init !== undefined,
    defaultText: init?.getText(),
    optional: p.isOptional() || init !== undefined,
  };
}

/** generic parameter analysis — constraints become where-clauses; defaults
 *  are collected for the forwarding-overload pair. */
interface GenericInfo {
  readonly typeParamNames: readonly string[];
  readonly whereClauses: readonly string[];
  /** trailing type parameters carrying defaults — the overload drops them. */
  readonly defaultedNames: readonly string[];
  readonly suffix: string;
}

function analyzeGenerics(method: MethodDeclaration): GenericInfo {
  const tps = method.getTypeParameters();
  const names: string[] = [];
  const wheres: string[] = [];
  const defaulted: string[] = [];
  for (const tp of tps) {
    const name = tp.getName();
    names.push(name);
    const constraint = tp.getConstraint();
    if (constraint) {
      const cText = constraint.getText();
      if (cText === "object") {
        // extends object — TS non-nullability over type parameters; the C#
        // mirror is the notnull constraint, exact since nullable reference
        // types carry the same statics-only semantics.
        wheres.push(`where ${name} : notnull`);
      } else if (/^object\s*&\s*[A-Z][A-Za-z0-9_]*(?:\s*&\s*[A-Z][A-Za-z0-9_]*)*\s*$/.test(cText)) {
        // CS-W66 — intersection constraint `object & IAuditableEntity & …`:
        // the tail members are compile-time-only capability marker interfaces
        // (types/entities.ts — never a conversion target, zero existence in
        // the mirror program). The capability enforcement is runtime metadata
        // in both worlds (the bodies read meta.columns, never the static
        // constraint) — the constraint is documentation. The object head
        // still mirrors notnull. Bounded exact-shape: only bare identifier
        // members (no generics, no indexed access, no unions) — anything
        // richer stays loud below.
        wheres.push(`where ${name} : notnull`);
      } else {
        throw new ConversionUnsupported(`generic constraint 'extends ${cText.slice(0, 40)}'`, "only 'extends object' is in the constraint table — a conversion decision is required");
      }
    }
    if (tp.getDefault() !== undefined) defaulted.push(name);
  }
  return {
    typeParamNames: names,
    whereClauses: wheres,
    defaultedNames: defaulted,
    suffix: names.length > 0 ? `<${names.join(", ")}>` : "",
  };
}

/** Convert one instance class — structural machinery, bodies through the
 *  standard pipeline. Never throws for member-body failures: seams emit,
 *  members count in the unresolved detail. Structural failures throw. */
export function convertInstanceClass(
  cls: ClassDeclaration,
  moduleConsts: ReadonlySet<string>,
  internalNames: ReadonlySet<string>,
  interfaceNames: ReadonlySet<string>,
  extras: ConversionExtras,
): ClassConversionResult {
  const clsName = cls.getName() ?? "<anon>";
  const out: string[] = [];
  const unresolvedMembers: { name: string; reason: string }[] = [];
  let convertedMembers = 0;

  // ── constructor analysis — parameter properties expand to fields. ──
  const ctors = cls.getConstructors();
  if (ctors.length > 1) throw new ConversionUnsupported(`class ${clsName} constructor overloads (${ctors.length})`, "single-constructor classes only — a conversion decision is required");
  const ctor = ctors[0];
  const ctorParams: CtorParamInfo[] = [];
  if (ctor) {
    for (const p of ctor.getParameters()) {
      try {
        ctorParams.push(analyzeCtorParam(p));
      } catch (e) {
        if (e instanceof ConversionUnsupported) {
          unresolvedMembers.push({ name: `constructor param '${p.getName()}'`, reason: e.message });
          // unconvertible parameter types degrade the constructor itself —
          // the honest fallback is object-typed so emission can continue.
          ctorParams.push({
            name: p.getName(), csType: "object?", isProperty: p.getScope() !== undefined || p.isReadonly(),
            scope: p.getScope(), isReadonly: p.isReadonly(), hasDefault: false, defaultText: undefined, optional: true,
          });
        } else throw e;
      }
    }
  }

  // class-method roster — reserved for type-directed this-call casing when
  // the member-access conversion consumes it (fields verbatim, methods
  // PascalCase — never a call-shape heuristic).
  const methodNames = new Set(cls.getMethods().map((m) => m.getName()));
  void methodNames;

  // ── class header ──
  out.push(`/// <summary>Generated conversion of the reference class ${clsName} — instance semantics mirror, see source fingerprint in the file header.</summary>\n`);
  out.push(`public sealed class ${clsName}\n{\n`);

  // ── fields — parameter properties first, then instance properties. ──
  for (const cp of ctorParams) {
    if (!cp.isProperty) continue;
    const scope = cp.scope === "public" ? "public" : "private";
    const ro = cp.isReadonly ? "readonly " : "";
    const nullableSuffix = cp.optional && !cp.csType.endsWith("?") && cp.csType !== "object?" && !["double", "int", "bool", "long"].some((v) => cp.csType.startsWith(v)) ? "?" : "";
    out.push(`    /// <summary>Parameter-property field — expanded from the constructor sugar.</summary>\n`);
    out.push(`    ${scope} ${ro}${cp.csType}${nullableSuffix} ${cp.name};\n`);
  }
  for (const prop of cls.getProperties()) {
    if (prop.isStatic()) continue; // statics emit after — deterministic order
    const name = prop.getName();
    let typeText: string;
    try {
      if (prop.getTypeNode() !== undefined) {
        typeText = annotationToCs(prop.getTypeNode());
      } else {
        // initializer-inferred instance fields (round-15 wave-G inc-7: the
        // RamQueryIndex states registry — `private readonly states = new
        // Map<string, ColumnState>()` carries NO annotation, the type IS the
        // initializer's). The checker's inference is the compiler's own
        // fact, never a guess: literal widening through the same base-type
        // oracle the static path uses, then the standard table. The import-
        // qualification strip is the normalizeTypeShape precedent. Anything
        // unmappable falls through to the annotated-path default — object?,
        // exactly as before (never a regression on unmeasurable shapes).
        const widened = prop.getType().getBaseTypeOfLiteralType();
        const widenedText = widened.getText(prop).replace(/import\("[^"]*"\)\./g, "");
        try {
          typeText = typeNodeToCs(widenedText);
        } catch {
          typeText = annotationToCs(undefined);
        }
      }
    } catch (e) {
      unresolvedMembers.push({ name: `field '${name}'`, reason: (e as Error).message });
      continue;
    }
    const optional = prop.hasQuestionToken();
    const csType = optional && !typeText.endsWith("?") && !["double", "int", "bool", "long"].some((v) => typeText.startsWith(v)) ? `${typeText}?` : typeText;
    // round-15 W-F increment-14 C8 — the authored property initializer is
    // reference code, never boilerplate: `values: unknown[] = []` carries
    // construction semantics (the ParamWriter census family — the drop
    // produced a never-assigned field, CS0649/CS8618). Conversion failure
    // records the honest unresolved member, never a silent drop.
    let initText = "";
    const propInit = prop.getInitializer();
    if (propInit !== undefined) {
      try {
        initText = ` = ${emitExpr(convertExpr(propInit, buildCtx(internalNames, moduleConsts, new Set(), interfaceNames, extras)))}`;
      } catch (e) {
        unresolvedMembers.push({ name: `field '${name}' initializer`, reason: (e as Error).message });
      }
    }
    out.push(`    /// <summary>Instance field converted from the reference property.</summary>\n`);
    out.push(`    internal ${csType} ${name}${initText};\n`);
  }
  // static readonly properties (SEQ_SPEC_COLS et al.) — bounded emission:
  // the initializer conversion is a member-level concern, counted honest.
  for (const prop of cls.getProperties()) {
    if (!prop.isStatic()) continue;
    const name = prop.getName();
    try {
      let typeText: string;
      if (prop.getTypeNode() !== undefined) {
        typeText = annotationToCs(prop.getTypeNode());
      } else {
        const base = prop.getType().getBaseTypeOfLiteralType();
        const baseText = base.getText();
        typeText = baseText === "string" ? "string" : baseText === "number" ? "double" : baseText === "boolean" ? "bool" : "object?";
      }
      let initText = "";
      const staticInit = prop.getInitializer();
      if (staticInit !== undefined) {
        try {
          initText = ` = ${emitExpr(convertExpr(staticInit, buildCtx(internalNames, moduleConsts, new Set(), interfaceNames, extras)))}`;
        } catch (e) {
          unresolvedMembers.push({ name: `static '${name}' initializer`, reason: (e as Error).message });
        }
      }
      out.push(`    private static readonly ${typeText} ${pascal(name)}${initText};\n`);
    } catch (e) {
      unresolvedMembers.push({ name: `static '${name}'`, reason: (e as Error).message });
    }
  }
  if (ctorParams.some((cp) => cp.isProperty) || cls.getProperties().length > 0) out.push("\n");

  // ── constructor emission ──
  if (ctor) {
    const parms = ctorParams.map((cp) => {
      const numericDefault = cp.hasDefault && cp.defaultText !== undefined && /^\d+$/.test(cp.defaultText) ? ` = ${cp.defaultText}` : undefined;
      const def = numericDefault ?? (cp.optional ? " = null" : "");
      const nullableSuffix = cp.optional && numericDefault === undefined && !cp.csType.endsWith("?") && cp.csType !== "object?" && !["double", "int", "bool", "long"].some((v) => cp.csType.startsWith(v)) ? "?" : "";
      return `${cp.csType}${nullableSuffix} ${csIdent(cp.name)}${def}`;
    }).join(", ");
    out.push(`    /// <summary>Constructor converted from the reference — parameter properties expanded, body verbatim-converted.</summary>\n`);
    out.push(`    public ${clsName}(${parms})\n    {\n`);
    // body statements first (the token guard precedes assignments in the
    // reference — order IS semantics: an invalid token never initializes).
    const body = ctor.getBody();
    if (body) {
      const ctx = buildCtx(internalNames, moduleConsts, new Set(), interfaceNames, extras);
      try {
        const stmts = convertStatements((body as import("ts-morph").Block).getStatements(), ctx);
        out.push(emitStatements(stmts, { indent: "    " }, 2));
      } catch (e) {
        unresolvedMembers.push({ name: "constructor body", reason: (e as Error).message });
      }
    }
    for (const cp of ctorParams) {
      if (!cp.isProperty) continue;
      out.push(`        this.${cp.name} = ${csIdent(cp.name)};\n`);
    }
    out.push(`    }\n\n`);
  }

  // ── methods ──
  for (const method of cls.getMethods()) {
    try {
      out.push(convertMethod(method, clsName, moduleConsts, internalNames, interfaceNames, extras, unresolvedMembers));
      convertedMembers += 1;
    } catch (e) {
      if (e instanceof ConversionUnsupported) {
        unresolvedMembers.push({ name: method.getName(), reason: e.message });
      } else throw e;
    }
  }

  out.push("}\n");
  return { classText: out.join(""), unresolvedMembers, convertedMembers };
}

function convertMethod(
  method: MethodDeclaration,
  clsName: string,
  moduleConsts: ReadonlySet<string>,
  internalNames: ReadonlySet<string>,
  interfaceNames: ReadonlySet<string>,
  extras: ConversionExtras,
  unresolvedMembers: { name: string; reason: string }[],
): string {
  const name = method.getName();
  const scope = method.getScope() === "private" ? "private" : "public";
  const asyncModifier = method.isAsync() ? "async " : "";
  const generics = analyzeGenerics(method);

  // parameters — same annotation machinery, optional-default bounded.
  const parms: string[] = [];
  for (const p of method.getParameters()) {
    let csType: string;
    try {
      // the method's own type parameters are legitimate type references in
      // every annotation — `(r: Repository) => Promise<T>` in withSeqTx:
      // T resolves verbatim in the mirror because the method carries the
      // same generic parameter. Without the scope threading the bare `T`
      // hit the uppercase-verbatim regex, which requires two characters —
      // single-letter type parameters fell loud for a purely mechanical
      // reason (round-15 wave-G inc-7 closure-grind).
      csType = annotationToCs(p.getTypeNode(), new Set(generics.typeParamNames));
    } catch (e) {
      throw new ConversionUnsupported(`parameter '${p.getName()}' of ${name}`, (e as Error).message);
    }
    const optional = p.isOptional() || p.getInitializer() !== undefined;
    // round-15 wave-G inc-7 — the `<` exclusion dies: generic reference
    // types (List<T>, OrderedSet<T>, Dictionary<K,V>) are nullable exactly
    // like bare reference types — the exclusion left OrderedSet<string>
    // candidates non-nullable with a null default (the measured CS8625).
    // Value-type generics never reach here by construction (the csType is
    // the reference-type mirror in every table).
    const needsNullable = optional && !csType.endsWith("?") && !["double", "int", "bool", "long", "object?"].includes(csType);
    parms.push(`${csType}${needsNullable ? "?" : ""} ${csIdent(p.getName())}${optional ? " = null" : ""}`);
  }

  // return type — the Task mapping already handles the declared shape
  // verbatim (Promise<X> → Task<X>); async is the modifier layer.
  let ret: string;
  try {
    ret = method.getReturnTypeNode() === undefined ? inferUnannotatedReturnCs(method) : annotationToCs(method.getReturnTypeNode(), new Set(generics.typeParamNames));
  } catch (e) {
    throw new ConversionUnsupported(`return type of ${name}`, (e as Error).message);
  }

  // body — the standard pipeline; failure degrades to the honest seam, the
  // member still emits (exactly the function-level doctrine).
  const bodyLines: string[] = [];
  const body = method.getBody();
  if (body) {
    const baseCtx = buildCtx(internalNames, moduleConsts, new Set(), interfaceNames, extras);
    // CS-W65 increment-3 — thread the method's own type parameters into the
    // body conversion context: the type-param intersection erasure keys on
    // actual scope membership, never on textual shape guesses.
    const ctx: typeof baseCtx = generics.typeParamNames.length > 0
      ? { ...baseCtx, typeParamNames: new Set(generics.typeParamNames) }
      : baseCtx;
    try {
      const stmts: readonly CsStmt[] = convertStatements((body as import("ts-morph").Block).getStatements(), ctx);
      bodyLines.push(emitStatements(stmts, { indent: "    " }, 2));
    } catch (e) {
      if (e instanceof ConversionUnsupported) {
        unresolvedMembers.push({ name: `${name} body`, reason: e.message });
      } else throw e;
    }
  }

  const whereText = generics.whereClauses.length > 0 ? `\n        ${generics.whereClauses.join("\n        ")}` : "";
  const out: string[] = [];
  out.push(`    /// <summary>Converted from the reference method ${name} — see the reference documentation in the source module.</summary>\n`);
  out.push(`    ${scope} ${asyncModifier}${ret} ${pascal(name)}${generics.suffix}(${parms.join(", ")})${whereText}\n    {\n`);
  if (bodyLines.length > 0) {
    out.push(bodyLines.join(""));
  } else {
    out.push(`        throw new global::System.NotImplementedException("unresolved conversion: ${clsName}.${name} — method body conversion pending");\n`);
  }
  out.push(`    }\n\n`);

  // default type arguments — the forwarding overload: TS `TResult = TEntity`
  // binds the default at the call site; C# has no default type arguments,
  // so the exact mirror is the stripped-parameters overload forwarding with
  // the defaults applied. Bounded: the default value must BE another type
  // parameter (the dominant reference shape); exotic defaults are loud.
  if (generics.defaultedNames.length > 0) {
    const tps = method.getTypeParameters();
    const forwardMap = new Map<string, string>();
    let bounded = true;
    for (const dname of generics.defaultedNames) {
      const tp = tps.find((t) => t.getName() === dname);
      const defText = tp?.getDefault()?.getText() ?? "";
      if (generics.typeParamNames.includes(defText) && !generics.defaultedNames.includes(defText)) {
        forwardMap.set(dname, defText);
      } else {
        bounded = false;
      }
    }
    if (bounded) {
      // the stripped overload's own signature must apply the same substitution
      // the forward performs: the return type (and any parameter position)
      // mentioning a defaulted parameter carries the default's name instead —
      // TResult is not in scope on the stripped overload (round-15 W-B census:
      // CS0246 TResult ×8 + the CS8714 object?/notnull family at the forward).
      let strippedRet = ret;
      for (const [dk, dv] of forwardMap) {
        strippedRet = strippedRet.replace(new RegExp(`\\b${dk}\\b`, "g"), dv);
      }
      const strippedNames = generics.typeParamNames.filter((n) => !generics.defaultedNames.includes(n));
      const strippedSuffix = strippedNames.length > 0 ? `<${strippedNames.join(", ")}>` : "";
      const appliedArgs = generics.typeParamNames.map((n) => forwardMap.get(n) ?? n).join(", ");
      const paramNames = method.getParameters().map((p) => csIdent(p.getName())).join(", ");
      const isVoidRet = ret === "void" || ret === "global::System.Threading.Tasks.Task";
      const awaitPrefix = method.isAsync() ? "await " : "";
      const returnKeyword = isVoidRet ? "" : "return ";
      const defaultsDetail = [...forwardMap.entries()].map(([k, v]) => `${k} = ${v}`).join(", ");
      out.push(`    /// <summary>Forwarding overload — the exact mirror of the reference default type arguments (${defaultsDetail}).</summary>\n`);
      out.push(`    ${scope} ${asyncModifier}${strippedRet} ${pascal(name)}${strippedSuffix}(${parms.join(", ")})${whereText}\n    {\n`);
      out.push(`        ${returnKeyword}${awaitPrefix}${pascal(name)}<${appliedArgs}>(${paramNames});\n`);
      out.push(`    }\n\n`);
    } else {
      unresolvedMembers.push({ name: `${name} default-type-params`, reason: "default type argument is not another type parameter — outside the forwarding-overload idiom" });
    }
  }
  return out.join("");
}
