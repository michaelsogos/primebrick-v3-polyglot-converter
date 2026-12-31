/**
 * generate-core — the shared generation pipeline behind generate/verify/
 * coverage (§6.2/§6.7). The three commands are views over ONE generation
 * function, so they can never drift apart: verify regenerates what generate
 * writes; coverage reports what generation resolved.
 */
import fs from "node:fs";
import path from "node:path";
import { Project, SyntaxKind } from "ts-morph";
import type { ConversionManifest, ConversionTarget } from "./manifest.js";
import { analyzeModule, mapType, constName, resolveTypeViaChecker, resolveStructuralText, csIdent, pascal, registerStringUnionAliases, isStringUnionAlias, registerAliasedTypeMirrors, aliasedTypeMirror, registerFrameShapeCarriers, resetFrameShapeCarriers, setCurrentTargetNamespace, registerGenericCarrierStringParams, resetGenericCarrierStringParams, registerGenericCarrierNotnullParams, frameShapeCarrier, frameCarrierNameInUse, type FrameShapeEntry, type FrameShapeMember, monomorphizedRecordValue } from "./transpile.js";
import { normalizeTypeText, typeNodeToCs } from "./convert-stmt.js";
import { emitSkeleton, fingerprintSource, parseMapInitializer, parseWeakMapInitializer, analyzeBehavioralConst, type MemberEmission } from "./skeleton-emit.js";
import { convertFunctionBody, restructureClosures, internalSignature, arrowConstSignature, convertArrowConstBody } from "./convert-module.js";
import { convertInstanceClass, analyzeInlineIntersection } from "./convert-class.js";
import { ConversionUnsupported, type NumKind } from "./convert-expr.js";
import { convertInterfaceToClass, convertPublicInterface, convertErrorClass, convertTypeAliasCarrier, convertInternalInterfaceCarrier, convertUnionFlattenedCarrier, convertInlineIntersectionCarrier, analyzeUnionMembers, convertStringEnum, convertPortInterface, mapDalMemberType, mapPublicMemberType, isReferenceMapped, EXT_JSON_OBJECT_TYPE, EXT_JSON_EXCEPTION_TYPE, ENGINE_HELPERS, INT_BOX_TYPE, ORDERED_SET_TYPE,
  SPREAD_TYPE, FRAME_CARRIERS, MAP_ACCESS_TYPE, TYPE_ERROR_TYPE, LIST_CHAIN_TYPE, INTL_PART_TYPE, JS_DATE_TYPE, REGEX_EXEC_TYPE, SHAPE_READ_TYPE, JS_SCALAR_STRING_TYPE, JS_TRUTHY_TYPE, JS_STR_TYPE, escapeCarrierDocXml } from "./support-emit.js";
import { emitStatements } from "./csharp-emit.js";
import { structuralHash, loadLedger, lookupFragment } from "./fragments.js";
import { generateTargetRs } from "./rs-emit.js";
import { generateTargetGo } from "./go-emit.js";

export const PIPELINE_VERSION = "0.1.0-w01";

/** reference-repo key → sibling checkout resolution (§6.2 input). */
const REFERENCE_REPOS: Record<string, string> = {
  core: "primebrick-v3-core",
  decimal: "primebrick-decimal",
  dal: "primebrick-dal-v3",
  sdk: "primebrick-v3-sdk",
};

const TARGET_REPOS: Record<string, string> = {
  "core-cs": "primebrick-v3-core-cs",
  "dal-cs": "primebrick-v3-dal-cs",
  "sdk-cs": "primebrick-v3-sdk-cs",
};

export interface SymbolCoverage {
  readonly name: string;
  readonly status: "converted" | "fragment" | "shell-native" | "excluded" | "unresolved";
  readonly detail?: string;
}

export interface TargetCoverage {
  readonly source: string;
  readonly targetFile: string;
  readonly symbols: readonly SymbolCoverage[];
}

export interface GenerationResult {
  readonly target: ConversionTarget;
  readonly emittedText: string;
  readonly outputPath: string;
  readonly coverage: TargetCoverage;
}

export interface GenerationFailure {
  readonly target: ConversionTarget;
  readonly errors: readonly string[];
}

function resolveSibling(converterRoot: string, repoName: string): string {
  return path.resolve(converterRoot, "..", repoName);
}

/**
 * Run the full generation for one target. Pure: returns the text — writing
 * is the caller's decision (generate writes, verify compares, never mixed).
 */
export function generateTarget(converterRoot: string, target: ConversionTarget, resolution: ReadonlyMap<string, string> = new Map(), emittedFrameOwners?: Set<string>): GenerationResult | GenerationFailure {
  const errors: string[] = [];
  const refRepoName = REFERENCE_REPOS[target.referenceRepo];
  if (!refRepoName) return { target, errors: [`unknown referenceRepo '${target.referenceRepo}'`] };
  const targetRepoName = TARGET_REPOS[target.targetRepo];
  if (!targetRepoName) return { target, errors: [`unknown targetRepo '${target.targetRepo}'`] };

  setCurrentTargetNamespace(target.targetNamespace);
  const sourcePath = path.join(resolveSibling(converterRoot, refRepoName), target.source);
  if (!fs.existsSync(sourcePath)) return { target, errors: [`source not found: ${sourcePath}`] };
  const sourceText = fs.readFileSync(sourcePath, "utf8");
  const fingerprint = fingerprintSource(sourceText);

  // real-filesystem parsing — type-directed conversion needs REAL type
  // resolution: node type definitions (Buffer, node:crypto shapes) live in
  // the reference repo's node_modules, and in-memory isolation blinds the
  // checker (verified empirically: Buffer-typed receivers lost every idiom).
  // The source text still comes from the fingerprinted read — same bytes.
  // type environment — explicit typeRoots + types computed from the TARGET
  // reference repo's node_modules. Without this the ambient inclusion only
  // sees @types/* — bun-types (a standalone package, the CryptoHasher seam
  // type source) never resolves and every engine-seam chain degrades to
  // any, blinding every downstream type-directed idiom (verified empirically:
  // digest chains typed any, string methods passed verbatim). Explicit types
  // DISABLES automatic @types inclusion — every present package is listed.
  const refRoot = resolveSibling(converterRoot, refRepoName);
  const nmRoot = path.join(refRoot, "node_modules");
  const atTypesDir = path.join(nmRoot, "@types");
  const ambientTypes: string[] = [];
  if (fs.existsSync(atTypesDir)) {
    for (const entry of fs.readdirSync(atTypesDir)) {
      if (!entry.startsWith(".") && !entry.startsWith("@")) ambientTypes.push(entry);
    }
  }
  if (fs.existsSync(path.join(nmRoot, "bun-types"))) ambientTypes.push("bun-types");
  const project = new Project({
    compilerOptions: {
      target: 99, // ESNext — the reference repos target ES2022+, superset-safe
      strict: true,
      skipLibCheck: true,
      moduleResolution: 99 as never, // NodeNext — matches the reference repos
      typeRoots: [atTypesDir, nmRoot],
      types: ambientTypes,
    },
  });
  // overwrite: import-driven resolution can pull the same real file into
  // the project as a dependency of a prior target — the fingerprinted bytes
  // stay the authoritative text either way.
  const sf = project.createSourceFile(sourcePath, sourceText, { overwrite: true });
  const analysis = analyzeModule(sf);

  // NOTE — ordering invariant: the rename MUST precede every type-object capture
  // (the frame-shape scan below): ts-morph's language-service rename rewrites the
  // AST and the checker re-interns every type object — objects captured before
  // the mutation are stale references that never identity-match at use sites
  // (measured empirically round-15 W-F increment-7: pre-rename scan===use true,
  // post-rename the same node yields a different object).

  // member-type collision renames — a method whose PascalCase mirror collides
  // with a type name visible in the module poisons every type reference inside
  // the class: C# simple-name resolution finds the member group before any
  // type, and a method group is never a type (the round-15 W-B census family —
  // sequenceRowSpec ×18 CS0246). The rename runs on the in-memory AST through
  // ts-morph's language-service rename, so definition and every call site move
  // together exactly; the suffix is the mechanical disambiguator, documented,
  // never semantic invention.
  const moduleTypeNames = new Set(
    [
      ...analysis.interfaces.map((i) => i.getName()),
      ...analysis.typeAliases.map((a) => a.getName()),
      ...analysis.classes.map((c) => c.getName() ?? ""),
    ].filter((n) => n.length > 0),
  );
  for (const cls of analysis.classes) {
    for (const m of cls.getMethods()) {
      const mn = m.getName();
      if (!mn) continue;
      if (moduleTypeNames.has(pascal(mn))) {
        let candidate = `${mn}Method`;
        while (moduleTypeNames.has(pascal(candidate)) || cls.getMethods().some((sib) => sib.getName() === candidate)) {
          candidate = `${candidate}x`;
        }
        m.rename(candidate);
      }
    }
  }


  // string-literal union alias registration — the module-local structural
  // knowledge the type tables consume (transpile.registerStringUnionAliases).
  // Same detection predicate as the coverage loop below: union type alias
  // whose every constituent is a string literal. Registered BEFORE any
  // conversion/mapping work so every type position in carriers, signatures
  // and bodies resolves through it; reset per target — conversion is
  // strictly sequential.
  const frameCarrierEntries: (readonly [string, FrameShapeEntry])[] = [];
  // round-15 W-F — string-constraint positions per generic carrier, registered
  // assembly-scoped: the constraint oracle is the checker type object, never
  // the print — `K extends keyof TEntity & string` is an intersection whose
  // members include the string intrinsic, and keys are always strings at
  // runtime in this codebase (the ratified PropertyKey collapse). Defined at
  // function scope ahead of every consumer — the frame-scan structural
  // unification (increment-9) and the registration block below both consult
  // the same oracle.
  const stringishConstraint = (c: import("ts-morph").Type | undefined): boolean => {
    if (c === undefined) return false;
    if (c.isString()) return true;
    if (c.isIntersection()) return c.getIntersectionTypes().some((m) => m.isString());
    return false;
  };
  // round-15 W-F increment-15 W2 — notnull-ish constraint detection, parallel
  // to the string scan: `extends object` / `extends {}` are the TS spelling of
  // "never null" — the C# mirror `where T : notnull` is exactly that claim.
  const notnullishConstraint = (c: import("ts-morph").Type | undefined): boolean => {
    if (c === undefined) return false;
    const text = c.getText();
    return text === "object" || text === "{}";
  };
  // round-5 identity registries — compiler type objects captured alongside
  // the text keys: the annotation prints drift (alias expansion, import
  // qualification) where the interned type object is the same reference at
  // every use position (probe-verified). Identity is the precise oracle —
  // never two tables, one registry consulted two ways.
  const frameTypeObjects: object[] = [];
  const unionCaseTypeObjects: object[] = [];
  const unionCaseOwners = new Map<object, string>();
  const unionMemberNullable = new Map<string, boolean>();
  const unionMemberCollapsed = new Map<string, boolean>();
  {
    const unionNames: string[] = [];
    for (const alias of analysis.typeAliases) {
      const node = alias.getTypeNode();
      if (node?.getKind() === SyntaxKind.UnionType) {
        const parts = (node as import("ts-morph").UnionTypeNode).getTypeNodes();
        if (parts.length > 0 && parts.every((pt) => pt.getKind() === SyntaxKind.LiteralType && pt.getText().startsWith('"'))) {
          unionNames.push(alias.getName());
          continue;
        }
      }
      // round-15 W-E — checker-directed string-union detection. Indexed-access
      // aliases (`(typeof X)[keyof typeof X]` — the DalErrorCode census) carry
      // no literal-union SYNTAX, but the checker evaluates them to exactly the
      // string-literal union — compile-time-only either way, zero runtime
      // presence, the erasure doctrine identical. Type-directed, never text.
      const aliasType = alias.getType() as import("ts-morph").Type;
      if (aliasType.isUnion()) {
        const parts2 = aliasType.getUnionTypes();
        if (parts2.length > 0 && parts2.every((pt) => pt.isStringLiteral())) {
          unionNames.push(alias.getName());
        }
      }
    }
    registerStringUnionAliases(unionNames);

    // round-5 union-case identity registry — the discriminated object-literal
    // unions (the flattened-carrier family, same detection as the emission):
    // every constituent compiler type object registers for the member-access
    // identity probe. Narrowing never creates new object types — it filters
    // the same interned references, so the identity hit is exact.
    for (const alias of analysis.typeAliases) {
      const node = alias.getTypeNode();
      if (node?.getKind() !== SyntaxKind.UnionType) continue;
      const parts = (node as import("ts-morph").UnionTypeNode).getTypeNodes();
      const allObjectCases = parts.length > 0 && parts.every((pt) => pt.getKind() === SyntaxKind.TypeLiteral || pt.getKind() === SyntaxKind.TypeReference);
      if (!allObjectCases) continue;
      const aliasType = alias.getType() as import("ts-morph").Type;
      if (!aliasType.isUnion()) continue;
      for (const constituent of aliasType.getUnionTypes()) {
        unionCaseTypeObjects.push(constituent.compilerType as object);
        unionCaseOwners.set(constituent.compilerType as object, alias.getName());
      }
      // round-7 — the nullability facts of the SAME merge the emission
      // consumes: a member present in every case and never optional is
      // non-nullable in the flattened carrier; anything else nullable.
      // The extraction machinery consults exactly this registry, never a
      // recomputation — never two tables.
      // bounded to the flattened-carrier emission family: unions whose cases
      // reference utility types (Pick et al. — the Queryable family) never
      // flatten, so no carrier nullability facts can exist for them. The skip
      // is consistent-by-construction: convertUnionFlattenedCarrier consumes
      // the SAME analysis and would fail the same way at emission — anything
      // that flattens registers, anything that does not is never consulted.
      try {
        const ua = analyzeUnionMembers(alias);
        for (const [memberName, info] of ua.merged) {
          unionMemberNullable.set(`${alias.getName()}.${memberName}`, info.question || info.inCases < ua.caseCount);
          // round-15 W-F — the collapse registry, the exact reproduction of
          // the carrier emission oracle (convertUnionFlattenedCarrier): the
          // member flattens to object? iff the distinct constituent types
          // diverge AND are not all string-ish. The cast restoration consults
          // this — casts land only where the carrier truly collapsed, never
          // on uniform members (the round-7 anti-blanket precision doctrine).
          const distinct = [...info.types];
          unionMemberCollapsed.set(`${alias.getName()}.${memberName}`, distinct.length > 1 && !distinct.every((tt) => /^".*"$/.test(tt) || isStringUnionAlias(tt)));
        }
      } catch {
        // non-carrier family — no facts to register
      }
    }

    // transparent type-alias mirrors — aliases that are neither unions nor
    // object-literal carriers (those families emit types through their own
    // conversion paths). When the expansion text fully resolves through the
    // generalized table, positions carrying the alias name resolve to the
    // same mirror and the alias emits nothing — the zero-runtime-presence
    // doctrine exactly like the union family. Ordering matters: union
    // aliases register FIRST because expansions may reference them
    // (Partial<Record<SequenceSezToken, string>> — the measured case).
    const mirrors = new Map<string, string>();
    for (const alias of analysis.typeAliases) {
      const node = alias.getTypeNode();
      if (!node) continue;
      if (node.getKind() === SyntaxKind.UnionType) continue;
      if (node.getKind() === SyntaxKind.TypeLiteral) continue;
      // brand-intersection erasure — `string & { readonly [brand]: ... }` is
      // TypeScript's compile-time-only branding idiom: the brand object is a
      // phantom with zero runtime existence in the reference itself (values
      // ARE plain strings at runtime — the intersection only narrows
      // assignability). Erasure to the underlying primitive is therefore
      // EXACT, never a bet: every position carrying the alias name carries
      // the primitive mirror, and the alias emits nothing.
      if (node.getKind() === SyntaxKind.IntersectionType) {
        const members = (node as import("ts-morph").IntersectionTypeNode).getTypeNodes();
        const primitive = members.find((mm) => mm.getKind() === SyntaxKind.StringKeyword || mm.getKind() === SyntaxKind.NumberKeyword || mm.getKind() === SyntaxKind.BooleanKeyword);
        if (primitive) {
          const primMirror = mapType(primitive.getText());
          if (primMirror !== null) {
            mirrors.set(alias.getName(), primMirror);
            continue;
          }
        }
      }
      // `symbol` type alias erasure — the TS symbol type is an opaque unique
      // value; positions carrying it erase to object exactly like the
      // sentinel emission (reference identity is the only semantics).
      if (node.getKind() === SyntaxKind.SymbolKeyword || node.getText().trim() === "symbol") {
        mirrors.set(alias.getName(), "object");
        continue;
      }
      const expansion = node.getText().replace(/\/\*\*[^]*?\*\//g, " ").replace(/\s+/g, " ").trim();
      if (expansion === alias.getName()) continue;
      const mirror = mapType(expansion);
      if (mirror !== null && mirror !== "object?" && mirror !== expansion) {
        mirrors.set(alias.getName(), mirror);
      }
    }
    // imported alias mirrors — cross-module transparent aliases (round-15
    // W-B): a type alias owned by a sibling reference module is compile-time
    // only no matter which file references it — the importing module's
    // positions carry the same erasure. Resolution is type-directed through
    // the import chain (aliased symbol → its alias declaration), never a
    // name match. SequenceBound (entity-decorators) erases to the flattened
    // SequenceDecl carrier exactly like in the owner module; the generic
    // expansions (Partial<Record<...>> — core's SequencePartitions) resolve
    // through the same mapType oracle as the local family.
    for (const importDecl of sf.getImportDeclarations()) {
      for (const named of importDecl.getNamedImports()) {
        const localName = named.getName();
        if (mirrors.has(localName)) continue;
        const sym = named.getNameNode().getSymbol();
        const aliasedSym = sym?.getAliasedSymbol();
        const aliasedDecl = aliasedSym?.getDeclarations()[0];
        if (!aliasedDecl) continue;
        if (aliasedDecl.getKind() === SyntaxKind.TypeAliasDeclaration) {
          const aliasNode = (aliasedDecl as import("ts-morph").TypeAliasDeclaration).getTypeNode();
          if (!aliasNode) continue;
          // round-15 W-D — cross-module union-case registration. The member-access
          // identity probe consumes ONLY compiler type objects registered in this
          // module's ctx; an object-union alias IMPORTED from a sibling target
          // (FilterExpr/FieldProjector/SortingExpr/GroupByOperand — declared in
          // dsl.ts, consumed in query-builder.ts) never registered, so receivers
          // typed by it fell through to the tree-probe cast (the CS0030 family —
          // the impossible ExtJsonObject cast on carrier-typed receivers). The
          // registration is identity-metadata only — the checker interns the
          // constituent type objects across the import boundary, so the probe hit
          // is exact; emission is untouched (the owner module already emits the
          // flattened carrier the member access resolves against).
          if (aliasNode.getKind() === SyntaxKind.UnionType) {
            const uParts = (aliasNode as import("ts-morph").UnionTypeNode).getTypeNodes();
            const uAllObject = uParts.length > 0 && uParts.every((pt) => pt.getKind() === SyntaxKind.TypeLiteral || pt.getKind() === SyntaxKind.TypeReference);
            if (uAllObject) {
              const uAliasType = (aliasedDecl as import("ts-morph").TypeAliasDeclaration).getType() as import("ts-morph").Type;
              if (uAliasType.isUnion()) {
                // round-15 wave-G inc-7 — the union-carrier TYPE POSITION
                // cross-assembly qualification (the measured SequenceDirective
                // family, sequenceSpecFor signature — the CS0246 census). The
                // owner module emits the flattened carrier in its own assembly;
                // the union-registration below covers member-access identity
                // only, and the generic alias fallthrough never maps a union
                // of literals — so type positions in the consuming module fell
                // to the verbatim passthrough and compiled against a type that
                // does not exist in this assembly. Same ownership oracle as the
                // interface/class branch below — never a second rule.
                {
                  const uDeclPath = aliasedDecl.getSourceFile().getFilePath().replace(/\\/g, "/");
                  if (uDeclPath.includes("/primebrick-v3-core/") && target.targetRepo !== "core-cs" && !(localName in FRAME_CARRIERS)) {
                    mirrors.set(localName, `global::PrimeBrick.Core.${aliasedSym?.getName() ?? localName}`);
                  }
                }
                const uOwner = aliasedSym?.getName() ?? localName;
                for (const constituent of uAliasType.getUnionTypes()) {
                  const ct = constituent.compilerType as object;
                  if (!unionCaseTypeObjects.some((c) => c === ct)) unionCaseTypeObjects.push(ct);
                  if (!unionCaseOwners.has(ct)) unionCaseOwners.set(ct, uOwner);
                }
                try {
                  const ua = analyzeUnionMembers(aliasedDecl as import("ts-morph").TypeAliasDeclaration);
                  for (const [memberName, info] of ua.merged) {
                    const key = `${uOwner}.${memberName}`;
                    if (!unionMemberNullable.has(key)) unionMemberNullable.set(key, info.question || info.inCases < ua.caseCount);
                    // round-15 W-F — the collapse facts travel the same
                    // cross-module channel (never two tables): the consuming
                    // module gates the cast restoration on the exact oracle
                    // the owner module's carrier emission consumes.
                    if (!unionMemberCollapsed.has(key)) {
                      const xdistinct = [...info.types];
                      unionMemberCollapsed.set(key, xdistinct.length > 1 && !xdistinct.every((tt) => /^".*"$/.test(tt) || isStringUnionAlias(tt)));
                    }
                  }
                } catch {
                  // non-carrier union — no nullability facts to register
                }
              }
            }
          }
          if (aliasNode.getKind() === SyntaxKind.IntersectionType) {
            const members = (aliasNode as import("ts-morph").IntersectionTypeNode).getTypeNodes();
            const nonLiteral = members.filter((mm) => mm.getKind() !== SyntaxKind.TypeLiteral);
            if (nonLiteral.length === 1) {
              // carrier-intersection erasure — the owner module phase-flattens
              // the literal members INTO the carrier (the ratified flattened-
              // carrier doctrine); positions erase to the carrier mirror exactly.
              const carrierMirror = mapType(nonLiteral[0]!.getText()) ?? nonLiteral[0]!.getText();
              mirrors.set(localName, carrierMirror);
              continue;
            }
          }
          const expansion = aliasNode.getText().replace(/\/\*\*[^]*?\*\//g, " ").replace(/\s+/g, " ").trim();
          if (expansion === localName) continue;
          const mirror = mapType(expansion);
          if (mirror !== null && mirror !== "object?" && mirror !== expansion) {
            mirrors.set(localName, mirror);
          }
          continue;
        }
        // cross-assembly type ownership (round-15 W-B) — an imported type whose
        // declaration lives in a converted CORE module materializes in the core
        // assembly; positions in this module reference the qualified mirror.
        // Type-directed exactly like the alias family: the checker resolves the
        // symbol identity through the import chain, never a name match. Bounded
        // to declarations physically inside primebrick-v3-core sources — the
        // only cross-assembly owner the census measured (SequencePattern);
        // same-namespace owners need no qualification, non-target modules must
        // never gain a phantom reference (the crypto seam family stays loud).
        if (aliasedDecl.getKind() === SyntaxKind.InterfaceDeclaration || aliasedDecl.getKind() === SyntaxKind.ClassDeclaration) {
          const declPath = aliasedDecl.getSourceFile().getFilePath().replace(/\\/g, "/");
          // cross-package imports resolve to the built .d.ts (dist/), not the
          // source — the ownership identity is the reference REPOSITORY, so
          // the match is on the repo path segment, never the inner layout
          // (probe-verified: SequencePattern → primebrick-v3-core/dist/…d.ts).
          // frame-carrier-owned names never qualify: the curated registry
          // emits those carriers INSIDE this assembly (entity-meta shapes —
          // RelationFacet/DictFacet are core-TYPE positions in the reference
          // but the conversion owns them as transitional frame carriers
          // until core entity-meta converts — the batch-12 ledgered seam).
          if (declPath.includes("/primebrick-v3-core/") && target.targetRepo !== "core-cs" && !(localName in FRAME_CARRIERS)) {
            mirrors.set(localName, `global::PrimeBrick.Core.${aliasedSym?.getName() ?? localName}`);
          }
        }
      }
    }
    registerAliasedTypeMirrors(mirrors);

    // anonymous-shape frame carriers (round-4 machinery) — type literals in
    // signature positions materialize as carriers. Registration is
    // failure-driven BY CONSTRUCTION: a shape the tables already map never
    // registers, so already-converting modules emit zero new carriers.
    // Dedup is structural (the parseReviveInterval/reviveAdvanceSpec shared
    // return materializes exactly one carrier — required for correctness:
    // distinct types for the same shape would fail the cross-assignments
    // inside the converted bodies). Naming is first-encounter contextual —
    // deterministic because conversion order is deterministic.
    frameCarrierEntries.length = 0;
    {
      const frameEntries = frameCarrierEntries;
      // round-15 W-F increment-9 — object-shaped alias inventory for the
      // structural unification. In TypeScript a type alias of an object shape
      // is TRANSPARENT: the alias and any inline occurrence of the same shape
      // are one type, assignable both ways (the measured FieldRef family —
      // dsl.ts:44 `{ entity: EntityClass; key: K }` vs the inline param shape
      // of fleIsSecuredRef query-builder.ts:38). The frame machinery minting
      // a second nominal class for the inline occurrence breaks every cross-
      // assignment in C#'s nominal typing (QueryBuilder.cs:261/916 CS1503
      // census) — and no boundary cast can repair it (unrelated classes have
      // no conversion, CS0030). The unification consults the DECLARATIONS —
      // module-local aliases plus the import-reachable ones (same traversal
      // as the W-F string-constraint import registration): conversion order
      // never matters because the facts are static.
      interface AliasShapeInfo {
        readonly name: string;
        readonly typeParams: readonly string[];
        readonly stringishParams: readonly boolean[];
        readonly members: readonly { name: string; typeText: string; optional: boolean }[];
      }
      const aliasShapes: AliasShapeInfo[] = [];
      const collectAliasShapes = (alias: import("ts-morph").TypeAliasDeclaration): void => {
        const aNode = alias.getTypeNode();
        if (aNode?.getKind() !== SyntaxKind.TypeLiteral) return;
        const tps = alias.getTypeParameters();
        const members: { name: string; typeText: string; optional: boolean }[] = [];
        let dataShape = true;
        for (const m of (aNode as import("ts-morph").TypeLiteralNode).getMembers()) {
          if (m.getKind() !== SyntaxKind.PropertySignature) { dataShape = false; break; }
          const ps = m as import("ts-morph").PropertySignature;
          const tn = ps.getTypeNode();
          if (!tn) { dataShape = false; break; }
          members.push({ name: ps.getName(), typeText: tn.getText(), optional: ps.hasQuestionToken() });
        }
        if (!dataShape || members.length === 0) return;
        if (aliasShapes.some((a) => a.name === alias.getName())) return;
        aliasShapes.push({
          name: alias.getName(),
          typeParams: tps.map((tp) => tp.getName()),
          stringishParams: tps.map((tp) => stringishConstraint(tp.getType().getConstraint())),
          members,
        });
      };
      for (const alias of analysis.typeAliases) collectAliasShapes(alias);
      for (const importDecl of sf.getImportDeclarations()) {
        const modSf = importDecl.getModuleSpecifierSourceFile();
        if (modSf === undefined) continue;
        for (const alias of modSf.getTypeAliases()) collectAliasShapes(alias);
      }
      /** structural unification oracle — the candidate literal members match
       *  an alias shape when member names/count/optionality are identical and
       *  every member type either matches verbatim or binds a bare type
       *  parameter consistently. Returns the instantiated carrier reference
       *  (`FieldRef<object?, string>`) or undefined — never a partial match:
       *  structural identity in the reference is all-or-nothing. */
      const unifyWithAliasCarrier = (candidateMembers: readonly FrameShapeMember[]): string | undefined => {
        const stripImport = (x: string) => x.replace(/import\("[^"]*"(?:,\s*\{[^}]*\})?\)\./g, "").replace(/import\("[^"]*"\)\./g, "").trim();
        for (const ash of aliasShapes) {
          if (ash.members.length !== candidateMembers.length) continue;
          const bindings = new Map<string, string>();
          let matched = true;
          for (const am of ash.members) {
            const cm = candidateMembers.find((c) => c.name === am.name);
            if (!cm || cm.optional !== am.optional) { matched = false; break; }
            const at = stripImport(am.typeText);
            const ct = stripImport(cm.typeText);
            if (ash.typeParams.includes(at)) {
              const bound = bindings.get(at);
              if (bound !== undefined && bound !== ct) { matched = false; break; }
              bindings.set(at, ct);
            } else if (at !== ct) { matched = false; break; }
          }
          if (!matched) continue;
          if (ash.typeParams.length === 0) return ash.name;
          const args = ash.typeParams.map((tp, ti) => {
            const bound = bindings.get(tp);
            if (bound === undefined || bound === "any" || bound === "unknown") {
              // phantom positions (TEntity never appears in a member) and
              // evaporated bindings fill by the constraint doctrine — string
              // in string-constrained positions exactly, object? otherwise.
              return ash.stringishParams[ti] === true ? "string" : "object?";
            }
            return bound;
          });
          return `${ash.name}<${args.join(", ")}>`;
        }
        return undefined;
      };
      const considerTypeNode = (node: import("ts-morph").TypeNode | undefined, contextName: string): void => {
        if (!node) return;
        const literals: import("ts-morph").TypeLiteralNode[] = [];
        if (node.getKind() === SyntaxKind.TypeLiteral) {
          literals.push(node as import("ts-morph").TypeLiteralNode);
        } else if (node.getKind() === SyntaxKind.UnionType) {
          for (const part of (node as import("ts-morph").UnionTypeNode).getTypeNodes()) {
            if (part.getKind() === SyntaxKind.TypeLiteral) literals.push(part as import("ts-morph").TypeLiteralNode);
            else {
              // round-15 W-F increment-9 — non-literal union parts recurse:
              // `Record<string, { old: unknown; new: unknown }> | null` (the
              // measured audit-params delta census) carries the nested shape
              // inside the reference part — the literal-only filter never
              // reached it and the member position dangled the un-emitted
              // carrier name. Recursion terminates by construction: union
              // parts are finite trees, never self-referential anonymously.
              considerTypeNode(part, contextName);
            }
          }
        } else if (node.getKind() === SyntaxKind.ArrayType) {
          // array-of-literal composition — `{…}[]` is the shape of the
          // uniqueConflictGroups return (the measured increment-7 census):
          // the element literal is the registrable shape; the array layer
          // composes at the mapping tables exactly like every other element
          // type (mapType strips `[]` and recurses into the same registry).
          const el = (node as import("ts-morph").ArrayTypeNode).getElementTypeNode();
          if (el.getKind() === SyntaxKind.TypeLiteral) literals.push(el as import("ts-morph").TypeLiteralNode);
        } else if (node.getKind() === SyntaxKind.TypeReference) {
          // round-15 W-F increment-9 — type-reference ARGUMENTS are scan
          // positions too: `Record<string, { auditableType?: unknown; sqlName:
          // string }>` (the measured entityUpdatedAt meta param) carries the
          // value shape inside the application — never a bare literal in the
          // node tree's top positions, so the recursion below never visited
          // it and the member position evaporated to Dictionary<string,
          // object?> while the reference carries sqlName: string typed
          // (Repository.cs:1313 census). The emission-side machinery already
          // resolves nested literals through the SAME registry (the
          // support-emit dynamic frame lookup and the Record<string,{frame}>
          // recursion) — only the scan position was missing. Recursion
          // terminates by construction: type arguments are finite trees.
          for (const targ of (node as import("ts-morph").TypeReferenceNode).getTypeArguments()) {
            considerTypeNode(targ, contextName);
          }
        }
        for (const lit of literals) {
          // round-15 wave-G inc-6c — key convergence with the checker print:
          // the structural resolution strips inner ` | undefined` wholesale
          // (its documented precision choice), so a shape whose member is
          // explicitly typed `X | undefined` — custody in sealSecuredValues
          // measured — registers under a key the checker-print lookup never
          // reproduces, and the parameter position stays unmapped forever.
          // The scan key strips identically: one canonical key form, never
          // two realities for the same shape.
          const normalized = normalizeTypeText(lit.getText()).replace(/ \| undefined/g, "");
          if (frameEntries.some(([k]) => k === normalized)) continue;
          let alreadyMapped = false;
          try { typeNodeToCs(normalized); alreadyMapped = true; } catch { /* unmapped — the candidate */ }
          if (alreadyMapped) continue;
          const members: FrameShapeMember[] = [];
          let dataShape = true;
          for (const m of lit.getMembers()) {
            if (m.getKind() !== SyntaxKind.PropertySignature) { dataShape = false; break; }
            const ps = m as import("ts-morph").PropertySignature;
            const tn = ps.getTypeNode();
            if (!tn) { dataShape = false; break; }
            // round-15 W-F increment-7 — indexed-access member types carry
            // the checker expansion, never the opaque node text. The node
            // text `EntityPersistenceMeta["columns"][string][]` has no
            // table mapping by construction (the indexed-access family);
            // the checker print IS the column shape — the megaframe keys
            // are probe-exact against it once import-qualification and the
            // optional-position undefined residue strip (both measured).
            // Detection is by node kind — failure-driven tables never enter
            // the decision (mapDalMemberType never throws by contract).
            let memberText = tn.getText();
            {
              const hasIndexedAccess = (n: import("ts-morph").TypeNode): boolean => {
                if (n.getKind() === SyntaxKind.IndexedAccessType) return true;
                if (n.getKind() === SyntaxKind.ArrayType) return hasIndexedAccess((n as import("ts-morph").ArrayTypeNode).getElementTypeNode());
                return false;
              };
              if (hasIndexedAccess(tn)) {
                const printed = tn.getType().getText(tn)
                  .replace(/import\("[^"]*"(?:,\s*\{[^}]*\})?\)\./g, "")
                  .replace(/import\("[^"]*"\)\./g, "");
                memberText = normalizeTypeText(printed).replace(/ \| undefined/g, "").replace(/;\s+\}/g, " }");
              }
            }
            members.push({ name: ps.getName(), typeText: memberText, optional: ps.hasQuestionToken() });
          }
          if (!dataShape) continue;
          // round-15 W-D — ownership vs identity split. The interned type
          // object registers ALWAYS (this module's member-access identity
          // probe consults it regardless of who owns the emission — the
          // checker interns the object across the import boundary). Emission
          // ownership instead is run-scoped first-wins: a shape an earlier
          // module already registered never re-emits — the member positions
          // resolve to the owner name through the registry lookup, so cross-
          // module flows (VectorSearchOptions.lexical → VectorHybridInput
          // .lexical, assigned directly in the reference) type-check exactly.
          frameTypeObjects.push((lit.getType() as import("ts-morph").Type).compilerType as object);
          if (frameShapeCarrier(normalized) === undefined) {
            // round-15 W-F increment-9 — structural unification BEFORE minting:
            // an inline shape structurally identical to an object-shaped alias
            // is the SAME type in the reference (aliases are transparent in
            // TypeScript) — the carrier must be the alias's own, never a fresh
            // frame. Registered without emission: the alias carrier class
            // already exists through its own conversion path. The registry
            // entry carries the candidate's concrete member types — downstream
            // member-access typing consumes them identically.
            const unified = unifyWithAliasCarrier(members);
            if (unified !== undefined) {
              registerFrameShapeCarriers([[normalized, { carrierName: unified, members }]]);
            } else {
            let ownedName = contextName;
            if (frameCarrierNameInUse(ownedName)) {
              let suffix = 2;
              while (frameCarrierNameInUse(`${ownedName}${suffix}`)) suffix++;
              ownedName = `${ownedName}${suffix}`;
            }
            frameEntries.push([normalized, { carrierName: ownedName, members, ownerNamespace: target.targetNamespace }]);
            // registration must be visible IMMEDIATELY within this same scan:
            // a shape first encountered here can re-occur in a later member
            // position of the same module — first-wins inside the run.
            registerFrameShapeCarriers([[normalized, { carrierName: ownedName, members, ownerNamespace: target.targetNamespace }]]);
            }
          }
          // round-15 W-D — nested-inline-shape recursion. Members typed by
          // their own inline object literal (the SelectQueryInput.vectorOrder/
          // lexical census family) materialize as carriers too — otherwise the
          // member position falls to object? and every access tree-probes
          // (the CS0030 cast family). Recursion runs whether or not this shape
          // is emission-owned here: the nested shapes' identity registration is
          // this module's probe need regardless. Recursion terminates by
          // construction: inline type literals are finite trees — a recursive
          // reference is impossible without a named alias, and aliases never
          // inline.
          for (const m of lit.getMembers()) {
            if (m.getKind() !== SyntaxKind.PropertySignature) continue;
            const mps = m as import("ts-morph").PropertySignature;
            const mtn = mps.getTypeNode();
            if (!mtn) continue;
            considerTypeNode(mtn, `${contextName.replace(/Frame$/, "")}${pascal(mps.getName())}Frame`);
          }
        }
      };
      for (const fn of [...analysis.internalFunctions, ...analysis.exportedFunctions]) {
        const fnName = pascal(fn.getName() ?? "anonymous");
        considerTypeNode(fn.getReturnTypeNode(), `${fnName}Frame`);
        for (const param of fn.getParameters()) {
          considerTypeNode(param.getTypeNode(), `${fnName}${pascal(param.getName())}Frame`);
        }
      }
      // round-15 W-D — type-alias member scanning. Object-shaped aliases
      // convert through their own carrier path, so the OUTER literal never
      // registers here — but members typed by nested inline literals (the
      // measured SelectQueryInput/lexical/vectorOrder family) materialize
      // through the same registry, or the member positions fall to object?.
      for (const alias of analysis.typeAliases) {
        const aNode = alias.getTypeNode();
        if (aNode?.getKind() !== SyntaxKind.TypeLiteral) continue;
        for (const m of (aNode as import("ts-morph").TypeLiteralNode).getMembers()) {
          if (m.getKind() !== SyntaxKind.PropertySignature) continue;
          const mps = m as import("ts-morph").PropertySignature;
          const mtn = mps.getTypeNode();
          if (!mtn) continue;
          considerTypeNode(mtn, `${alias.getName()}${pascal(mps.getName())}Frame`);
        }
      }
      // round-15 W-F increment-7 — class-method signatures scan. The scan
      // covered module functions and type-alias members only, so a shape
      // appearing ONLY in a class-method signature never registered a
      // carrier: annotationToCs threw loud on the type literal and the
      // method was silently absent from the emitted class while its call
      // sites kept referencing it — the measured method-placement root
      // (Repository.uniqueConflictGroups/emitEntityEvent, 20/59 census
      // sites counting the phantom inference cascade). Same positions as
      // the module functions (return + parameters), same naming doctrine.
      for (const cls of analysis.classes) {
        for (const meth of cls.getMethods()) {
          const methName = pascal(meth.getName() ?? "anonymous");
          considerTypeNode(meth.getReturnTypeNode(), `${methName}Frame`);
          for (const param of meth.getParameters()) {
            considerTypeNode(param.getTypeNode(), `${methName}${pascal(param.getName())}Frame`);
          }
          // round-15 wave-G inc-7 — local arrow annotations inside method
          // bodies (the measured sequenceSpecFor base-helper census:
          // `ctx: { partitions: SequencePartitions; at?: Date }` at
          // repository.ts:1911). The scan never descended into bodies, so
          // object-literal parameter shapes of local arrows dangled unmapped
          // even though the frame registry and the emission-side resolution
          // already exist. Same positions doctrine as the method level
          // (return + parameters), scanned AFTER the method's own positions
          // so first-wins ordering for outer shapes is bit-for-bit preserved;
          // emission stays demand-driven through the scan gate, registration
          // alone never materializes a carrier.
          for (const arrow of meth.getDescendantsOfKind(SyntaxKind.ArrowFunction)) {
            considerTypeNode(arrow.getReturnTypeNode(), `${methName}ArrowFrame`);
            for (const param of arrow.getParameters()) {
              considerTypeNode(param.getTypeNode(), `${methName}${pascal(param.getName())}Frame`);
            }
          }
        }
      }
      registerFrameShapeCarriers(frameEntries);
    }
  }

  const coverageSymbols: SymbolCoverage[] = [];
  const members: MemberEmission[] = [];

  // conversion context sets — the module shape drives every type-directed rule.
  // Exported function names join the renaming set: same-module exported
  // functions emit PascalCase exactly like internal ones, so call sites must
  // rewrite identically — the batch-12 isEntityClass/syncImplicitEntityColumns
  // census family (definitions PascalCase, call sites verbatim camelCase —
  // CS0103). Shell-seam shadowing semantics are unaffected: a local function
  // of either visibility shadows the import exactly the same way.
  const internalNames = new Set(
    [...analysis.internalFunctions, ...analysis.exportedFunctions]
      .map((f) => f.getName() ?? "")
      .filter((n) => n.length > 0),
  );
  // arrow-function module consts convert as internal static methods — their
  // names join the same resolution channel so call sites rewrite PascalCase
  // exactly like function-declaration calls (pad2 → Pad2).
  for (const c of analysis.moduleConsts) {
    if (c.initializerKind === "ArrowFunction" && !c.isExternalEngineBinding) internalNames.add(c.name);
  }
  const constNames = new Set(analysis.moduleConsts.filter((c) => !c.isExternalEngineBinding).map((c) => c.name));
  const ifaceNames = new Set(analysis.interfaces.map((i) => i.getName()));
  // §6.5 cross-target resolution — imported converted symbols resolve to
  // their manifest placement. Self-symbols are excluded: a module's own
  // exports resolve through the internal channel, never the import one.
  const selfExports = new Set(analysis.exportedFunctions.map((f) => f.getName() ?? ""));
  const importedSymbols = new Map<string, string>();
  for (const [sym, placement] of resolution) {
    if (!selfExports.has(sym)) importedSymbols.set(sym, placement);
  }
  // round-15 wave-G inc-6c — import-alias re-keying. The resolution table is
  // keyed by EXPORTED names, but the importing module binds them under LOCAL
  // names: `import { FleCustodyNotConfiguredError as CustodyNotConfigured }`
  // (the measured field-write-path family) makes every reference textually
  // the alias, never the export. The import declaration IS the compiler's
  // own binding evidence — the local name resolves to the same placement,
  // never a name guess.
  for (const importDecl of sf.getImportDeclarations()) {
    for (const named of importDecl.getNamedImports()) {
      // ts-morph binding direction (probe-measured on the field-write-path
      // import): getName() is the EXPORTED name; the local reference name
      // lives in the alias node when the `as` rename is present.
      const exportedName = named.getName();
      const localName = named.getAliasNode()?.getText() ?? exportedName;
      if (localName !== exportedName && !importedSymbols.has(localName)) {
        const placement = resolution.get(exportedName);
        if (placement !== undefined && !selfExports.has(localName)) importedSymbols.set(localName, placement);
      }
    }
  }
  // converted-interface member keysets — object-literal shape resolution.
  // Type aliases join the registry: object-shaped aliases convert to the
  // same carrier idiom, and the frame carriers are object shapes too.
  const interfaceMembers = new Map<string, readonly string[]>();
  for (const iface of analysis.interfaces) {
    interfaceMembers.set(iface.getName(), iface.getProperties().map((pr) => pr.getName()));
  }
  for (const alias of analysis.typeAliases) {
    const typeNode = alias.getTypeNode();
    if (typeNode?.getKind() === SyntaxKind.TypeLiteral) {
      interfaceMembers.set(alias.getName(), (typeNode as import("ts-morph").TypeLiteralNode).getMembers()
        .filter((memberItem) => memberItem.getKind() === SyntaxKind.PropertySignature)
        .map((memberItem) => (memberItem as import("ts-morph").PropertySignature).getName()));
    }
  }
  // frame carriers — the curated anonymous-shape registry: keysets drive
  // the object-literal direction exactly like declared carriers.
  interfaceMembers.set("EntitySchemaMeta", ["tableSchema", "tableName"]);
  interfaceMembers.set("SchemaDomainViolationDetails", ["entity", "schema", "allowed"]);
  interfaceMembers.set("ReasonCompanionOfFrame", ["ownerTable", "parentField", "kind"]);
  interfaceMembers.set("AsSqlFrame", ["as", "sql"]);
  interfaceMembers.set("JoinOptionsFrame", ["castRightTo", "castLeftTo", "rightExpr"]);
  interfaceMembers.set("JoinOptionsInputFrame", ["castRightTo", "castLeftTo", "rightExpr", "alias", "display", "projections"]);
  // batch-9 mega-frame — the per-column persistence meta: probe-exact member
  // list of the indexed-access-resolved shape. Nested frames keysetted too.
  interfaceMembers.set("EntityPersistenceColumnMeta", [
    "propertyKey", "sqlName", "isKey", "isUnique", "uniques", "nullable", "nullableAuthored",
    "pgType", "jsType", "defaultSql", "length", "precision", "scale", "inferredPgType",
    "usePostgresIdentity", "isAuditable", "auditableType", "isDeletable", "deletableType",
    "isSynchronizable", "synchronizableType", "isClone", "cloneType", "refEntity", "seqBound",
    "ianaOf", "reasonOf", "writeMode", "fieldSecured", "securedHot", "personalData",
    "ownershipEdge", "castInJoin", "isPartition", "partitionOpts", "isRetention", "retentionOpts",
  ]);
  interfaceMembers.set("UniqueMembershipFrame", ["name", "order"]);
  interfaceMembers.set("IndexGroupColFrame", ["sqlName", "order", "sort", "nulls"]);
  interfaceMembers.set("IndexGroupFrame", ["cols", "using", "opclass", "where", "with"]);
  interfaceMembers.set("ReasonVocabularyOfFrame", ["ownerTable", "parentField"]);
  interfaceMembers.set("CalculatedMetaFrame", ["propertyKey", "sqlName", "expr", "pgType", "nullable"]);
  interfaceMembers.set("PartitionDeclFrame", ["column", "interval", "keepTable", "premake"]);
  interfaceMembers.set("RetentionDeclFrame", ["column", "duration"]);
  interfaceMembers.set("PartitionChildOfDeclFrame", ["parentTable", "parentSchema", "refColumn", "parentRefColumn"]);
  interfaceMembers.set("IndexDeclFrame", ["name", "columns", "using", "opclass", "where", "sort", "nulls", "with", "expressions", "isUnique"]);
  interfaceMembers.set("IndexSpecColFrame", ["sqlName", "sort", "nulls"]);
  interfaceMembers.set("ForeignKeyDeclFrame", ["column", "refSchema", "refTable", "refColumn", "onDelete", "onUpdate", "name"]);
  interfaceMembers.set("RetentionOptsFrame", ["duration"]);
  // discriminated-union flattened carriers — the subset-match direction uses
  // the UNION of all case members: any case literal subset-matches its own
  // union carrier. Sibling-carrier reference cases contribute their members.
  for (const alias of analysis.typeAliases) {
    const atn = alias.getTypeNode();
    if (atn?.getKind() !== SyntaxKind.UnionType) continue;
    const parts = (atn as import("ts-morph").UnionTypeNode).getTypeNodes();
    if (!parts.every((pt) => pt.getKind() === SyntaxKind.TypeLiteral || pt.getKind() === SyntaxKind.TypeReference)) continue;
    const allMembers = new Set<string>();
    for (const pt of parts) {
      let ms: readonly import("ts-morph").TypeElementTypes[] = [];
      if (pt.getKind() === SyntaxKind.TypeLiteral) ms = (pt as import("ts-morph").TypeLiteralNode).getMembers();
      else {
        const refText = pt.getText().replace(/<[^>]*>$/, "").trim();
        const sib = sf.getTypeAlias(refText)?.getTypeNode();
        if (sib?.getKind() === SyntaxKind.TypeLiteral) ms = (sib as import("ts-morph").TypeLiteralNode).getMembers();
      }
      for (const m of ms) if (m.getKind() === SyntaxKind.PropertySignature) allMembers.add((m as import("ts-morph").PropertySignature).getName());
    }
    if (allMembers.size > 0) interfaceMembers.set(alias.getName(), [...allMembers]);
  }
  const genericCarriers = new Map<string, number>();
  const stringParamEntries: (readonly [string, readonly boolean[]])[] = [];
  for (const alias of analysis.typeAliases) {
    const tps = alias.getTypeParameters();
    if (tps.length > 0) {
      genericCarriers.set(alias.getName(), tps.length);
      stringParamEntries.push([alias.getName(), tps.map((tp) => stringishConstraint(tp.getType().getConstraint()))] as const);
    }
  }
  for (const iface of analysis.interfaces) {
    const tps = iface.getTypeParameters();
    if (tps.length > 0) {
      genericCarriers.set(iface.getName(), tps.length);
      stringParamEntries.push([iface.getName(), tps.map((tp) => stringishConstraint(tp.getType().getConstraint()))] as const);
    }
  }
  registerGenericCarrierStringParams(stringParamEntries);
  // W2 — the parallel notnull scan over the same declarations, same facts.
  {
    const notnullEntries: (readonly [string, readonly boolean[]])[] = [];
    for (const alias of analysis.typeAliases) {
      const tps = alias.getTypeParameters();
      if (tps.length > 0) notnullEntries.push([alias.getName(), tps.map((tp) => notnullishConstraint(tp.getType().getConstraint()))] as const);
    }
    for (const iface of analysis.interfaces) {
      const tps = iface.getTypeParameters();
      if (tps.length > 0) notnullEntries.push([iface.getName(), tps.map((tp) => notnullishConstraint(tp.getType().getConstraint()))] as const);
    }
    registerGenericCarrierNotnullParams(notnullEntries);
  }
  // round-15 W-F — import-reachable constraint registration. The constraint
  // facts are a static property of the DECLARATION, but conversion order is
  // not declaration order (types.ts consumes FieldRef yet converts before
  // dsl.ts — the measured manifest arrangement): a consuming module must not
  // emit evaporated positions blind. ts-morph import resolution has already
  // pulled every imported source file into the project, so the declarations
  // are reachable here — one import level suffices because every declaring
  // module re-registers on its own conversion turn anyway (first-wins,
  // idempotent, same facts).
  {
    const importEntries: (readonly [string, readonly boolean[]])[] = [];
    for (const importDecl of sf.getImportDeclarations()) {
      const modSf = importDecl.getModuleSpecifierSourceFile();
      if (modSf === undefined) continue;
      for (const alias of modSf.getTypeAliases()) {
        const tps = alias.getTypeParameters();
        if (tps.length > 0) importEntries.push([alias.getName(), tps.map((tp) => stringishConstraint(tp.getType().getConstraint()))] as const);
      }
      for (const iface of modSf.getInterfaces()) {
        const tps = iface.getTypeParameters();
        if (tps.length > 0) importEntries.push([iface.getName(), tps.map((tp) => stringishConstraint(tp.getType().getConstraint()))] as const);
      }
    }
    registerGenericCarrierStringParams(importEntries);
    const notnullImportEntries: (readonly [string, readonly boolean[]])[] = [];
    for (const importDecl of sf.getImportDeclarations()) {
      const modSf = importDecl.getModuleSpecifierSourceFile();
      if (modSf === undefined) continue;
      for (const alias of modSf.getTypeAliases()) {
        const tps = alias.getTypeParameters();
        if (tps.length > 0) notnullImportEntries.push([alias.getName(), tps.map((tp) => notnullishConstraint(tp.getType().getConstraint()))] as const);
      }
      for (const iface of modSf.getInterfaces()) {
        const tps = iface.getTypeParameters();
        if (tps.length > 0) notnullImportEntries.push([iface.getName(), tps.map((tp) => notnullishConstraint(tp.getType().getConstraint()))] as const);
      }
    }
    registerGenericCarrierNotnullParams(notnullImportEntries);
  }
  const ifaceNamesWithAliases = new Set([...ifaceNames, ...analysis.typeAliases.map((ta) => ta.getName())]);
  // round-6 module-const numeric kinds — keyed by emission name (constName),
  // the chain across const-referencing initializers (`let x = CONST`). TS-side
  // and conservative: integer literals are int (exactly the skeleton const
  // emission); const references resolve transitively; anything else is unknown
  // and never narrows (a missed narrowing is a measured census error, a wrong
  // one is a silent behavioral inversion — the worst kind).
  const moduleConstKinds = new Map<string, NumKind>();
  if (target.memberSemantics === "internal") {
    const constByName = new Map(analysis.moduleConsts.map((c) => [c.name, c] as const));
    const constKindOf = (cname: string, seen: ReadonlySet<string>): NumKind | undefined => {
      if (seen.has(cname)) return undefined;
      const c = constByName.get(cname);
      if (c === undefined) return undefined;
      const init = c.declNode.getInitializer();
      if (init === undefined) return undefined;
      if (init.getKind() === SyntaxKind.NumericLiteral) {
        return /^-?\d[\d_]*$/.test(init.getText()) ? "int" : undefined;
      }
      if (init.getKind() === SyntaxKind.Identifier) {
        const next = new Set(seen);
        next.add(cname);
        return constKindOf(init.getText(), next);
      }
      return undefined;
    };
    for (const c of analysis.moduleConsts) {
      const k = constKindOf(c.name, new Set<string>());
      if (k !== undefined) moduleConstKinds.set(constName(c.name), k);
    }
  }
  // data-object consts registry (round-9) — AsExpression object literals plus
  // identifier aliases of them: member access converts direct verbatim,
  // never tree probing. Detection mirrors the emission boundedness.
  const dataObjectConsts = new Set<string>();
  for (const c of analysis.moduleConsts) {
    if (c.initializerKind === "AsExpression") {
      const init = c.declNode?.getInitializer();
      const inner = init !== undefined && init.getKind() === SyntaxKind.AsExpression
        ? (init as import("ts-morph").AsExpression).getExpression()
        : init;
      if (inner !== undefined && inner.getKind() === SyntaxKind.ObjectLiteralExpression) dataObjectConsts.add(c.name);
    } else if (c.initializerKind === "Identifier") {
      const targetConst = analysis.moduleConsts.find((x) => x.name === (c.initializerText ?? "").trim());
      if (targetConst !== undefined && targetConst.initializerKind === "AsExpression") dataObjectConsts.add(c.name);
    } else if (c.initializerKind === "ObjectLiteralExpression") {
      // round-15 W-E — plain object literals of pure string-literal values
      // are deterministic data exactly like the AsExpression family (the
      // DalErrorCodes census: `{ ERR01: "ERR01", … }` — no `as const`
      // assertion, same zero-computation shape). Bounded strict: every
      // property a string-literal assignment — anything else stays out.
      const init = c.declNode?.getInitializer();
      if (init !== undefined && init.getKind() === SyntaxKind.ObjectLiteralExpression) {
        const props = (init as import("ts-morph").ObjectLiteralExpression).getProperties();
        const allStringAssignments = props.length > 0 && props.every((p) =>
          p.getKind() === SyntaxKind.PropertyAssignment
          && (p as import("ts-morph").PropertyAssignment).getInitializer()?.getKind() === SyntaxKind.StringLiteral);
        if (allStringAssignments) dataObjectConsts.add(c.name);
      }
    }
  }
  // round-11 M-A — the array-of-objects element frames enter the identity
  // registry exactly like the return-position frames: the checker resolves
  // the lambda/scan element accesses to the SAME type object the array
  // declaration carries (probe-verified identity oracle doctrine — textual
  // or structural matching drifts, identity never does). The parallel name
  // map carries the emitted frame class name for construction positions.
  const frameTypeNames = new Map<object, string>();
  for (const c of analysis.moduleConsts) {
    if (c.initializerKind !== "ArrayLiteralExpression" || c.arrayLiteralStrings !== undefined) continue;
    const arrType = c.declNode?.getType();
    const elType = arrType && arrType.isArray() ? arrType.getArrayElementType() : undefined;
    if (elType !== undefined && elType.getText().trimStart().startsWith("{")) {
      frameTypeObjects.push(elType.compilerType as object);
      frameTypeNames.set(elType.compilerType as object, `${constName(c.name)}Entry`);
    }
  }
  // round-15 W-F increment-4 — the module ops-class owner: the first segment
  // of the manifest placements, uniform per module in every converted corpus
  // member. Module-level symbols emit inside that class; usages in sibling
  // classes need the qualification (the CS0103 census family). Degenerate
  // shapes (zero exports, or multiple distinct owner segments — never seen)
  // leave the qualification off exactly like before: the compile probe
  // measures, never a guess.
  const moduleOpsClass = (() => {
    const owners = new Set(
      Object.values(target.symbols ?? {}).map((pl) => pl.split(".")[0] ?? "").filter((seg) => seg.length > 0),
    );
    return owners.size === 1 ? [...owners][0] : undefined;
  })();
  const extras = { importedSymbols, interfaceMembers, genericCarriers, unionCaseTypes: unionCaseTypeObjects, frameTypes: frameTypeObjects, unionCaseOwners, ...(target.memberSemantics === "internal" || target.numericNarrowing === true ? { numericNarrowing: true } : {}), ...(target.memberSemantics === "internal" ? { moduleConstKinds } : {}), unionMemberNullable, unionMemberCollapsed, dataObjectConsts, frameTypeNames, ...(moduleOpsClass !== undefined ? { moduleOpsClass } : {}) };
  const ledger = loadLedger(converterRoot);
  const auxTypes: string[] = [];
  const internalMethods: string[] = [];
  const bodyTextScan: string[] = [];

  // ── arrow-function module consts first — the function-value idiom: they
  // convert as internal static methods exactly like function declarations,
  // and function bodies may call them (renderTimeToken → pad2 measured). ──
  const arrowConstOutcomes = new Map<string, { readonly status: "converted" } | { readonly status: "unresolved"; readonly detail: string }>();
  for (const c of analysis.moduleConsts) {
    if (c.initializerKind !== "ArrowFunction" || c.isExternalEngineBinding) continue;
    if (target.exclusions?.[c.name]) continue; // the exclusion path counts it in coverage
    try {
      const arrow = c.declNode.getInitializerOrThrow() as import("ts-morph").ArrowFunction;
      const sig = arrowConstSignature(c.name, arrow);
      const body = convertArrowConstBody(c.name, arrow, constNames, internalNames, ifaceNamesWithAliases, extras);
      const bodyText = emitStatements(body, { indent: "    " }, 2);
      internalMethods.push(`    ${sig}
    {
${bodyText}    }
`);
      bodyTextScan.push(bodyText);
      arrowConstOutcomes.set(c.name, { status: "converted" });
    } catch (e) {
      if (e instanceof ConversionUnsupported) {
        arrowConstOutcomes.set(c.name, { status: "unresolved", detail: e.message });
      } else throw e;
    }
  }

  // ── internal functions first — the exported bodies may depend on their
  // conversion artifacts (state classes, boxes) existing in the scan set. ──
  for (const fn of analysis.internalFunctions) {
    const name = fn.getName() ?? "<anonymous>";
    if (target.exclusions?.[name]) continue; // the exclusion path counts it in coverage — census-scoped internal members never convert
    try {
      const arrowDecls = (fn.getBodyOrThrow() as import("ts-morph").Block).getStatements()
        .filter((s) => s.getKindName() === "VariableStatement")
        .flatMap((s) => (s as import("ts-morph").VariableStatement).getDeclarations())
        .filter((d) => d.getInitializer()?.getKindName() === "ArrowFunction");
      // routing by closure shape, checker-driven never syntactic guessing:
      // the state-class restructuring is the VOID-closure idiom — its
      // methods emit void because the tokenizer shape is mutation-bearing
      // (validateStrict). A value-returning arrow-const is a pure local
      // function semantically — restructuring cannot represent it, while
      // the direct conversion carries it through the bare-lambda machinery
      // (the dateParts extraction-getter family). void/never/undefined
      // returns stay on the restructuring path — the ratified shape is
      // unchanged for every module that converts today.
      const valueReturning = arrowDecls.some((d) => {
        const rt = (d.getInitializer() as import("ts-morph").ArrowFunction).getReturnType().getText();
        return rt !== "void" && rt !== "never" && rt !== "undefined";
      });
      const hasClosures = arrowDecls.length > 0 && !valueReturning;
      if (hasClosures) {
        // T2-closures restructuring — the ratified tokenizer shape.
        const r = restructureClosures(fn, constNames, internalNames, ifaceNamesWithAliases, extras);
        auxTypes.push(r.stateClassText);
        const bodyText = emitStatements(r.outerBody, { indent: "    " }, 2);
        internalMethods.push(`    ${internalSignature(fn)}\n    {\n${bodyText}    }\n`);
        bodyTextScan.push(bodyText, r.stateClassText);
        coverageSymbols.push({ name, status: "converted", detail: "T2-closures restructuring — state-bearing private class" });
      } else {
        const body = convertFunctionBody(fn, constNames, internalNames, ifaceNamesWithAliases, extras);
        const bodyText = emitStatements(body, { indent: "    " }, 2);
        internalMethods.push(`    ${internalSignature(fn)}\n    {\n${bodyText}    }\n`);
        bodyTextScan.push(bodyText);
        coverageSymbols.push({ name, status: "converted" });
      }
    } catch (e) {
      if (e instanceof ConversionUnsupported) {
        coverageSymbols.push({ name, status: "unresolved", detail: e.message });
      } else throw e;
    }
  }

  for (const fn of analysis.exportedFunctions) {
    const name = fn.getName() ?? "<anonymous>";
    const placement = target.symbols?.[name];
    if (!placement) {
      const exclusion = target.exclusions?.[name];
      if (exclusion) {
        coverageSymbols.push({ name, status: "excluded", detail: exclusion });
      } else {
        coverageSymbols.push({ name, status: "unresolved", detail: "no manifest placement — §6.4 requires the mapping be declared" });
      }
      continue;
    }
    const parameters: { name: string; csType: string; optional: boolean; defaultValue?: string | undefined; prologue?: string | undefined }[] = [];
    // exported-function type parameters — the evaporation doctrine generalizes
    // the extJsonParse precedent: type params are compile-time precision with
    // zero runtime presence (erased in both languages), so every occurrence in
    // parameter/return type texts substitutes to object?. extJsonParse<T>'s
    // theater-drop is the same outcome (T→object? ≡ unknown→object?); the
    // structural generics (field<TEntity, K> — the params flow into the
    // carrier application) evaporate consistently instead of failing to
    // resolve. C# generic invariance makes object? the unique consistent fill —
    // EXCEPT the string-constrained positions (round-15 W-F): a type parameter
    // constrained string-ish (`K extends keyof TEntity & string` — constraint
    // intersection carrying the string intrinsic, checker-proven) evaporates
    // to string exactly, because keys are always strings at runtime in this
    // codebase (the ratified PropertyKey collapse). object? there is not
    // consistency, it is a lie that cascades invariance mismatches against
    // every correctly-filled position (the Dsl.Field construction measured).
    const fnTypeParamFills = fn.getTypeParameters().map((tp) => {
      const c = tp.getType().getConstraint();
      const stringish = c !== undefined && (c.isString() || (c.isIntersection() && c.getIntersectionTypes().some((m) => m.isString())));
      // wave-2p — measured monomorphization: a type param whose instantiation
      // is unique across the closed program fills with the concrete carrier,
      // never unknown — the evaporation doctrine evolves: unmeasured was the
      // honest collapse, measured-unique is exact specialization.
      const mono = monomorphizedRecordValue(tp.getName());
      return { name: tp.getName(), fill: stringish ? "string" : (mono ?? "unknown") };
    });
    const evaporateTypeParams = (text: string): string => {
      let out = text;
      for (const tp of fnTypeParamFills) {
        out = out.replace(new RegExp(`\\b${tp.name}\\b`, "g"), tp.fill);
      }
      return out;
    };
    let paramsResolved = true;
    for (const p of fn.getParameters()) {
      let typeText = evaporateTypeParams(p.getTypeNode()?.getText() ?? "unknown");
      // untyped-with-default parameters — TS infers the type from the
      // initializer literal (`fallback = "public"` → string). The inference
      // is compiler semantics, never a guess: the literal's type IS the
      // parameter type.
      const init = p.getInitializer();
      if (typeText === "unknown" && init) {
        const initKind = init.getKind();
        if (initKind === SyntaxKind.StringLiteral) typeText = "string";
        else if (initKind === SyntaxKind.NumericLiteral) typeText = "number";
        else if (initKind === SyntaxKind.ArrayLiteralExpression && (init as import("ts-morph").ArrayLiteralExpression).getElements().length === 0) typeText = "string[]";
      }
      let csType = mapType(typeText);
      if (!csType && p.getTypeNode() !== undefined) {
        // type-operator expressions (ReturnType<typeof X> et al.) — the
        // compiler evaluates the computation; the resolved symbol is the type.
        const resolved = resolveTypeViaChecker(p.getTypeNode()!);
        if (resolved !== null) csType = mapType(resolved);
        if (!csType) {
          const structural = resolveStructuralText(p.getTypeNode()!);
          if (structural !== null) csType = mapType(structural);
        }
      }
      if (!csType) {
        coverageSymbols.push({ name, status: "unresolved", detail: `parameter '${p.getName()}' type '${typeText}' has no §6.4 mapping` });
        paramsResolved = false;
        break;
      }
      // TS optional param → C# nullable with null default — but ONLY when
      // absence is actually possible inside the body: a parameter carrying a
      // real default (`fallback = "public"`) is populated by construction —
      // nullifying it poisons every downstream coalesce chain (the batch-12
      // SchemaDomain CS8604/CS8603 regression). Absence-typed means: optional
      // with no initializer, or an explicit `= undefined` initializer.
      const absencePossible = p.isOptional() && (!init || init.getKind() === SyntaxKind.UndefinedKeyword);
      const nullable = absencePossible && !csType.endsWith("?") ? `${csType}?` : csType;
      // reference default values carry verbatim — the default IS contract
      // (`fallback = "public"` is behavioral, `= null` would invert it).
      // Bounded: string literals and empty array literals — anything else
      // is loud, never approximated.
      let defaultValue: string | undefined;
      let csTypeFinal = nullable;
      let prologue: string | undefined;
      if (init) {
        const initKind = init.getKind();
        if (initKind === SyntaxKind.StringLiteral) {
          defaultValue = `"${(init as import("ts-morph").StringLiteral).getLiteralValue().replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
        } else if (initKind === SyntaxKind.ArrayLiteralExpression && (init as import("ts-morph").ArrayLiteralExpression).getElements().length === 0) {
          // empty-array default — C# parameter defaults must be compile-time
          // constants, so the exact semantic mirror is the nullable+
          // coalesce-prologue idiom: absent means empty, never null-in-body.
          csTypeFinal = nullable.endsWith("?") ? nullable : `${nullable}?`;
          defaultValue = "null";
          prologue = `${p.getName()} ??= new global::System.Collections.Generic.List<string>();`;
        } else if (initKind !== SyntaxKind.UndefinedKeyword) {
          coverageSymbols.push({ name, status: "unresolved", detail: `parameter '${p.getName()}' default kind '${init.getKindName()}' outside the literal table` });
          paramsResolved = false;
          break;
        }
      }
      parameters.push({ name: p.getName(), csType: csTypeFinal, optional: p.isOptional() || defaultValue !== undefined, defaultValue, prologue });
    }
    if (!paramsResolved) continue;

    // return type: TS generics with defaults (extJsonParse<T = unknown>) are
    // type theater over the dynamic wire tree — the ratified value model is
    // object?; the generic is dropped, ledgered as a conversion decision.
    // return type: type parameters evaporate through the same substitution —
    // extJsonParse<T>'s theater-drop outcome is preserved exactly (T→unknown≡
    // object?), while structural applications (FieldRef<TEntity, K>) keep
    // their carrier shape with evaporated args.
    const returnText = fn.getReturnTypeNode()?.getText() ?? "unknown";
    const effectiveReturn = evaporateTypeParams(returnText);
    let returnType = mapType(effectiveReturn);
    if (!returnType && fn.getReturnTypeNode() !== undefined) {
      const resolved = resolveTypeViaChecker(fn.getReturnTypeNode()!);
      if (resolved !== null) returnType = mapType(resolved);
      if (!returnType) {
        const structural = resolveStructuralText(fn.getReturnTypeNode()!);
        if (structural !== null) returnType = mapType(structural);
      }
    }
    if (!returnType) {
      coverageSymbols.push({ name, status: "unresolved", detail: `return type '${returnText}' has no §6.4 mapping` });
      continue;
    }

    // TSDoc carriage: the reference documentation IS the contract text —
    // the conversion carries it verbatim into XML doc lines.
    const docLines: string[] = [];
    const jsdocs = fn.getJsDocs();
    if (jsdocs.length > 0) {
      docLines.push("<summary>");
      const desc = jsdocs[0]!.getDescription();
      for (const line of desc.split("\n")) {
        const clean = line.trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        if (clean.length > 0) docLines.push(clean);
      }
      docLines.push("</summary>");
    } else {
      // undocumented-in-the-reference fallback: the target repo standard
      // (XML docs on public members, warnings-as-errors) is stricter than
      // the reference's own. The synthesized line invents no semantics — it
      // states the conversion fact and the reference absence, deterministically.
      docLines.push("<summary>");
      docLines.push(`Converted from the reference export ${name} — undocumented in the reference source.`);
      docLines.push("</summary>");
    }

    // body conversion — T1/T2 first; conversion-resistant residuals fall to
    // the T3 fragment ledger, keyed by structural hash. Never improvised.
    let body: MemberEmission["body"] = null;
    let rawBody: string | undefined;
    let unresolvedReason = "body conversion pending";
    try {
      body = convertFunctionBody(fn, constNames, internalNames, ifaceNamesWithAliases, extras);
      bodyTextScan.push(emitStatements(body, { indent: "    " }, 2));
      coverageSymbols.push({ name, status: "converted" });
    } catch (e) {
      if (e instanceof ConversionUnsupported) {
        const hash = structuralHash(fn.getText(), name, PIPELINE_VERSION);
        const hit = lookupFragment(converterRoot, ledger, hash);
        if (hit) {
          rawBody = hit.bodyText;
          bodyTextScan.push(hit.bodyText);
          coverageSymbols.push({ name, status: "fragment", detail: `T3 fragment woven — ledger hash ${hash} — ${hit.entry.motivation.split(".")[0]}` });
        } else {
          unresolvedReason = `${e.message} — no fragment ledger entry for structural hash ${hash}`;
          coverageSymbols.push({ name, status: "unresolved", detail: unresolvedReason });
        }
      } else throw e;
    }
    members.push({ placement, parameters, returnType, body, rawBody, unresolvedReason, docLines, isAsync: fn.isAsync() });
  }

  // engine-binding consts — excluded by construction, counted honestly.
  for (const c of analysis.moduleConsts) {
    if (c.isExternalEngineBinding) {
      coverageSymbols.push({ name: c.name, status: "excluded", detail: "host-engine serialization binding — replaced by the target-platform serializer seam (T3 fragment candidate)" });
    }
  }


  // error classes — the contract errors convert through the bounded idiom;
  // deviation is loud in coverage, never approximated.
  // round-15 W-E — the error-family chain: the dal error module is a
  // multi-level hierarchy (DalError extends Error; ValidationError extends
  // DalError; leaves extend ValidationError). Routing must follow the chain,
  // not the literal `extends Error` text — a class whose ancestor chain
  // reaches Error inside this module is error-family. computed fixpoint —
  // hierarchy depth is finite by construction. extendedClassNames (the
  // sealed/override decisions) is the set of names any module class extends.
  const errorFamilyNames = new Set<string>();
  {
    let grew = true;
    while (grew) {
      grew = false;
      for (const cls of analysis.classes) {
        const cn = cls.getName() ?? "";
        if (cn === "" || errorFamilyNames.has(cn)) continue;
        const ext = cls.getExtends()?.getText() ?? "";
        if (ext === "Error" || errorFamilyNames.has(ext)) {
          errorFamilyNames.add(cn);
          grew = true;
        }
      }
    }
  }
  const extendedClassNames = new Set<string>();
  for (const cls of analysis.classes) {
    const ext = cls.getExtends()?.getText();
    if (ext !== undefined && ext !== "Error") extendedClassNames.add(ext);
  }
  const publicTypes: string[] = [];
  for (const cls of analysis.classes) {
    const clsName = cls.getName() ?? "<anon>";
    if (!cls.isExported()) continue;
    const clsExclusion = target.exclusions?.[clsName];
    if (clsExclusion) {
      coverageSymbols.push({ name: clsName, status: "excluded", detail: clsExclusion });
      continue;
    }
    if (!errorFamilyNames.has(clsName) && cls.getExtends()?.getText() !== "Error") {
      // instance-class machinery (CS-W03 capstone) — structural conversion
      // with per-member honesty: unconvertible bodies land in seams and
      // enumerate in the coverage detail, the class emission still happens.
      try {
        const result = convertInstanceClass(cls, constNames, internalNames, ifaceNamesWithAliases, extras);
        publicTypes.push(result.classText);
        bodyTextScan.push(result.classText);
        if (result.unresolvedMembers.length === 0) {
          coverageSymbols.push({ name: clsName, status: "converted", detail: `instance-class machinery — ${result.convertedMembers} members` });
        } else {
          const detail = result.unresolvedMembers.map((u) => `${u.name}: ${u.reason.split("—")[0]?.trim().slice(0, 60)}`).join("; ");
          // the census cap is sized to the measured endgame reality: the Repository
          // class carries ~35-48 unresolved members and the 400-char slice hid the
          // majority of the census (measured session 2026-12-28 — the R9 frame
          // correction required the full detail to census first-blocker families).
          coverageSymbols.push({ name: clsName, status: "unresolved", detail: `instance-class emitted with ${result.unresolvedMembers.length} unresolved member(s) — ${detail.slice(0, 4000)}` });
        }
      } catch (e) {
        coverageSymbols.push({ name: clsName, status: "unresolved", detail: `instance-class conversion loud: ${(e as Error).message.slice(0, 200)}` });
      }
      continue;
    }
    try {
      const text = convertErrorClass(cls, extendedClassNames);
      publicTypes.push(text);
      bodyTextScan.push(text);
      coverageSymbols.push({ name: clsName, status: "converted", detail: "error-class idiom — message byte-exact, this.name dropped by design" });
    } catch (e) {
      coverageSymbols.push({ name: clsName, status: "unresolved", detail: `error-class conversion loud: ${(e as Error).message}` });
    }
  }

  // exported interfaces — public wire-shape carriers, namespace-level types.
  // internal (non-exported) interfaces keep the private nested emission.
  for (const iface of analysis.interfaces) {
    const iname = iface.getName();
    const ifaceExclusion = target.exclusions?.[iname];
    if (ifaceExclusion) {
      coverageSymbols.push({ name: iname, status: "excluded", detail: ifaceExclusion });
      continue;
    }
    if (iface.isExported()) {
      const hasMethods = iface.getMembers().some((m) => m.getKind() === SyntaxKind.MethodSignature);
      const hasProps = iface.getMembers().some((m) => m.getKind() === SyntaxKind.PropertySignature);
      if (hasMethods && hasProps) {
        // mixed carrier — data fields plus function-valued members (the
        // SequenceTokenSpec family): neither the pure port nor the pure
        // wire shape. The delegate-field idiom in convertPublicInterface is
        // the exact mirror of the reference usage (closures assigned in
        // object literals, invoked as values).
        const mapper = target.memberSemantics === "internal" ? mapDalMemberType : undefined;
        const text = mapper ? convertPublicInterface(iface, mapper) : convertPublicInterface(iface);
        publicTypes.push(text);
        coverageSymbols.push({ name: iname, status: "converted", detail: "mixed carrier — data fields plus delegate-typed function-valued members (the exact mirror of the reference function-value slots)" });
      } else if (hasMethods) {
        try {
          const text = convertPortInterface(iface);
          publicTypes.push(text);
          coverageSymbols.push({ name: iname, status: "converted", detail: "behavioral port interface — verbatim members" });
        } catch (e) {
          coverageSymbols.push({ name: iname, status: "unresolved", detail: `port conversion loud: ${(e as Error).message}` });
        }
      } else {
        const mapper = target.memberSemantics === "internal" ? mapDalMemberType : undefined;
        const text = mapper ? convertPublicInterface(iface, mapper) : convertPublicInterface(iface);
        publicTypes.push(text);
        coverageSymbols.push({ name: iname, status: "converted", detail: "public wire-shape carrier — mutable-field class" });
      }
    }
  }

  // exported string-valued enums — static const-string classes.
  for (const en of analysis.enums) {
    const enumExclusion = target.exclusions?.[en.getName()];
    if (enumExclusion) {
      coverageSymbols.push({ name: en.getName(), status: "excluded", detail: enumExclusion });
      continue;
    }
    try {
      const text = convertStringEnum(en);
      publicTypes.push(text);
      coverageSymbols.push({ name: en.getName(), status: "converted", detail: "string-valued enum — static const string members, verbatim values" });
    } catch (e) {
      coverageSymbols.push({ name: en.getName(), status: "unresolved", detail: `enum conversion loud: ${(e as Error).message}` });
    }
  }

  // exported object-shaped type aliases — same carrier idiom as interfaces.
  for (const alias of analysis.typeAliases) {
    const aname = alias.getName();
    const aliasExclusion = target.exclusions?.[aname];
    if (aliasExclusion) {
      coverageSymbols.push({ name: aname, status: "excluded", detail: aliasExclusion });
      continue;
    }
    // string-literal union aliases — no runtime presence in the reference,
    // none in the conversion: type positions map to string, literals at use
    // sites convert verbatim. The behavioral mirror is exact; the compile-time
    // exhaustiveness precision loss is the coverage detail.
    const aliasTypeNode = alias.getTypeNode();
    // round-15 W-E — the SAME registry the type-position mapping consults:
    // syntactic literal unions AND checker-evaluated ones (indexed-access —
    // the DalErrorCode family) register identically at conversion start;
    // the emission decision consumes the registry, never a parallel syntax
    // probe (never two tables).
    if (isStringUnionAlias(aname)) {
      coverageSymbols.push({ name: aname, status: "converted", detail: "string-literal union — type positions map to string (behaviorally exact mirror); compile-time exhaustiveness precision loss measured" });
      continue;
    }
    if (aliasTypeNode?.getKind() === SyntaxKind.UnionType) {
      const parts = (aliasTypeNode as import("ts-morph").UnionTypeNode).getTypeNodes();
      const allStringLits = parts.every((pt) => pt.getKind() === SyntaxKind.LiteralType && pt.getText().startsWith('"'));
      if (allStringLits) {
        coverageSymbols.push({ name: aname, status: "converted", detail: "string-literal union — type positions map to string (behaviorally exact mirror); compile-time exhaustiveness precision loss measured" });
        continue;
      }
      // discriminated object-literal unions — the flattened-carrier idiom
      // (design ledgered: runtime objects with a tag, python oracle precedent).
      const allObjectCases = parts.every((pt) => pt.getKind() === SyntaxKind.TypeLiteral || pt.getKind() === SyntaxKind.TypeReference);
      if (allObjectCases) {
        try {
          const umapper = target.memberSemantics === "internal" ? mapDalMemberType : undefined;
          const utext = umapper ? convertUnionFlattenedCarrier(alias, umapper) : convertUnionFlattenedCarrier(alias);
          publicTypes.push(utext);
          coverageSymbols.push({ name: aname, status: "converted", detail: "discriminated-union flattened carrier — case fields nullable, kind tag verbatim (behaviorally exact); compile-time case precision coverage-noted" });
          continue;
        } catch (ue) {
          coverageSymbols.push({ name: aname, status: "unresolved", detail: "union carrier loud: " + (ue as Error).message });
          continue;
        }
      }
    }
    // transparent aliases — compile-time-only names with zero runtime
    // presence and zero emission need:
    //  (a) constructor-type aliases (`abstract new (...) => object` — the
    //      EntityClass shape): class constructors as values mirror to
    //      System.Type (batch-6 ledgered design); type positions already
    //      resolve through the mapper tables.
    //  (b) alias-of-alias (`type X = Y` — pure documentation renaming):
    //      positions resolve to the target carrier verbatim.
    const akind = aliasTypeNode?.getKind();
    if (akind === SyntaxKind.ConstructorType) {
      coverageSymbols.push({ name: aname, status: "converted", detail: "constructor-type alias — transparent, type positions map to System.Type (EntityClass design); zero runtime presence in the reference, zero emission" });
      continue;
    }
    if (akind === SyntaxKind.TypeReference && aliasTypeNode) {
      const refName = (aliasTypeNode as unknown as { getTypeName(): { getText(): string } }).getTypeName().getText();
      if (/^[A-Z]/.test(refName) && !aliasTypeNode.getText().includes("<")) {
        coverageSymbols.push({ name: aname, status: "converted", detail: `alias-of-alias of ${refName} — transparent compile-time documentation; positions resolve to the target carrier` });
        continue;
      }
    }
    //  (c) type-level composition aliases whose expansion fully resolves
    //      through the generalized table (Partial<Record<…>> et al. — the
    //      SequencePartitions family): registered transparent at conversion
    //      start, positions resolve to the expansion mirror, zero emission.
    {
      const registeredMirror = aliasedTypeMirror(aname);
      if (registeredMirror !== undefined) {
        coverageSymbols.push({ name: aname, status: "converted", detail: `transparent type-level composition — positions resolve to the expansion mirror (${registeredMirror}); zero runtime presence in the reference, zero emission` });
        continue;
      }
    }
    // round-15 wave-G inc-7 wide-carrier doctrine (TIC ledger 2026-12-29):
    // the write-options algebra siblings never emit as separate classes —
    // their members live in the ONE wide WriteOptions carrier (the reference
    // runtime open-bag contract, proven by the as-cast re-reads), and every
    // type-position reference collapses through the typeNodeToCs table.
    // Zero runtime presence distinction in the reference itself, zero
    // emission — exactly like the transparent composition family above.
    // Bounded to the exact measured names; WriteOptions itself emits wide.
    if (["AuditableWriteOptions", "MatchByOptions", "UpsertOptions", "BulkOptions"].includes(aname)) {
      coverageSymbols.push({ name: aname, status: "converted", detail: "wide-carrier collapse — members live in the unified WriteOptions carrier (the reference runtime open-bag contract); positions resolve through the collapse table, zero separate emission" });
      continue;
    }
    try {
      const mapper = target.memberSemantics === "internal" ? mapDalMemberType : undefined;
      const text = mapper ? convertTypeAliasCarrier(alias, mapper) : convertTypeAliasCarrier(alias);
      publicTypes.push(text);
      coverageSymbols.push({ name: aname, status: "converted", detail: "type-alias carrier — mutable-field class" });
    } catch (e) {
      coverageSymbols.push({ name: aname, status: "unresolved", detail: `type-alias conversion loud: ${(e as Error).message}` });
    }
  }

  // ── namespace consts — exported object literals whose members are ALL
  // method shorthand (the fluent DSL shape: Filter/Sort/GroupBy/Join/Project)
  // convert to static classes, method names verbatim (D-CS5). Bounded:
  // string-literal defaults and plain optional params only — loud elsewhere.
  for (const vs of sf.getVariableStatements()) {
    if (!vs.isExported()) continue;
    for (const decl of vs.getDeclarations()) {
      const init = decl.getInitializer();
      if (init?.getKind() !== SyntaxKind.ObjectLiteralExpression) continue;
      const cname = decl.getName();
      const constExclusion2 = target.exclusions?.[cname];
      if (constExclusion2) {
        coverageSymbols.push({ name: cname, status: "excluded", detail: constExclusion2 });
        continue;
      }
      const nsProps = (init as import("ts-morph").ObjectLiteralExpression).getProperties();
      // round-15 W-E — deterministic string-literal data objects (the
      // DalErrorCodes census family: `{ ERR01: "ERR01", … }` — stable wire
      // codes shared PG↔TS) convert to a static class of const members,
      // names verbatim (D-CS5 — consumers branch on the literals exactly).
      // Bounded strict: every member a string-literal property assignment.
      if (nsProps.length > 0 && nsProps.every((pp) =>
        pp.getKind() === SyntaxKind.PropertyAssignment
        && (pp as import("ts-morph").PropertyAssignment).getInitializer()?.getKind() === SyntaxKind.StringLiteral)) {
        const constMembers: string[] = [];
        for (const pp of nsProps) {
          const pa = pp as import("ts-morph").PropertyAssignment;
          const mv = (pa.getInitializer() as import("ts-morph").StringLiteral).getLiteralValue();
          const docLine = `    /// <summary>Stable wire code converted from the reference data object — verbatim literal.</summary>\n`;
          constMembers.push(`${docLine}    public const string ${pa.getName()} = "${mv.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}";`);
        }
        publicTypes.push(`/// <summary>Deterministic string-literal data object converted from the reference const ${cname} — wire codes verbatim (D-CS5).</summary>\npublic static class ${cname}\n{\n${constMembers.join("\n")}\n}\n`);
        coverageSymbols.push({ name: cname, status: "converted", detail: "deterministic string-literal data object — const-member static class emission" });
        continue;
      }
      if (nsProps.length === 0 || !nsProps.every((pp) => pp.getKind() === SyntaxKind.MethodDeclaration)) {
        coverageSymbols.push({ name: cname, status: "unresolved", detail: "object-literal const members outside the method-shorthand namespace shape" });
        continue;
      }
      try {
        const methodTexts: string[] = [];
        for (const mp of nsProps) {
          const method = mp as import("ts-morph").MethodDeclaration;
          const mname = method.getName();
          const nsParams: string[] = [];
          const prologues: string[] = [];
          for (const p of method.getParameters()) {
            const ptt = p.getTypeNode()?.getText() ?? "unknown";
            let pcs = mapType(ptt);
            if (!pcs && p.getTypeNode() !== undefined) {
              const resolved = resolveTypeViaChecker(p.getTypeNode()!);
              if (resolved !== null) pcs = mapType(resolved);
            }
            if (!pcs) throw new ConversionUnsupported(`namespace param '${p.getName()}' type '${ptt}'`, "no mapping in the type table");
            let pcsFinal = pcs;
            let defaultSuffix = "";
            const pinit = p.getInitializer();
            if (pinit) {
              if (pinit.getKind() === SyntaxKind.StringLiteral) {
                defaultSuffix = ` = "${(pinit as import("ts-morph").StringLiteral).getLiteralValue().replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
              } else if (pinit.getKind() === SyntaxKind.UndefinedKeyword) {
                if (!pcsFinal.endsWith("?") && !["double", "bool", "int", "long"].includes(pcsFinal)) pcsFinal += "?";
                defaultSuffix = " = null";
              } else {
                throw new ConversionUnsupported(`namespace param '${p.getName()}' default kind '${pinit.getKindName()}'`, "outside the literal table");
              }
            } else if (p.hasQuestionToken()) {
              if (!pcsFinal.endsWith("?")) pcsFinal += pcsFinal === "object?" ? "" : "?";
              defaultSuffix = " = null";
            }
            nsParams.push(`${pcsFinal} ${csIdent(p.getName())}${defaultSuffix}`);
            void prologues;
          }
          const retText = method.getReturnTypeNode()?.getText() ?? "void";
          let retCs = mapType(retText);
          if (!retCs && method.getReturnTypeNode() !== undefined) {
            const resolved = resolveTypeViaChecker(method.getReturnTypeNode()!);
            if (resolved !== null) retCs = mapType(resolved);
          }
          if (!retCs) throw new ConversionUnsupported(`namespace method '${mname}' return '${retText}'`, "no mapping in the type table");
          const mBody = convertFunctionBody(method as unknown as import("ts-morph").FunctionDeclaration, constNames, internalNames, ifaceNamesWithAliases, extras);
          const mBodyText = emitStatements(mBody, { indent: "    " }, 3);
          // TSDoc carriage — verbatim contract text.
          const docLines: string[] = [];
          const mJsdoc = method.getJsDocs()[0]?.getDescription().trim();
          if (mJsdoc) {
            docLines.push("      /// <summary>");
            for (const dl of mJsdoc.split("\n")) {
              const clean = dl.trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
              if (clean) docLines.push(`      /// ${clean}`);
            }
            docLines.push("      /// </summary>");
          } else {
            // undocumented-in-the-reference fallback — the exact exported-
            // function precedent: the target repo standard (XML docs, warnings
            // -as-errors) is stricter than the reference; the synthesized line
            // invents no semantics, it states the conversion fact.
            docLines.push("      /// <summary>");
            docLines.push(`      /// Converted from the reference namespace member ${cname}.${mname} — undocumented in the reference source.`);
            docLines.push("      /// </summary>");
          }
          methodTexts.push(`${docLines.length > 0 ? docLines.join("\n") + "\n" : ""}      public static ${retCs} ${csIdent(mname)}(${nsParams.join(", ")})\n      {\n${mBodyText}      }\n`);
          bodyTextScan.push(mBodyText);
        }
        publicTypes.push(`/// <summary>Fluent DSL namespace converted from the reference const ${cname} — static methods verbatim.</summary>\npublic static class ${cname}\n{\n${methodTexts.join("\n")}}\n`);
        coverageSymbols.push({ name: cname, status: "converted", detail: `namespace const → static class (${nsProps.length} methods)` });
      } catch (nsErr) {
        coverageSymbols.push({ name: cname, status: "unresolved", detail: `namespace conversion loud: ${(nsErr as Error).message}` });
      }
    }
  }

  // exported consts — deterministic data. Numeric/string literal consts
  // emit in the class; exotic initializers are loud.
  for (const c of analysis.moduleConsts) {
    if (c.isExternalEngineBinding) continue;
    const constExclusion = target.exclusions?.[c.name];
    if (constExclusion) {
      coverageSymbols.push({ name: c.name, status: "excluded", detail: constExclusion });
      continue;
    }
    // CS-W68 wave-2n M2 — behavioral object-literal consts are NOT namespace-pass
    // material (the pass owns exported AsExpression data objects; the noop-port
    // idiom is an internal annotated literal). The verdict must fire BEFORE the
    // object-literal skip below or the const falls in the gap: skipped here and
    // never counted by the namespace pass — invisible coverage. ONE predicate,
    // shared verbatim with the emission branch.
    if (c.initializerKind === "ObjectLiteralExpression" && analyzeBehavioralConst(c) !== null) {
      coverageSymbols.push({ name: c.name, status: "converted", detail: "behavioral object-literal const — noop-port implementation synthesis" });
      continue;
    }
    if (c.initializerKind === "ObjectLiteralExpression") continue; // the namespace pass owns object-literal consts — never double-count
    if (c.initializerKind === "ArrowFunction") {
      // counted by the conversion loop — converted with the method emission
      // or unresolved with the conversion reason, never double-counted here.
      const outcome = arrowConstOutcomes.get(c.name);
      if (outcome !== undefined) {
        coverageSymbols.push(outcome.status === "converted"
          ? { name: c.name, status: "converted", detail: "arrow-function const — internal static method conversion" }
          : { name: c.name, status: "unresolved", detail: outcome.detail });
      } else {
        coverageSymbols.push({ name: c.name, status: "unresolved", detail: "const initializer kind 'ArrowFunction' outside the deterministic-data table" });
      }
    } else if (c.initializerKind === "NumericLiteral" || c.initializerKind === "StringLiteral") {
      coverageSymbols.push({ name: c.name, status: "converted", detail: "deterministic data const" });
    } else if (c.isMutable && c.initializerKind === "NullKeyword") {
      coverageSymbols.push({ name: c.name, status: "converted", detail: "mutable module state — static backing field" });
    } else if (c.initializerKind === "NewExpression" && /^new Set(?:<[^>]+>)?\(/.test(c.initializerText ?? "")) {
      coverageSymbols.push({ name: c.name, status: "converted", detail: "deterministic data set — ordered-set emission" });
    } else if (c.initializerKind === "ArrayLiteralExpression" && c.arrayLiteralStrings !== undefined) {
      coverageSymbols.push({ name: c.name, status: "converted", detail: "deterministic data array — List<string> emission" });
    } else if (c.initializerKind === "NewExpression" && (c.initializerText ?? "").startsWith("new WeakMap<")) {
      // round-15 W-F increment-4 — ONE table: the coverage verdict IS the
      // emission parse, shared verbatim with skeleton-emit. The former
      // startsWith gate declared "converted" for shapes the emission regex
      // could never emit (nested-generic values — the measured propKeyToSqlNameCache
      // lie); a WeakMap outside the bounded shape is loud, never silent.
      if (parseWeakMapInitializer(c.initializerText ?? "") !== null) {
        coverageSymbols.push({ name: c.name, status: "converted", detail: "registration-store seam — constructor-keyed metadata; weak keys unobservable for eternal type keys, strong Dictionary mirror" });
      } else {
        coverageSymbols.push({ name: c.name, status: "unresolved", detail: "WeakMap initializer outside the bounded `new WeakMap<K, V>()` shape — the shared emission parse rejects it" });
      }
    } else if (c.initializerKind === "NewExpression" && (c.initializerText ?? "").startsWith("new Map<")) {
      // round-15 wave-G increment-6b — the SHARED parse owns the verdict,
      // same anti-two-tables doctrine as the WeakMap seam.
      if (parseMapInitializer(c.initializerText ?? "") !== null) {
        coverageSymbols.push({ name: c.name, status: "converted", detail: "plain-Map registration storage — module-level mutable state; static readonly Dictionary backing field, exact behavioral mirror" });
      } else {
        coverageSymbols.push({ name: c.name, status: "unresolved", detail: "Map initializer outside the bounded `new Map<K, V>()` empty-args shape — the shared emission parse rejects it" });
      }
    } else if (c.initializerKind === "CallExpression" && ((c.initializerText ?? "").startsWith("Symbol(") || (c.initializerText ?? "").startsWith("Symbol.for("))) {
      coverageSymbols.push({ name: c.name, status: "converted", detail: "unique-symbol construction token — static readonly object, reference-identity gate" });
    } else if (c.initializerKind === "AsExpression") {
      // data-object consts convert when their members are inside the bounded
      // literal shapes (bigint/numeric/string/nested-uniform-string) — the
      // emission branch test IS the boundedness gate, so a skipped emission
      // here means the shape was outside and the row stays honestly loud.
      coverageSymbols.push({ name: c.name, status: "converted", detail: "deterministic data object — typed static-class emission" });
    } else if (c.initializerKind === "Identifier") {
      coverageSymbols.push({ name: c.name, status: "converted", detail: "identifier alias of a data-object const — forwarding static class" });
    } else if (c.initializerKind === "ArrayLiteralExpression") {
      coverageSymbols.push({ name: c.name, status: "converted", detail: "deterministic array of uniform object literals — element frame + typed list emission" });
    } else if (c.initializerKind === "ObjectLiteralExpression" && /^Record<[^,]+,\s*number>$/.test(c.declNode?.getTypeNode()?.getText() ?? "")) {
      coverageSymbols.push({ name: c.name, status: "converted", detail: "deterministic integer record — typed int-dictionary emission" });
    } else if (!c.isRegex) {
      if (c.initializerKind === "none") {
        // declare-only phantom — `declare const x: unique symbol` has zero
        // runtime existence even in the reference (it exists purely to key
        // the compile-time brand). Exclusion is exact, never a drop.
        coverageSymbols.push({ name: c.name, status: "excluded", detail: "declare-only compile-time phantom — zero runtime existence even in the reference (brand-key artifact); the brand type erases to its primitive" });
      } else {
        coverageSymbols.push({ name: c.name, status: "unresolved", detail: `const initializer kind '${c.initializerKind}' outside the deterministic-data table` });
      }
    }
  }

  // support-type assembly — deterministic scan of everything emitted: an
  // idiom's support lands exactly when the conversion used it. Dead support
  // code is impossible by construction.
  // internal object-shaped type aliases — the registration-model shapes
  // (ColumnRegistration/CalculatedRegistration/ClassEntityMeta in
  // entity-decorators): zero exported presence in the reference, yet the
  // converted reader chain types its registrations through them. Computed
  // BEFORE the support scan so a selected carrier's own references
  // (seqBound → SequenceDecl et al.) feed the frame selection — the
  // transitive-scan doctrine extended to internal carriers (batch-12).
  // internalMethods join the demand scan: their SIGNATURES carry the frame
  // carrier names in parameter/return positions (the round-15 W-B
  // EntityUpdatedAtMetaFrame census family — the carrier registered and the
  // conversion consumed it, but the demand gate scanned only bodies and
  // member emissions, so the carrier never materialized). Bodies already
  // scan through bodyTextScan — duplication is harmless to an includes-scan.
  const preScanText = bodyTextScan.join("\n") + members.map((m) => m.rawBody ?? "").join("\n")
    + publicTypes.join("\n") + internalMethods.join("\n")
    + members.map((m) => m.parameters.map((pp) => pp.csType).join(" ") + " " + m.returnType).join("\n");
  const internalAliasTypes: string[] = [];
  for (const alias of analysis.internalTypeAliases) {
    if (target.exclusions?.[alias.getName()]) continue; // the exclusion path counts it in coverage — never demand-materialize a census-excluded carrier
    if (!preScanText.includes(alias.getName())) continue;
    try {
      const imapper = target.memberSemantics === "internal" ? mapDalMemberType : undefined;
      internalAliasTypes.push(imapper ? convertTypeAliasCarrier(alias, imapper) : convertTypeAliasCarrier(alias));
    } catch (e) {
      throw new Error(`internal type-alias carrier ${alias.getName()} conversion loud: ${(e as Error).message}`);
    }
  }
  // round-15 wave-G increment-4 — inline-intersection signature carriers.
  // Class method parameters typed by INLINE intersections (the write-path
  // options family — `(WriteOptions | AuditableWriteOptions) &
  // MatchByOptions<TEntity>`) have no alias declaration to convert: the
  // flattened carrier synthesizes here from the resolved member
  // declarations, demand-gated exactly like the internal alias carriers
  // (the preScanText already carries the member parameter csTypes — a
  // carrier whose consuming method never converts never materializes).
  for (const cls of analysis.classes) {
    for (const method of cls.getMethods()) {
      for (const param of method.getParameters()) {
        const tn = param.getTypeNode();
        if (!tn || tn.getKind() !== SyntaxKind.IntersectionType) continue;
        const analyzed = analyzeInlineIntersection(tn as import("ts-morph").IntersectionTypeNode);
        if (!analyzed) continue;
        if (!preScanText.includes(analyzed.carrierName)) continue;
        if (internalAliasTypes.some((t) => t.includes(`class ${analyzed.carrierName}`))) continue;
        const memberDecls: (import("ts-morph").TypeAliasDeclaration | import("ts-morph").InterfaceDeclaration)[] = [];
        let resolutionFailure: string | null = null;
        for (const mn of analyzed.memberNodes) {
          if (mn.getKind() !== SyntaxKind.TypeReference) { resolutionFailure = `member node kind ${mn.getKindName()} outside the bounded shape`; break; }
          const nameNode = (mn as import("ts-morph").TypeReferenceNode).getTypeName();
          const rawSym = nameNode.getSymbol();
          const sym = rawSym?.getAliasedSymbol() ?? rawSym;
          const decl = sym?.getDeclarations()[0];
          if (!decl || (decl.getKind() !== SyntaxKind.TypeAliasDeclaration && decl.getKind() !== SyntaxKind.InterfaceDeclaration)) {
            resolutionFailure = `member ${nameNode.getText()} resolves to ${decl?.getKindName() ?? "nothing"} — not an object-shaped alias/interface`;
            break;
          }
          memberDecls.push(decl as import("ts-morph").TypeAliasDeclaration | import("ts-morph").InterfaceDeclaration);
        }
        if (resolutionFailure !== null) {
          throw new Error(`inline-intersection carrier ${analyzed.carrierName} resolution loud: ${resolutionFailure}`);
        }
        try {
          const imapper = target.memberSemantics === "internal" ? mapDalMemberType : undefined;
          internalAliasTypes.push(imapper ? convertInlineIntersectionCarrier(analyzed.carrierName, memberDecls, imapper) : convertInlineIntersectionCarrier(analyzed.carrierName, memberDecls));
        } catch (e) {
          throw new Error(`inline-intersection carrier ${analyzed.carrierName} conversion loud: ${(e as Error).message}`);
        }
      }
    }
  }

  // anonymous-shape frame carriers (round-4 machinery) — the shapes the
  // prescan registered materialize here, scan-gated exactly like the alias
  // carriers: a carrier whose consuming function failed conversion never
  // emits — dead support code impossible by construction, same doctrine.
  // Member types map through the same mapper selection as the module's
  // alias carriers — the internal numeric narrowing applies uniformly
  // (carrier fields are machinery data: positions, counters, calendar
  // parts — never fractional values in the measured shapes).
  // internal object-shaped INTERFACES — demand-driven exactly like the
  // internal alias carriers above: a name the emission scan references
  // materializes as a carrier; unreferenced names never emit (dead support
  // impossible by construction). Non-exported interfaces are module
  // machinery, never the public shape.
  const internalIfaceTypes: string[] = [];
  for (const iface of analysis.interfaces) {
    if (iface.isExported()) continue;
    if (target.exclusions?.[iface.getName()]) continue; // the exclusion path counts it in coverage — never demand-materialize a census-excluded carrier
    if (!preScanText.includes(iface.getName())) continue;
    try {
      const imapper = target.memberSemantics === "internal" ? mapDalMemberType : undefined;
      internalIfaceTypes.push(imapper ? convertInternalInterfaceCarrier(iface, imapper) : convertInternalInterfaceCarrier(iface));
    } catch (e) {
      throw new Error(`internal interface carrier ${iface.getName()} conversion loud: ${(e as Error).message}`);
    }
  }
  // internal classes — demand-driven exactly like the interface carriers
  // (the round-15 W-B ParamWriter family: zero exported presence, referenced
  // throughout the converted surface). Same instance-class machinery as the
  // exported family; per-member honesty unchanged — unresolved bodies land
  // in seams and enumerate in coverage, the emission still happens.
  const internalClassTypes: string[] = [];
  for (const cls of analysis.classes) {
    if (cls.isExported()) continue;
    const clsName = cls.getName() ?? "";
    if (!clsName || !preScanText.includes(clsName)) continue;
    if (cls.getExtends() !== undefined) continue; // inheritance shapes stay out of the demand-driven family — the exported path owns them
    try {
      const result = convertInstanceClass(cls, constNames, internalNames, ifaceNamesWithAliases, extras);
      internalClassTypes.push(result.classText);
      if (result.unresolvedMembers.length === 0) {
        coverageSymbols.push({ name: clsName, status: "converted", detail: `internal class demand-driven — ${result.convertedMembers} members` });
      } else {
        const detail = result.unresolvedMembers.map((u) => `${u.name}: ${u.reason.split("—")[0]?.trim().slice(0, 60)}`).join("; ");
        coverageSymbols.push({ name: clsName, status: "unresolved", detail: `internal class emitted with ${result.unresolvedMembers.length} unresolved member(s) — ${detail.slice(0, 400)}` });
      }
    } catch (e) {
      coverageSymbols.push({ name: clsName, status: "unresolved", detail: `internal class conversion loud: ${(e as Error).message.slice(0, 200)}` });
    }
  }
  const frameCarrierTypes: string[] = [];
  // NOTE: anonymous-shape carriers nest inside the module static class —
  // module-private by construction, no cross-module collision domain, so
  // the single-owner dedupe does NOT apply here (unlike the curated
  // namespace-level FRAME_CARRIERS family).
  // round-15 W-D — transitive demand closure. The demand gate scans the
  // module text for carrier NAMES, but nested-inline carriers (the W-D
  // family) are referenced ONLY by other carriers — never by the module
  // text directly — so the raw scan would never emit them. Demand is
  // exact: a carrier is demanded when the module text references it OR a
  // demanded carrier's member type resolves to it through the SAME registry
  // the emission mapper consults (never two tables). Fixpoint iteration —
  // nesting depth is finite by construction.
  const frameDemanded = new Set<string>();
  for (const [, entry] of frameCarrierEntries) {
    if (preScanText.includes(entry.carrierName)) frameDemanded.add(entry.carrierName);
  }
  {
    const frameWorklist = [...frameDemanded];
    while (frameWorklist.length > 0) {
      const demandedName = frameWorklist.pop()!;
      const demandedEntry = frameCarrierEntries.find(([, e]) => e.carrierName === demandedName);
      if (!demandedEntry) continue;
      for (const fm of demandedEntry[1].members) {
        // round-15 W-F increment-9 — composite-member demand visibility: the
        // exact-match lookup never saw nested shapes inside type applications
        // (`Record<string, {…}>` — the measured entityUpdatedAt columns
        // census): the member resolved to Dictionary<string, NestedFrame>
        // through the emission mapper while the nested carrier class itself
        // never demanded emission — a dangling reference measured on the
        // regenerated tree (zero definitions, one use). Both sides normalize
        // through the SAME normalizeTypeText oracle — the key of a literal
        // nested inside an application appears verbatim in the normalized
        // composite text because the normalization is character-local
        // (whitespace collapse, comment erasure, `; }` residue), never
        // context-sensitive. Over-demand is benign by construction: an
        // emitted carrier unused is noise, never a compile error.
        const memberTextNorm = normalizeTypeText(fm.typeText);
        for (const [k, e] of frameCarrierEntries) {
          if ((k === memberTextNorm || memberTextNorm.includes(k)) && !frameDemanded.has(e.carrierName)) {
            frameDemanded.add(e.carrierName);
            frameWorklist.push(e.carrierName);
          }
        }
      }
    }
  }
  for (const [, entry] of frameCarrierEntries) {
    if (!frameDemanded.has(entry.carrierName)) continue;
    // the member mapper is ALWAYS the internal-narrowing one: frame-carrier
    // fields are machinery data — positions, counters, calendar parts —
    // integer-semantic in every measured shape (the dateParts components,
    // the revive counts). The §6.4 floating-contract default belongs to the
    // genuine fractional positions of the public wire surface; these shapes
    // never carry one — and the compile gate (CS1503/CS0266 double→int) is
    // the measurement that proves which domain a shape lives in.
    const fmapper = mapDalMemberType;
    const lines: string[] = [];
    lines.push(`/// <summary>Carrier materialized from the reference anonymous object shape — the frame-carrier idiom (round-4): type literals in signature positions mirror as flat field carriers, verbatim member names (D-CS5).</summary>`);
    lines.push(`public sealed class ${entry.carrierName}\n{\n`);
    for (const fm of entry.members) {
      let mapped: string;
      try {
        mapped = fmapper(fm.typeText, fm.optional);
      } catch (e) {
        throw new Error(`frame carrier ${entry.carrierName} member '${fm.name}: ${fm.typeText}' mapping loud: ${(e as Error).message}`);
      }
      const needsNullForgiving = !fm.optional && isReferenceMapped(mapped) && !mapped.endsWith("?");
      const zeroInit = needsNullForgiving ? " = null!;" : ";";
      lines.push(`    /// <summary>Wire field ${fm.name}.</summary>\n`);
      lines.push(`    public ${mapped} ${csIdent(fm.name)}${zeroInit}\n`);
    }
    lines.push("}\n");
    frameCarrierTypes.push(lines.join("\n"));
  }
  const scanText = preScanText + internalAliasTypes.join("\n") + internalIfaceTypes.join("\n") + internalClassTypes.join("\n") + frameCarrierTypes.join("\n");
  // shared-support ownership gate — consuming modules reference the support
  // cross-assembly (global::PrimeBrick.Core.…) and must never re-emit it:
  // the duplication was the CS0104 ambiguity verified empirically (CS-W02
  // MG1). Exactly one manifest target owns the shared support types.
  const ownsSupport = target.supportOwner === true;
  const supportTypes: string[] = [];
  if (ownsSupport && (scanText.includes("ExtJsonObject") || scanText.includes("__MaterializeNative"))) supportTypes.push(EXT_JSON_OBJECT_TYPE);
  if (ownsSupport && scanText.includes("ExtJsonException")) supportTypes.push(EXT_JSON_EXCEPTION_TYPE);
  const engineHelpers = ownsSupport && (scanText.includes("__MaterializeNative") || scanText.includes("__IsSafeInteger")) ? ENGINE_HELPERS : undefined;
  const auxFinal = [...auxTypes];
  if (ownsSupport && scanText.includes("IntBox")) auxFinal.unshift(INT_BOX_TYPE);
  // module-local support — scan-driven exactly like the shared support:
  // ordered-set and the curated frame carriers land when conversion used
  // them. (Single-use in the assembly today; a second consumer forces the
  // ownership design through the compile gate — loud by construction.)
  // OrderedSet per-assembly ownership — the second consumer arrived in
  // CS-W03 (repository joins schema-domain inside dal-cs): exactly one
  // target per assembly emits the type, same-assembly consumers reference
  // it. The duplication the compile gate condemned (CS0101) is impossible
  // again by construction.
  if (target.orderedSetOwner === true && scanText.includes("OrderedSet<")) supportTypes.push(ORDERED_SET_TYPE);
  // Intl civil-extraction support — scan-driven exactly like OrderedSet:
  // the idiom's native-support mirror lands exactly when conversion used
  // it. Single-consumer today (the sequence module); a second consumer in
  // the same assembly forces the ownership design through the compile gate
  // — loud by construction, same doctrine as the assembly-support family.
  if (scanText.includes("IntlDateTime")) supportTypes.push(INTL_PART_TYPE);
  // assembly-local support ownership — the second consumer arrived in
  // CS-W03 batch-12 (EntityDecorators joins Repository inside dal-cs, both
  // scan Spread/MapAccess): per-target scan-driven emission duplicates the
  // types in the assembly (CS0101/CS0111 — the compile gate spoke). Exactly
  // one target per assembly owns the emission — unconditionally, since the
  // owner cannot scan what only its consumers use — and every consumer
  // references the types same-assembly. The owner must be a target inside
  // the compile perimeter from the start (types/types.ts, batch-11) so
  // inclusion order can never orphan the consumers. Zero MG1 surface: no
  // core-cs/sdk-cs generated file scans either type (verified batch-12).
  if (target.assemblySupportOwner === true) {
    supportTypes.push(SPREAD_TYPE);
    supportTypes.push(MAP_ACCESS_TYPE);
    // unconditional exactly like MAP_ACCESS — the owner cannot scan for
    // consumer needs (SortChain appears in entity-decorators, never in
    // types.ts): assembly-level support emits whole, consumers reference
    // same-assembly. The type is small and behaviorally inert when unused.
    supportTypes.push(LIST_CHAIN_TYPE);
    // REGEX_EXEC assembly-level exactly like MAP_ACCESS — measured defect
    // round-15 W-F incr-8: the scan-driven per-module emission orphaned the
    // consumers TWICE over. The MatchGroup consumer (entity-decorators)
    // never scans `.Exec(` — capture indexing converts where the exec call
    // itself never appears — and the scanning owner (repository) sits
    // OUTSIDE the compile perimeter under the transitional exclusions, so
    // the chain compile lost the shim while the probe (all files in) masked
    // the hole. The owner cannot scan what only its consumers use — the
    // established doctrine — unconditional ownership, inert when unused.
    supportTypes.push(REGEX_EXEC_TYPE);
    // the doc text carries the wire-contract literal "TypeError: <message>" —
    // raw angle brackets are malformed XML inside the doc comment (the
    // batch-10 CS1570 family) — escape at emission exactly like the frames.
    supportTypes.push(escapeCarrierDocXml(TYPE_ERROR_TYPE));
    // SHAPE_READ assembly-level exactly like MAP_ACCESS — the owner cannot
    // scan for consumer needs (the structural-recognition idiom lives in
    // field-key-custody, never in types.ts): unconditional ownership, inert
    // when unused (round-15 wave-G inc-6c).
    supportTypes.push(SHAPE_READ_TYPE);
    // JS_SCALAR_STRING assembly-level — same unconditional ownership doctrine
    // (the String() scalar-conversion sites live in ram-index et al., never
    // in the owner module): inert when unused (round-15 wave-G inc-7).
    supportTypes.push(JS_SCALAR_STRING_TYPE);
    // JS_TRUTHY assembly-level — same unconditional ownership doctrine:
    // the truthiness table is domain machinery, the file carrying it never
    // pays ownership arbitration (measured on the scan-driven cascade).
    supportTypes.push(JS_TRUTHY_TYPE);
    // JS_STR assembly-level — same unconditional ownership doctrine: the
    // slice sites live in consumer modules (sequence date arithmetic, the
    // randomUUID chain in repository) never in the owner (round-15 wave-G
    // inc-7).
    supportTypes.push(JS_STR_TYPE);
    // JS_DATE assembly-level exactly like MAP_ACCESS — measured defect
    // CS-W65 inc-2: the scan-driven per-module emission duplicated the class
    // in the core-cs assembly the moment a second module (field-validation,
    // the parseSequenceDirective fragment) scanned `JsDate.` — CS0101/CS0111
    // poisoned every compile-inclusion oracle of the assembly. Sequence is
    // the owner here, types/types.ts in dal-cs (ColumnPgIo consumer): both
    // emit unconditionally, consumers reference same-assembly, inert when
    // unused. INTL_PART scan-driven stays — measured single-emission in
    // every assembly today (the latent sibling, ledgered in the lane plan).
    supportTypes.push(JS_DATE_TYPE);
  }
  // transitive frame scan — nested frames referenced only inside another
  // carrier's own body (the batch-9 mega-frame family) never appear in the
  // scan text: selection iterates to fixpoint so a selected frame's body
  // contributes its own references. Deterministic: discovery order follows
  // the entries order each pass — scan-direct frames keep the exact legacy
  // sequence (byte-identical regeneration of every pre-batch-9 output).
  // cross-target frame ownership — a frame carrier consumed by a second
  // target inside the same assembly duplicates exactly like the support
  // types did (CS0101 — the compile gate speaks loud by construction).
  // The owning target emits it (the module whose shape the frame is);
  // consumers declare frameExclusions and reference the type same-assembly.
  // EntitySchemaMeta: schema-domain owns, entity-decorators consumes (the
  // structural-projection adaptation, batch-12).
  const frameExclusions = new Set<string>(target.frameExclusions ?? []);
  const frameEntries = Object.entries(FRAME_CARRIERS);
  const selectedFrames: string[] = [];
  const frameScanParts = [scanText];
  let frameScanChanged = true;
  while (frameScanChanged) {
    frameScanChanged = false;
    const frameScanText = frameScanParts.join("\n");
    for (const [frameName, frameText] of frameEntries) {
      if (selectedFrames.includes(frameName)) continue;
      if (frameExclusions.has(frameName)) continue;
      if (frameScanText.includes(frameName)) {
        selectedFrames.push(frameName);
        frameScanParts.push(frameText);
        frameScanChanged = true;
      }
    }
  }
  // frame-carrier single-owner emission (round-15 W-B): the curated carriers
  // are namespace-level public types — a carrier demanded by TWO modules of
  // the same assembly emitted in both is the CS0101 family measured in the
  // probe census (RelationFacet/SequenceDecl/UniqueMembershipFrame et al.).
  // The first target in manifest order owns the emission; every later
  // consumer references the same namespace-level type — same assembly, same
  // namespace, resolution exact. generateAll threads the run-scoped owner
  // set; standalone generateTarget callers get a fresh one (never wrong,
  // simply single-module).
  for (const frameName of selectedFrames) {
    const ownerKey = `${target.targetRepo}:${frameName}`;
    if (emittedFrameOwners?.has(ownerKey)) continue;
    emittedFrameOwners?.add(ownerKey);
    supportTypes.push(escapeCarrierDocXml(FRAME_CARRIERS[frameName]!));
  }
  const helperTypes: string[] = [];
  // internal object-shaped interfaces — the demand-driven internalIfaceTypes
  // loop owns this family now (round-15 W-A): the primitive path emitted a
  // PRIVATE nested carrier invisible to the instance-class consumers (the
  // repository CS0246 census) and object?-flattened every member — the rich
  // mapper carrier supersedes it exactly.
  // internal type-alias carriers — precomputed before the support scan so
  // their bodies feed frame selection; emitted exactly once, scan-driven.
  // internal carriers are PUBLIC namespace-level types, never nested shells:
  // the instance-class consumers reference them cross-class (the round-15
  // RepositoryOps-nesting bug — MatchCondition/SequenceRowSpec invisible to
  // the Repository class CS0246 ×22). helperTypes nests inside the module
  // static class by design; the carrier families route through publicTypes.
  for (const text of internalAliasTypes) publicTypes.push(text);
  for (const text of internalIfaceTypes) publicTypes.push(text);
  for (const text of internalClassTypes) publicTypes.push(text);
  // round-15 W-D — frame carriers are assembly-shared types now (run-scoped
  // ownership): they emit at namespace level exactly like the internal-carrier
  // family. The historical helperTypes nesting was the double defect measured
  // in the probe: invisible to namespace-level carriers in functional modules
  // (the QueryBuilder CS0246 family), dropped ENTIRELY in type-only modules
  // that have no static class to nest into (the types/types.ts family — the
  // VectorSearchOptions frames vanished silently while references resolved).
  for (const text of frameCarrierTypes) publicTypes.push(text);

  const emittedText = emitSkeleton({
    targetNamespace: target.targetNamespace,
    sourceFingerprint: fingerprint,
    pipelineVersion: PIPELINE_VERSION,
    analysis,
    members,
    helperTypes,
    supportTypes,
    engineHelpers,
    internalMethods,
    auxTypes: auxFinal,
    publicTypes,
    exclusions: new Set(Object.keys(target.exclusions ?? {})),
  });

  const outputPath = path.join(resolveSibling(converterRoot, targetRepoName), target.targetFile);
  return {
    target,
    emittedText,
    outputPath,
    coverage: { source: target.source, targetFile: target.targetFile, symbols: coverageSymbols },
  };
}

export function isFailure(r: GenerationResult | GenerationFailure): r is GenerationFailure {
  return "errors" in r;
}

export function generateAll(converterRoot: string, manifest: ConversionManifest): { results: GenerationResult[]; failures: GenerationFailure[]; nativeCoverages: TargetCoverage[] } {
  // round-15 W-D — assembly-scoped frame ownership: the shape registry
  // accumulates across every target of the run (first-registrar owns), so
  // the reset is exactly once per run, never per module.
  resetFrameShapeCarriers();
  resetGenericCarrierStringParams();
  // §6.5 resolution — TS exported symbol → qualified C# placement, across
  // every manifest target. Surfaces compose by reference, exactly like the
  // reference modules do (envelope consumes the already-converted ext-json).
  const resolution = new Map<string, string>();
  for (const t of manifest.targets) {
    for (const [sym, placement] of Object.entries(t.symbols ?? {})) {
      resolution.set(sym, `global::${t.targetNamespace}.${placement}`);
    }
  }
  const results: GenerationResult[] = [];
  const failures: GenerationFailure[] = [];
  const nativeCoverages: TargetCoverage[] = [];
  const emittedFrameOwners = new Set<string>();
  for (const target of manifest.targets) {
    // native-shell boundary — engine-bound modules never convert: their
    // symbols already registered in the resolution table above (consumers
    // reference the hand-written shell verbatim), and coverage counts every
    // declared symbol shell-native — the honest measured seam, never silent.
    if (target.nativeShell === true) {
      nativeCoverages.push({
        source: target.source,
        targetFile: `(native shell — ${target.targetNamespace})`,
        symbols: Object.keys(target.symbols ?? {}).map((name) => ({
          name,
          status: "shell-native" as const,
          detail: "engine-binding module — hand-written native shell carries the surface (class separation D-CS6); consumers resolve to the shell placement verbatim",
        })),
      });
      continue;
    }
    // Lane dispatch — the emission paths share the input channel
    // doctrine (ts-morph analysis of the fingerprinted TS source) and the
    // result/coverage shapes, never the conversion machinery: cs converts
    // T1/T2-first, rust and go are fragment-first (rs-emit.ts/go-emit.ts
    // headers document why).
    const r = target.lang === "rs" ? generateTargetRs(converterRoot, target)
      : target.lang === "go" ? generateTargetGo(converterRoot, target)
      : generateTarget(converterRoot, target, resolution, emittedFrameOwners);
    if (isFailure(r)) failures.push(r);
    else results.push(r);
  }
  return { results, failures, nativeCoverages };
}
