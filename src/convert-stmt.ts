/**
 * convert-stmt — TS statement AST → CsStmt target tree.
 *
 * T2-numeric-narrowing (declared idiom): inside module-internal functions,
 * number-typed locals/params are positions, counters, indexes or flags —
 * they convert to `int`. Tree VALUES never live in number-typed locals of
 * internal machinery (they flow as object?); the idiom is enumerable in the
 * registry and the oracle owns behavioral verification. Exported API
 * signatures follow the §6.4 table instead (number → double).
 */
import type { Expression, Node, Statement, VariableDeclaration } from "ts-morph";
import { SyntaxKind, ts } from "ts-morph";
import type { CsExpr, CsStmt } from "./csharp-emit.js";
import { convertExpr, convertCondition, ConversionUnsupported, pushScope, popScope, resolveIdent, recordNumKind, recordCharVar, recordCharVarDirect, isStringTyped, mirrorNumKind, registerParamNumKinds, narrowIntArg, type ConversionContext } from "./convert-expr.js";
import { csIdent, mapType, resolveStructuralText, isStringUnionAlias, frameShapeCarrier, normalizeTypeText } from "./transpile.js";
import { PHASE_FLATTENED_MEMBERS } from "./support-emit.js";
export { normalizeTypeText } from "./transpile.js";

const exprStmt = (expr: CsExpr): CsStmt => ({ kind: "expr", expr });

/** TS type node → C# type name — internal-machinery numeric narrowing applies. */
export function typeNodeToCs(typeText: string, typeParamsInScope: ReadonlySet<string> = new Set<string>()): string {
  // whitespace normalization FIRST — reference annotations span lines
  // (`{\n  sqlName: string;\n}`) and the table keys are single-line:
  // without collapsing, multiline annotations never match. Same rule as
  // the public table, never a second normalization regime.
  const t = normalizeTypeText(typeText);
  // anonymous-shape frame carriers — registered failure-driven by the module
  // prescan (round-4 machinery); a hit means the shape materializes as a
  // carrier type in this module's emission.
  const frameHit = frameShapeCarrier(t);
  if (frameHit) return frameHit.carrierName;
  if (t === "string") return "string";
  if (t === "number") return "int"; // T2-numeric-narrowing — internal machinery (round-6 ratified: BCL interop dominates the numeric surface — the long experiment measured 58 CS1503 errors, probe incr-2; epoch-ms widening is the local mechanism instead)
  if (t === "boolean") return "bool";
  if (t === "void") return "void";
  if (t === "never") return "void";
  if (t === "unknown") return "object?";
  if (t === "number[]") return "global::System.Collections.Generic.List<int>";
  if (t === "string[]") return "global::System.Collections.Generic.List<string>";
  if (t === "readonly number[]") return "global::System.Collections.Generic.List<int>";
  if (t === "readonly string[]") return "global::System.Collections.Generic.List<string>";
  // string | null | undefined — the nullable-string union in full spelling
  // (round-15 wave-G inc-7: normalizeDefaultExpr in schema-type-normalize).
  // The trailing-union branches below never fire on the three-member form —
  // exact string is the honest nullable mirror.
  if (t === "string | null | undefined" || t === "string | undefined | null") return "string?";
  if (t === "Scope[]") return "global::System.Collections.Generic.List<Scope>";
  if (t === "{ i: number }") return "IntBox";
  if (t === "EntityClass") return "global::System.Type";
  if (t === "EntityWriteAction") return "string"; // string-literal union — same collapse as the sql operator family
  if (t === "EntityEventsConfig") return "object?"; // false | frame mixed union — manifest-excluded, positions collapse (batch-11 ratified)
  if (t === "EntityEventsConfig | undefined") return "object?";
  if (t === "EntityEventPort") return "EntityEventPort"; // converted port — same-module reference, verbatim
  // round-15 wave-G inc-7 wide-carrier collapse — direct references to the
  // write-options algebra siblings (TIC ledger 2026-12-29). The wide carrier
  // physically carries every algebra member, so any reference to the sibling
  // types collapses losslessly to WriteOptions — the mirror of the reference
  // runtime open-bag contract (the five as-cast re-reads). Generic arguments
  // recurse through the same channel. Bounded to exact head names; anything
  // else falls through to the verbatim/table paths untouched.
  {
    const algMatch = t.match(/^(AuditableWriteOptions|MatchByOptions|UpsertOptions|BulkOptions)(?:<(.+)>)?$/);
    if (algMatch) {
      const inner = algMatch[2];
      if (inner) {
        const args = inner.split(",").map((a) => typeNodeToCs(a.trim(), typeParamsInScope));
        return `WriteOptions<${args.join(", ")}>`;
      }
      return "WriteOptions<dynamic>";
    }
  }
  // round-15 wave-G inc-7 — phase-flattened intersection erasure, the
  // TEXTUAL channel (the only channel the measured family reaches: the
  // shape nests inside Promise<> and the generic-application recursion is
  // text-based). Measured shape repository.ts:1907: `SequenceRowSpec &
  // { partitions: SequencePartitions; at?: Date }` — a table-registered
  // carrier reference intersected with an inline literal whose members
  // are EXACTLY the resolution-time additions the carrier physically
  // flattened in (the shared PHASE_FLATTENED_MEMBERS key set couples the
  // two sides — erasure without the physical enrichment would be silent
  // semantic loss). The validation is exact member-set equality: any
  // deviation — extra literal member, missing member, foreign reference —
  // falls loud through the normal unsupported path, never approximates.
  if (t.includes(" & ")) {
    const parts: string[] = [];
    let pfDepth = 0; let pfCur = "";
    for (let ci = 0; ci < t.length; ci++) {
      const ch = t[ci]!;
      if (ch === "<" || ch === "{" || ch === "(" || ch === "[") pfDepth++;
      if (ch === ">" || ch === "}" || ch === ")" || ch === "]") pfDepth--;
      if (ch === "&" && pfDepth === 0) {
        parts.push(pfCur.trim());
        pfCur = "";
        continue;
      }
      pfCur += ch;
    }
    parts.push(pfCur.trim());
    if (parts.length >= 2) {
      let refName: string | null = null;
      let pfOk = true;
      const litNames: string[] = [];
      for (const p of parts) {
        if (/^[A-Z]\w*$/.test(p)) {
          if (refName !== null || !(p in PHASE_FLATTENED_MEMBERS)) { pfOk = false; break; }
          refName = p;
        } else if (p.startsWith("{") && p.endsWith("}")) {
          const litInner = p.slice(1, -1);
          let liDepth = 0; let liCur = "";
          const segs: string[] = [];
          for (let li = 0; li < litInner.length; li++) {
            const lc = litInner[li]!;
            if (lc === "<" || lc === "{" || lc === "(" || lc === "[") liDepth++;
            if (lc === ">" || lc === "}" || lc === ")" || lc === "]") liDepth--;
            if (lc === ";" && liDepth === 0) {
              segs.push(liCur.trim());
              liCur = "";
              continue;
            }
            liCur += lc;
          }
          if (liCur.trim().length > 0) segs.push(liCur.trim());
          for (const s of segs) {
            const nm = s.match(/^([\w$]+)\s*\??\s*:/);
            if (!nm) { pfOk = false; break; }
            litNames.push(nm[1]!);
          }
        } else { pfOk = false; break; }
      }
      if (pfOk && refName !== null) {
        const flattened = PHASE_FLATTENED_MEMBERS[refName]!.map(([mn]) => mn);
        const exact = litNames.length === flattened.length && litNames.every((ln) => flattened.includes(ln));
        if (exact) return refName;
      }
    }
    // CS-W65 increment-3 — the type-param intersection erasure. Measured
    // family: `TResult & { similarity?: number; distance?: number }`
    // (vectorSearch return, repository.ts) and `TResult & { _total_records?:
    // bigint | null }` (findByPage cast) — an OPEN TYPE PARAMETER intersected
    // with an inline literal of computed columns. The refinement has zero
    // runtime presence (the evaporation doctrine — type parameters are
    // compile-time precision, erased in TS exactly as in C#) and the mirror
    // world carries the rows dynamically (HydrateEntityRows returns
    // List<ExtJsonObject> — the computed-column reads convert through the
    // tree channel whatever the annotation says), so the erasure to the head
    // is behaviorally exact by construction. Bounded exact-shape: exactly two
    // members, the head a type parameter IN SCOPE, the literal's members ALL
    // optional (the computed-column refinement shape — a required member
    // would be a semantic commitment the erasure could silently lose, never
    // admitted). Anything wider stays loud through the normal path.
    if (parts.length === 2) {
      const [head, lit] = parts;
      if (head !== undefined && lit !== undefined && typeParamsInScope.has(head) && lit.startsWith("{") && lit.endsWith("}")) {
        const litInner = lit.slice(1, -1);
        let tpDepth = 0; let tpCur = "";
        const tpSegs: string[] = [];
        for (let li = 0; li < litInner.length; li++) {
          const lc = litInner[li]!;
          if (lc === "<" || lc === "{" || lc === "(" || lc === "[") tpDepth++;
          if (lc === ">" || lc === "}" || lc === ")" || lc === "]") tpDepth--;
          if (lc === ";" && tpDepth === 0) {
            tpSegs.push(tpCur.trim());
            tpCur = "";
            continue;
          }
          tpCur += lc;
        }
        if (tpCur.trim().length > 0) tpSegs.push(tpCur.trim());
        const allOptional = tpSegs.length > 0 && tpSegs.every((s) => /^[\w$]+\?\s*:/.test(s));
        if (allOptional) return typeNodeToCs(head, typeParamsInScope);
      }
    }
  }
  if (t === "SqlOperator" || t === "SqlSortDirection" || t === "SqlJoinType" || t === "SqlExpressionOperand") return "string";
  // registered string-literal union aliases — the module-local structural
  // knowledge (transpile registry, batch-13): type positions collapse to
  // string exactly like the hardcoded family above. The collapse is
  // semantics-neutral across the internal/public numeric divide — string
  // is string in both tables — so the registry check is safe in every
  // table. MUST precede the uppercase-verbatim rule: the alias never emits
  // a type, verbatim is always a silent lie (the RenderTimeToken leak —
  // the Sequence.cs compile census).
  if (isStringUnionAlias(t)) return "string";
  // CS-W65 increment-5 — the INLINE string-literal union collapse, the same
  // ratified doctrine as the registered-alias family above with no alias
  // name: `"sez" | "sez2" | "sez3"` (sequenceRevive's revive_slot cast,
  // repository.ts) is the compile-time refinement of the string domain —
  // the value is a runtime string in every position and the consumption is
  // dynamic-key (the keyof erasure doctrine exactly). Bounded exact-shape:
  // every member a double-quoted string literal — single-quote spellings
  // and mixed unions stay loud, never approximated. The split tracks the
  // quote state: a `|` inside a literal never splits.
  if (t.startsWith("\"")) {
    const luMembers: string[] = [];
    let luCur = "";
    let luInQuote = false;
    let luEscaped = false;
    let luOk = true;
    for (let ci = 0; ci < t.length; ci++) {
      const ch = t[ci]!;
      if (luEscaped) { luCur += ch; luEscaped = false; continue; }
      if (ch === "\\" && luInQuote) { luCur += ch; luEscaped = true; continue; }
      if (ch === "\"") { luCur += ch; luInQuote = !luInQuote; continue; }
      if (ch === "|" && !luInQuote) {
        luMembers.push(luCur.trim());
        luCur = "";
        continue;
      }
      luCur += ch;
    }
    if (luCur.trim().length > 0) luMembers.push(luCur.trim());
    if (luMembers.length >= 2) {
      for (const m of luMembers) {
        if (!/^"([^"\\]|\\.)*"$/.test(m)) { luOk = false; break; }
      }
      if (luOk) return "string";
    }
  }
  if (t === "Buffer") return "byte[]";
  if (t === "Buffer | null") return "byte[]?";
  if (t === "Uint8Array") return "byte[]"; // Web Crypto era byte buffer — same mirror as Buffer
  if (t === "Uint8Array | null") return "byte[]?";
  // round-15 wave-G increment-2 — nullable numerics mirror long?, never int?.
  // The epoch-ms chain (deadline = Date.now() + budget ≈ 1.7e12 — variable,
  // assertBulkAlive param, bulkBegin return frame — ALL annotated `number | null`)
  // overflows int32 — the compile gate measured it (CS0266 census). Nullable
  // numerics are VALUE payloads, not index/arithmetic machinery: they never
  // index arrays without .Value in either world, so the BCL-interop rationale
  // for int-narrowing does not apply — and long? is exact for every measured
  // payload domain (epoch-ms, durations, precision/scale, ordinals — all
  // integer-valued). Uniform widening type-checks the whole chain with zero
  // flow analysis: same annotation, same mirror, positions agree by construction.
  if (t === "number | null") return "long?";
  if (t === "number | undefined") return "long?";
  if (t === "number | null | undefined") return "long?";
  // nullable-union normalization — `X | null` over reference types converts
  // to the nullable reference; multi-unions stay loud (never silently lossy).
  if (!t.startsWith("(") && t.endsWith(" | null") && !t.slice(0, -7).includes(" | ")) {
    const inner = typeNodeToCs(t.slice(0, -7).trim(), typeParamsInScope);
    return inner.endsWith("?") ? inner : inner + "?";
  }
  // trailing ` | undefined` — the resolution-preserved nullability signal.
  // No inner-union guard here by construction: ` | ` sequences INSIDE frame
  // shapes (`sort?: "asc" | "desc"`) are structural noise the recursion
  // already handles; genuine top-level multi-unions throw loud inside the
  // recursion exactly like before — nothing approximates silently either way.
  if (!t.startsWith("(") && t.endsWith(" | undefined")) {
    const inner = typeNodeToCs(t.slice(0, -12).trim(), typeParamsInScope);
    return inner.endsWith("?") ? inner : inner + "?";
  }
  // CS-W66 — AsyncIterable<X> — the lazy async-stream type. The exact
  // mirror is IAsyncEnumerable<X>: same pull-based lazy iteration contract,
  // same single-pass semantics — the C# 8 async-iterator construct is the
  // structural mirror of the JS async generator, zero invention.
  if (t.startsWith("AsyncIterable<") && t.endsWith(">")) {
    const el = typeNodeToCs(t.slice("AsyncIterable<".length, -1).trim(), typeParamsInScope);
    return `global::System.Collections.Generic.IAsyncEnumerable<${el}>`;
  }
  // CS-W66 — the buffered-or-streaming union erasure: `X[] | AsyncIterable<X>`
  // (the findAll return, repository.ts:854). The two members discriminate at
  // consumption by caller KNOWLEDGE (stream:true was passed or not — measured
  // entity-service.ts:2067/509-593: consumers cast without ever inspecting),
  // never by runtime shape. No static type in the mirror expresses the union;
  // object is the exact honest carrier — both members assign, consumers cast
  // exactly like the reference does. Position-independent: the union means
  // the same in every position. Bounded exact-shape: one array member + one
  // AsyncIterable member over the same element type — anything else falls
  // loud exactly like before.
  {
    const unionParts = t.split(" | ").map((pp) => pp.trim());
    if (unionParts.length === 2) {
      const arrayPart = unionParts.find((pp) => pp.endsWith("[]"));
      const streamPart = unionParts.find((pp) => pp.startsWith("AsyncIterable<") && pp.endsWith(">"));
      if (arrayPart !== undefined && streamPart !== undefined
        && arrayPart.slice(0, -2) === streamPart.slice("AsyncIterable<".length, -1)) {
        return "object";
      }
    }
  }
  // fabric ordered-set — insertion-ordered set semantics (the contract of
  // [...set] iteration order); the support type emits with the module.
  if (t === "ReadonlySet<string>" || t === "Set<string>") return "OrderedSet<string>";
  // anonymous frames — curated registry entries, deterministic-named carriers.
  // The shape text is the key: same shape, same carrier, never improvised.
  if (t === "{ tableSchema?: string; tableName?: string }") return "EntitySchemaMeta";
  if (t === "{ entity?: string; schema?: string; allowed?: string[] }") return "SchemaDomainViolationDetails";
  if (t === "Record<string, string>") return "global::System.Collections.Generic.Dictionary<string, string>";
  // resolver/injection function types — the port shape.
  const fnMatch = t.match(/^\((\w+): (\w+)\) => (.+)$/);
  if (fnMatch) {
    const pt = typeNodeToCs(fnMatch[2]!, typeParamsInScope);
    const rt = typeNodeToCs(fnMatch[3]!.trim(), typeParamsInScope);
    return `global::System.Func<${pt === "int" ? "double" : pt}, ${rt}>`;
  }
  // constructor tokens + key types — MUST precede the uppercase-verbatim
  // rule: these names are uppercase-led too, and verbatim emission would be
  // a silent lie (no such types exist in the mirror world).
  if (t === "Function") return "global::System.Type";
  if (t === "PropertyKey") return "string"; // entity property keys are never symbols/numbers in practice — the SQL-named collapse, coverage-noted
  // Map/WeakMap/Set generic applications — the collection mirrors, recursive
  // type arguments. MUST precede the uppercase-verbatim delegation path:
  // the carrier-generic regex below never matches these (excluded heads).
  if (t.startsWith("Map<") || t.startsWith("WeakMap<") || t.startsWith("ReadonlyMap<")) {
    const innerArgs = t.slice(t.indexOf("<") + 1, -1);
    // depth-aware top-level comma — nested generic arguments carry commas
    // of their own; naive indexOf would split inside them.
    let depth = 0; let commaAt = -1;
    for (let ci = 0; ci < innerArgs.length; ci++) {
      const ch = innerArgs[ci];
      if (ch === "<") depth++;
      else if (ch === ">") depth--;
      else if (ch === "," && depth === 0) { commaAt = ci; break; }
    }
    if (commaAt > 0) {
      const k = typeNodeToCs(innerArgs.slice(0, commaAt).trim(), typeParamsInScope);
      const v = typeNodeToCs(innerArgs.slice(commaAt + 1).trim(), typeParamsInScope);
      return `global::System.Collections.Generic.Dictionary<${k}, ${v}>`;
    }
  }
  if (t.startsWith("Set<") && t.endsWith(">")) {
    const el = typeNodeToCs(t.slice(4, -1).trim(), typeParamsInScope);
    return `OrderedSet<${el}>`;
  }
  // Array<T> generic-head spelling — same recursion doctrine as Map/Set
  // (round-15 wave-G inc-7: the ext-scan row shapes in ram-index/
  // secured-uniqueness cast positions — `Array<{ entity_uuid: string;
  // value: unknown }>`). The element type resolves recursive: frame shapes
  // hit the curated registry inside, primitives the standard table.
  if (t.startsWith("Array<") && t.endsWith(">") && !t.startsWith("Array<,")) {
    const el = typeNodeToCs(t.slice("Array<".length, -1).trim(), typeParamsInScope);
    return `global::System.Collections.Generic.List<${el}>`;
  }
  // Promise<X> generic application — the Task mirror, recursive inner
  // resolution exactly like Array (round-15 wave-G inc-7 closure-grind:
  // the withSeqTx delegate parameter `(r: Repository) => Promise<T>` — the
  // arrow-type machinery recurses into the return type and hit the loud
  // fallthrough here). Async signatures strip Promise at the method level
  // through their own machinery — this rule serves the TYPE positions:
  // delegate type arguments, frame members, nested compositions.
  if (t.startsWith("Promise<") && t.endsWith(">")) {
    const inner = typeNodeToCs(t.slice("Promise<".length, -1).trim(), typeParamsInScope);
    return inner === "void"
      ? "global::System.Threading.Tasks.Task"
      : `global::System.Threading.Tasks.Task<${inner}>`;
  }
  // Pick<X, keys> collapse (round-15 wave-G inc-7: comparablePgType in
  // schema-type-normalize — Pick<SchemaColumnMeta, "typname" | …>). The
  // measured domain decides honestly: every picked member is OPTIONAL in
  // the full carrier (typname/typcategory/dataType/formatType all
  // `string | null` optional in SchemaColumnMeta), so the full type admits
  // exactly the partial shapes the reference call sites construct
  // (`{ typname: base }` materializes through the target-typed literal
  // machinery; the spread sites carry full metas). X's own mirror is the
  // honest parameter type; compile-time precision loss coverage-noted.
  {
    const pickMatch = t.match(/^Pick<([A-Z]\w*),\s*.+>$/);
    if (pickMatch) return typeNodeToCs(pickMatch[1]!, typeParamsInScope);
  }
  // Record<K, V> recursion — MUST precede the uppercase-verbatim rule: Record
  // is an uppercase-led generic head too, and verbatim re-emission is a type
  // that does not exist in the mirror world (the batch-12 census leak —
  // EntityPersistenceMeta["columns"] resolving to Record<string, {meta shape}>).
  // Depth-aware top-level comma — nested generic arguments carry commas of
  // their own. unknown/any values keep the ExtJsonObject json-tree collapse —
  // the indexer/GetOrNull machinery the bodies use is load-bearing there.
  if (t.startsWith("Record<") && t.endsWith(">")) {
    const recArgs = t.slice("Record<".length, -1);
    let rdepth = 0; let rcommaAt = -1;
    for (let ci = 0; ci < recArgs.length; ci++) {
      const ch = recArgs[ci];
      if (ch === "<") rdepth++;
      else if (ch === ">") rdepth--;
      else if (ch === "," && rdepth === 0) { rcommaAt = ci; break; }
    }
    if (rcommaAt > 0) {
      const rawVal = recArgs.slice(rcommaAt + 1).trim();
      if (rawVal === "unknown" || rawVal === "any") return "global::PrimeBrick.Core.ExtJsonObject";
      const rk = typeNodeToCs(recArgs.slice(0, rcommaAt).trim(), typeParamsInScope);
      const rv = typeNodeToCs(rawVal, typeParamsInScope);
      return `global::System.Collections.Generic.Dictionary<${rk}, ${rv}>`;
    }
  }
  // converted interfaces — the class carries the same name. TypeScript
  // generic container heads are NEVER verbatim-convertible — bare `Record`
  // is what the checker prints for an indexed-access it cannot project
  // (the batch-12 census leak): verbatim emission is a type that does not
  // exist in the mirror world, so the heads fall loud and the structural
  // resolution path produces the full parametrized shape instead.
  if (typeParamsInScope.has(t)) return t;
  // generalized-table consultation BEFORE the verbatim passthrough — the
  // same unification doctrine as the member mapper (batch-13): registered
  // union aliases and transparent alias mirrors carry ratified resolutions
  // in the generalized table; the verbatim passthrough is only for genuine
  // converted carriers, which the generalized table passes through
  // identically — no legitimate carrier resolution changes.
  {
    const generalizedEarly = mapType(t);
    if (generalizedEarly !== null && generalizedEarly !== t) return generalizedEarly;
  }
  if (/^[A-Z]\w+$/.test(t) && !["Record", "Map", "WeakMap", "ReadonlyMap", "Set", "ReadonlySet", "Array", "ReadonlyArray", "Promise"].includes(t)) return t;
  if (t.startsWith("Record<string,")) return "global::PrimeBrick.Core.ExtJsonObject";
  // the public table is the generalized superset — internal narrowing owns
  // the entries above (number→int et al.); everything else delegates before
  // loudness. One type system, two narrowing contexts — never two tables.
  const generalized = mapType(t);
  if (generalized !== null) return generalized;
  throw new ConversionUnsupported(`type annotation '${typeText}'`, "not in the internal type table");
}

/** declaration type decision: explicit annotation wins; var otherwise.
 *  Type-computation annotations (indexed access et al.) resolve through the
 *  compiler's own evaluation — never a guess — when the text table is loud. */
function declType(decl: VariableDeclaration): string | null {
  const typeNode = decl.getTypeNode();
  if (typeNode) {
    const annText = typeNode.getText();
    try {
      return typeNodeToCs(annText);
    } catch (e) {
      if (!(e instanceof ConversionUnsupported)) throw e;
      let structuralFailed = false;
      const structural = resolveStructuralText(typeNode);
      if (structural !== null) {
        try {
          return typeNodeToCs(structural);
        } catch (e2) {
          if (!(e2 instanceof ConversionUnsupported)) throw e2;
          structuralFailed = true;
        }
      }
      // CS-W65 increment-7 — the inline object-literal array erasure, LAST
      // RESORT by construction: a local annotation `{...}[]` whose shape owns
      // a registered frame resolves to the carrier through the structural
      // path above (the EqualityLiteralFrame family — measured: preempting it
      // destroyed correct carrier resolutions corpus-wide). Only when NO frame
      // exists — the shape is born and consumed inside one method body, never
      // crossing a boundary — the compile-time bookkeeping erases to the
      // dynamic list: every consumption owns established dynamic machinery.
      // Position-aware: this channel serves local variable declarations only;
      // the shared textual table never sees this rule (measured: the
      // unconditional placement broke the compile-inclusion oracles).
      if (structuralFailed || structural === null) {
        if (annText.startsWith("{") && annText.endsWith("}[]")) {
          return "global::System.Collections.Generic.List<global::PrimeBrick.Core.ExtJsonObject>";
        }
      }
      throw e;
    }
  }
  return null;
}

function convertVariableStatement(node: Node, ctx: ConversionContext): CsStmt[] {
  const vs = node as import("ts-morph").VariableStatement;
  const out: CsStmt[] = [];
  for (const decl of vs.getDeclarations()) {
    const nameNode = decl.getNameNode();
    // object destructuring — `var { a, b: x } = spec` has no C# mirror
    // syntax; the exact behavioral mirror is member extraction, one decl
    // per binding, same evaluation order. Bounded: plain and renamed
    // bindings convert; defaults (undefined-triggered, type-directed
    // nullability) and rest elements (remainder-object construction is
    // type-directed spread machinery) stay loud rather than leak verbatim.
    // array destructuring — `var [y, m] = list`: no C# mirror syntax; the
    // exact behavioral mirror is element extraction by ordinal position.
    // The initializer evaluates ONCE into a temp (evaluating per-binding
    // would duplicate side effects — a semantic lie), then one decl per
    // binding. Bounded strict: plain identifier elements only — holes,
    // defaults, rest elements and nested patterns stay loud, never verbatim.
    if (nameNode.getKind() === SyntaxKind.ArrayBindingPattern) {
      const init = decl.getInitializer();
      if (!init) throw new ConversionUnsupported("array destructuring without initializer", "cannot extract elements from nothing");
      const elements = (nameNode as import("ts-morph").ArrayBindingPattern).getElements();
      for (const el of elements) {
        if (el.getKind() !== SyntaxKind.BindingElement) {
          throw new ConversionUnsupported("array destructuring hole", "positional skipping is control-flow data — loud, never verbatim");
        }
        const binding = el as import("ts-morph").BindingElement;
        if (binding.getDotDotDotToken()) {
          throw new ConversionUnsupported("array destructuring rest element", "the remainder-slice construction is type-directed machinery — loud, never verbatim");
        }
        if (binding.getInitializer()) {
          throw new ConversionUnsupported("array destructuring default value", "undefined-triggered defaults are type-directed nullability machinery — loud, never verbatim");
        }
        if (binding.getNameNode().getKind() !== SyntaxKind.Identifier) {
          throw new ConversionUnsupported("nested binding pattern", "nested destructuring is composition machinery — loud, never verbatim");
        }
      }
      // CS-W65 inc-8 — the Promise.all heterogeneous parallel join:
      // `const [a, b] = await Promise.all([E1, E2])` is a CONCURRENCY
      // statement, not a value construction — the two interrogations must
      // travel concurrently on the driver, serializing them is a behavioral
      // reduction. The exact mirror is the canonical heterogeneous C#
      // idiom: hot task locals (C# tasks start synchronously like JS
      // promises), the Task.WhenAll join, then per-task await extraction —
      // awaiting a completed task yields the result with no AggregateException
      // wrapping (never `.Result`). The error path converges: rejection and
      // fault both propagate as the method throw; the timing difference
      // (fast-reject JS vs complete-all C#) is unobservable for side-effect-
      // free queries. Bounded strict: exact arity, array-literal argument,
      // await position — every other Promise.all shape stays loud.
      {
        const isPromiseAllAwait = init.getKind() === SyntaxKind.AwaitExpression
          && (init as import("ts-morph").AwaitExpression).getExpression().getKind() === SyntaxKind.CallExpression
          && ((init as import("ts-morph").AwaitExpression).getExpression() as import("ts-morph").CallExpression).getExpression().getText() === "Promise.all";
        if (isPromiseAllAwait) {
          const paCall = (init as import("ts-morph").AwaitExpression).getExpression() as import("ts-morph").CallExpression;
          const paArgs = paCall.getArguments();
          if (paArgs.length !== 1 || paArgs[0]!.getKind() !== SyntaxKind.ArrayLiteralExpression) {
            throw new ConversionUnsupported("Promise.all(...) with non-literal argument", "only the array-literal join mirrors — a computed promise array is a conversion decision");
          }
          const taskExprs = (paArgs[0] as import("ts-morph").ArrayLiteralExpression).getElements();
          if (taskExprs.length !== elements.length) {
            throw new ConversionUnsupported("Promise.all destructuring arity mismatch", "the join arity must match the bindings exactly — partial extraction is a conversion decision");
          }
          const pairs: readonly (readonly [string, string])[] = elements.map((el, idx) => {
            const binding = el as import("ts-morph").BindingElement;
            const emittedName = csIdent(resolveIdent(ctx, binding.getName()));
            const taskName = emittedName + "Task";
            out.push({ kind: "decl", typeName: "var", name: taskName, init: convertExpr(taskExprs[idx]!, ctx) });
            return [emittedName, taskName] as const;
          });
          const whenAllCall: CsExpr = {
            kind: "call",
            target: { kind: "raw", text: "global::System.Threading.Tasks.Task.WhenAll" } as CsExpr,
            args: pairs.map(([, tn]) => ({ kind: "ident", name: tn }) as CsExpr),
          };
          out.push({ kind: "expr", expr: { kind: "await", operand: whenAllCall } as CsExpr });
          for (const [emittedName, taskName] of pairs) {
            out.push({ kind: "decl", typeName: "var", name: emittedName, init: { kind: "await", operand: { kind: "ident", name: taskName } as CsExpr } as CsExpr });
          }
          continue;
        }
      }
      const csInit = convertExpr(init, ctx);
      const tmpCount = (ctx.renameCounters.get("destructureTmp") ?? 0) + 1;
      ctx.renameCounters.set("destructureTmp", tmpCount);
      const tmpName = "destructureSrc" + String(tmpCount);
      out.push({ kind: "decl", typeName: "var", name: tmpName, init: csInit });
      elements.forEach((el, idx) => {
        const binding = el as import("ts-morph").BindingElement;
        const emittedName = csIdent(resolveIdent(ctx, binding.getName()));
        const indexed: CsExpr = { kind: "index", obj: { kind: "ident", name: tmpName }, index: { kind: "raw", text: String(idx) } };
        out.push({ kind: "decl", typeName: "var", name: emittedName, init: indexed });
        recordNumKind(ctx, emittedName, indexed);
        // round-11 M-D — numeric destructuring extractions: the checker element
        // type `number` over a parse/mapping pipeline materializes double in the
        // mirror (double.Parse emission); the lattice records the mirror truth
        // so call-boundary narrowing fires downstream. Bounded: element text
        // exactly number, numericNarrowing modules only.
        if (ctx.numericNarrowing && ctx.scopes[ctx.scopes.length - 1]!.numKinds.get(emittedName) === undefined) {
          const srcInit = decl.getInitializerOrThrow();
          const initTypeText = srcInit.getType().getText();
          const elemM = /^(?:ReadonlyArray<(.+)>|(.+)\[\])$/.exec(initTypeText);
          const elemText = elemM ? (elemM[1] ?? elemM[2] ?? "").trim() : "";
          if (elemText === "number") ctx.scopes[ctx.scopes.length - 1]!.numKinds.set(emittedName, "double");
        }
      });
      continue;
    }
    if (nameNode.getKind() === SyntaxKind.ObjectBindingPattern) {
      const init = decl.getInitializer();
      if (!init) throw new ConversionUnsupported("object destructuring without initializer", "cannot extract members from nothing");
      const csInit = convertExpr(init, ctx);
      const bindingElements = (nameNode as import("ts-morph").ObjectBindingPattern).getElements();
      // CS-W65 increment-4 — the rest-element strip idiom. Measured shape
      // (repository.ts:999, findByPage): `const { _total_records, ...rest } =
      // x as any` — the window-function computed column extracted and the
      // remainder object kept. The reference NEVER mutates the source
      // (destructuring is pure), the rows are ExtJsonObject in the mirror —
      // the exact behavioral mirror is the copy-enumeration skipping the
      // extracted keys; member extraction is the tree-channel GetOrNull
      // (missing-key tolerant exactly like the dynamic read it mirrors).
      // Bounded exact-shape: the initializer is the explicit dynamic erasure
      // (`as any`/`as unknown` — the author telling the destructuring is a
      // dynamic operation TS cannot type), every binding a plain identifier,
      // no defaults, no nested patterns, the rest element LAST with a plain
      // identifier name. Carrier-static operands and every other shape stay
      // loud exactly like before — never measured, never admitted.
      const restBinding = bindingElements.find((el) => (el as import("ts-morph").BindingElement).getDotDotDotToken() !== undefined) as import("ts-morph").BindingElement | undefined;
      if (restBinding !== undefined) {
        let unwrapped: import("ts-morph").Node = init;
        while (unwrapped.getKind() === SyntaxKind.ParenthesizedExpression) {
          unwrapped = (unwrapped as import("ts-morph").ParenthesizedExpression).getExpression();
        }
        const erasure = unwrapped.getKind() === SyntaxKind.AsExpression
          ? (unwrapped as import("ts-morph").AsExpression).getTypeNode()?.getText().trim()
          : undefined;
        if (erasure !== "any" && erasure !== "unknown") {
          throw new ConversionUnsupported(
            "object destructuring rest element",
            "the strip mirror covers the explicit dynamic erasure (as any/as unknown) over tree rows only — static operands are unmeasured territory",
          );
        }
        const lastEl = bindingElements[bindingElements.length - 1]!;
        if (lastEl !== (restBinding as unknown as import("ts-morph").Node) && bindingElements.indexOf(restBinding as never) !== bindingElements.length - 1) {
          throw new ConversionUnsupported("object destructuring rest element not in tail position", "the strip mirror covers the trailing-rest shape only");
        }
        if (restBinding.getNameNode().getKind() !== SyntaxKind.Identifier) {
          throw new ConversionUnsupported("object destructuring rest with non-identifier target", "the remainder must bind a plain name — loud, never verbatim");
        }
        const extractedKeys: string[] = [];
        for (const el of bindingElements) {
          const binding = el as import("ts-morph").BindingElement;
          if (binding.getDotDotDotToken()) continue;
          if (binding.getInitializer()) {
            throw new ConversionUnsupported("object destructuring default value", "undefined-triggered defaults are type-directed nullability machinery — loud, never verbatim");
          }
          if (binding.getNameNode().getKind() !== SyntaxKind.Identifier) {
            throw new ConversionUnsupported("nested binding pattern", "nested destructuring is composition machinery — loud, never verbatim");
          }
          const localName = binding.getName();
          const propNode = binding.getPropertyNameNode();
          const propName = propNode ? propNode.getText() : localName;
          extractedKeys.push(propName);
          const emittedName = csIdent(resolveIdent(ctx, localName));
          const getInit: CsExpr = { kind: "call", target: { kind: "member", obj: csInit, name: "GetOrNull" }, args: [{ kind: "str", value: propName } as CsExpr] };
          out.push({ kind: "decl", typeName: "var", name: emittedName, init: getInit });
          recordNumKind(ctx, emittedName, getInit);
        }
        // the remainder copy — enumerate-copy skipping the extracted keys.
        // The loop variable names synthesize through the same counter
        // machinery as destructureTmp — collision-free by construction.
        const restName = csIdent(resolveIdent(ctx, restBinding.getName()));
        const kvCount = (ctx.renameCounters.get("restStripKv") ?? 0) + 1;
        ctx.renameCounters.set("restStripKv", kvCount);
        const kvName = "restStripKv" + String(kvCount);
        out.push({ kind: "decl", typeName: "var", name: restName, init: { kind: "raw", text: "new global::PrimeBrick.Core.ExtJsonObject()" } as CsExpr });
        const kvIdent: CsExpr = { kind: "ident", name: kvName };
        const kvKey: CsExpr = { kind: "member", obj: kvIdent, name: "Key" };
        const skipCond: CsExpr = extractedKeys.length === 0
          ? { kind: "raw", text: "true" }
          : extractedKeys.length === 1
            ? { kind: "bin", op: "!=", left: kvKey, right: { kind: "str", value: extractedKeys[0]! } as CsExpr }
            : extractedKeys.slice(1).reduce<CsExpr>((acc, key) => ({ kind: "bin", op: "&&", left: acc, right: { kind: "bin", op: "!=", left: kvKey, right: { kind: "str", value: key } as CsExpr } as CsExpr }), { kind: "bin", op: "!=", left: kvKey, right: { kind: "str", value: extractedKeys[0]! } as CsExpr } as CsExpr);
        const copyAssign: CsStmt = { kind: "expr", expr: { kind: "assign", op: "=", target: { kind: "index", obj: { kind: "ident", name: restName }, index: kvKey }, value: { kind: "member", obj: kvIdent, name: "Value" } } as CsExpr };
        const copyBody: readonly CsStmt[] = extractedKeys.length === 0
          ? [copyAssign]
          : [{ kind: "if", cond: skipCond, then: [copyAssign], else: null }];
        out.push({ kind: "foreach", typeName: "var", name: kvName, iterable: csInit, body: copyBody });
        continue;
      }
      for (const el of bindingElements) {
        const binding = el as import("ts-morph").BindingElement;
        if (binding.getDotDotDotToken()) {
          throw new ConversionUnsupported(
            "object destructuring rest element",
            "the remainder-object construction is type-directed spread machinery — loud, never verbatim",
          );
        }
        if (binding.getInitializer()) {
          throw new ConversionUnsupported(
            "object destructuring default value",
            "undefined-triggered defaults are type-directed nullability machinery — loud, never verbatim",
          );
        }
        const localName = binding.getName();
        if (binding.getNameNode().getKind() !== SyntaxKind.Identifier) {
          throw new ConversionUnsupported("nested binding pattern", "nested destructuring is composition machinery — loud, never verbatim");
        }
        const propNode = binding.getPropertyNameNode();
        const propName = propNode ? propNode.getText() : localName;
        const emittedName = csIdent(resolveIdent(ctx, localName));
        const memberInit: import("./csharp-emit.js").CsExpr = { kind: "member", obj: csInit, name: propName };
        out.push({
          kind: "decl", typeName: "var", name: emittedName,
          init: memberInit,
        });
        recordNumKind(ctx, emittedName, memberInit);
        // round-11 M-D — numeric member extractions in integer-domain modules:
        // carrier fields annotated `number` mirror int by the internal type
        // table, so the destructured local IS int — the checker type is the
        // author's annotation, never a guess.
        if (ctx.numericNarrowing && binding.getType().getText() === "number") {
          ctx.scopes[ctx.scopes.length - 1]!.numKinds.set(emittedName, "int");
        }
      }
      continue;
    }
    const name = decl.getName();
    const init = decl.getInitializer();
    const typeName = declType(decl);
    if (!init) {
      if (typeName === null) throw new ConversionUnsupported(`uninitialized untyped decl '${name}'`, "cannot infer target type");
      // TS uninitialized annotated decls are the annotated type's ABSENCE
      // value immediately — `let x: T | undefined` IS undefined from the
      // declaration on. C# locals are unassigned instead (CS0165 at use):
      // the exact mirror initializes nullable declarations to null.
      const nullableInit = typeName.endsWith("?") ? ({ kind: "raw", text: "null" } as CsExpr) : null;
      out.push({ kind: "decl", typeName, name, init: nullableInit });
      continue;
    }
    // bare-lambda vars — `var f = (a, b) => …` never compiles: C# lambdas
    // have no type without a target. The checker knows the arrow type in the
    // reference; when it is concrete (never generic — those are the local-
    // function family) the Func/Action-typed decl is the exact mirror.
    // generic-arrow var-decls — `const f = <T>(…) => …`: a bare lambda can
    // never carry per-callsite generic instantiation (the typed-var family
    // below collapses T to object — a silent lie). C# local functions are
    // generic and capture exactly like the arrow — the exact mirror.
    if (init.getKind() === SyntaxKind.ArrowFunction) {
      const arrowInit = init as import("ts-morph").ArrowFunction;
      const typeParams = arrowInit.getTypeParameters();
      if (typeParams.length > 0) {
        const emittedLocal = csIdent(resolveIdent(ctx, name));
        const tpNames = typeParams.map((tp) => tp.getName());
        const lfParams: (readonly [string, string])[] = [];
        for (const pp of arrowInit.getParameters()) {
          if (pp.getNameNode().getKind() !== SyntaxKind.Identifier) {
            throw new ConversionUnsupported("destructured parameter in generic arrow", "the local-function mirror binds simple identifier parameters only");
          }
          const tn = pp.getTypeNode();
          if (!tn) {
            throw new ConversionUnsupported(`untyped parameter '${pp.getName()}' in generic arrow`, "the local-function mirror requires the explicit annotations the reference idiom carries");
          }
          lfParams.push([typeNodeToCs(tn.getText(), new Set(tpNames)), csIdent(pp.getName())] as const);
        }
        const rtn = arrowInit.getReturnTypeNode();
        if (!rtn) {
          throw new ConversionUnsupported("generic arrow without return annotation", "the local-function mirror requires the explicit annotations the reference idiom carries");
        }
        const returnType = typeNodeToCs(rtn.getText(), new Set(tpNames));
        const paramNames = arrowInit.getParameters().map((pp) => pp.getName());
        pushScope(ctx, paramNames);
        registerParamNumKinds(ctx, arrowInit.getParameters());
        // unconstrained-generic absence — `return undefined` mirrors to
        // `default` inside the local function body (CS0403: null never
        // converts to a bare type parameter). Restored on every exit path:
        // a conversion failure upstream must never leak the flag sideways.
        const prevUad = ctx.undefinedAsDefault;
        ctx.undefinedAsDefault = true;
        let lfBody: readonly CsStmt[];
        try {
          const arrowBody = arrowInit.getBody();
          if (arrowBody.getKind() === SyntaxKind.Block) {
            lfBody = convertStatements((arrowBody as import("ts-morph").Block).getStatements(), ctx);
          } else {
            lfBody = [{ kind: "return", expr: convertExpr(arrowBody as import("ts-morph").Expression, ctx) }];
          }
        } finally {
          ctx.undefinedAsDefault = prevUad;
          popScope(ctx);
        }
        out.push({ kind: "localfunc", name: emittedLocal, typeParams: tpNames, params: lfParams, returnType, body: lfBody });
        continue;
      }
    }
    const initIsLambda = init.getKind() === SyntaxKind.ArrowFunction || init.getKind() === SyntaxKind.FunctionExpression;
    let lambdaTypeOverride: string | null = null;
    if (initIsLambda && typeName === null) {
      const arrowText = decl.getType().getText();
      if (!arrowText.startsWith("<")) {
        lambdaTypeOverride = arrowTypeTextToCsDelegate(arrowText);
      }
    }
    let csInit = convertExpr(init, ctx);
    // target-typed dictionary literal — `const X: Record<string, string> =
    // { k: "v" }`: the annotation already materialized the declared type as
    // the typed-dictionary mirror, so the initializer must materialize as
    // the same type — the tree-node emission is a type lie (CS0029 measured
    // on the catalog TIME_KEYS local). Bounded strict: homogeneous string-
    // literal values, plain keys, no spread/computed — anything richer
    // stays on the general path rather than lie.
    if ((typeName === "global::System.Collections.Generic.Dictionary<string, string>"
      || typeName === "global::System.Collections.Generic.Dictionary<string, int>")
      && init.getKind() === SyntaxKind.ObjectLiteralExpression) {
      const intValued = typeName.endsWith(", int>");
      const entries: (readonly [string, CsExpr])[] = [];
      let homogeneous = true;
      for (const prop of (init as import("ts-morph").ObjectLiteralExpression).getProperties()) {
        if (prop.getKind() !== SyntaxKind.PropertyAssignment) { homogeneous = false; break; }
        const pa = prop as import("ts-morph").PropertyAssignment;
        if (pa.getNameNode().getKind() === SyntaxKind.ComputedPropertyName) { homogeneous = false; break; }
        const valNode = pa.getInitializerOrThrow();
        if (!intValued && valNode.getKind() !== SyntaxKind.StringLiteral) { homogeneous = false; break; }
        const convertedVal = convertExpr(valNode, ctx);
        // int-valued dictionaries (round-10) — the lattice decides per value:
        // integer-domain mirror kinds only (numeric int literals, int-typed
        // carrier extractions, int arithmetic). A double-domain value never
        // enters an int dictionary silently — bounded strict, never a lie.
        if (intValued) {
          const vk = mirrorNumKind(convertedVal, ctx);
          if (vk !== "int") { homogeneous = false; break; }
        }
        entries.push([pa.getName(), convertedVal] as const);
      }
      if (homogeneous) csInit = { kind: "dictinit", entries, valueType: intValued ? "int" : "string" };
    }
    // alpha-renamed when the declaration space demanded it — decl and usage
    // resolve through the same chain, so they can never diverge.
    const emittedName = csIdent(resolveIdent(ctx, name));
    // empty collection literals need the annotated target type — var + []
    // cannot infer. With annotation present the typed decl carries it.
    // Spread-only/mixed collection literals share the need: the C#12
    // collection expression is target-typed by construction and `var`
    // provides no target (CS9176 — the batch-12 census family). The checker
    // knows the array element type at the literal site; the typed decl is
    // the exact same semantics with a name the compiler can use.
    let effType = typeName ?? lambdaTypeOverride ?? "var";
    // round-15 W-F increment-15 W1 — null/undefined-initialized locals. TS
    // control-flow EVOLVES the type of `let x = null` from the later
    // assignments (the checker answers any at the declaration — measured),
    // and `const x = undefined` types bare undefined. `var x = null` is
    // illegal C# (CS0815), object? would lie about every member access,
    // and the null value is the only content the local ever carries at
    // initialization. The exact mirror of the oblivious typelessness is
    // dynamic: oblivious nullability, implicitly convertible at every use
    // position exactly like the reference's own evolving type.
    if (effType === "var") {
      const initK = init.getKind();
      // the null literal kind is NullKeyword in the compiler API (never
      // NullLiteral — measured TS2339); undefined is a plain identifier.
      const nullishInit = initK === SyntaxKind.NullKeyword
        || (initK === SyntaxKind.Identifier && init.getText() === "undefined");
      if (nullishInit) {
        const checkerT = decl.getType().getText();
        if (checkerT === "any" || checkerT === "undefined" || checkerT === "null") effType = "dynamic?";
        // dynamic? never bare dynamic: in a nullable-enabled context plain
        // dynamic is NON-nullable dynamic (measured — CS8600 at the null
        // initialization, same position as the dead CS0815), while the
        // reference value IS null at birth. The obliviousness of dynamic
        // still governs every use-site conversion exactly like before.
      }
    }
    if (typeName === null && lambdaTypeOverride === null && csInit.kind === "listinit") {
      const initTypeText = init.getType().getText();
      const arrElem = /^(?:ReadonlyArray<(.+)>|(.+)\[\])$/.exec(initTypeText);
      const elemText = arrElem ? (arrElem[1] ?? arrElem[2] ?? "").trim() : "";
      const mapped = elemText
        ? (mapType(elemText) ?? (/^[A-Z]\w*$/.test(elemText) ? elemText : null))
        : null;
      if (mapped) effType = `global::System.Collections.Generic.List<${mapped}>`;
    }
    // round-6 — record the mirror numeric kind of the initializer against the
    // emitted name: downstream boundary narrowing resolves identifier usages
    // through this chain (alpha-rename-safe by construction).
    recordNumKind(ctx, emittedName, csInit);
    // CS-W68 wave-2u correction (ledgered regression): a plain string-index
    // declaration does NOT yield a char local — the mirror's general element-
    // access conversion emits the Substring string-valued mirror (TS semantics
    // preservation), so the variable IS string in the mirror and its equality
    // against a string literal compiles verbatim. The ONLY genuinely char-
    // typed mirror local is the for-of-over-string binding (foreach over
    // string yields char by C# construction) — registered in that channel.
    // Registering here inverted the comparison (string vs char — the Sequence.cs
    // compile regression measured in the wave probe).
    // round-11 M-D — typed dictionaries carry their value kind in the lattice:
    // the declared annotation is the author's type, so extractions through
    // MapGetOrNull answer the mirror truth downstream.
    if (effType === "global::System.Collections.Generic.Dictionary<string, int>") {
      ctx.scopes[ctx.scopes.length - 1]!.dictKinds.set(emittedName, "int");
    }
    out.push({ kind: "decl", typeName: effType, name: emittedName, init: csInit });
  }
  return out;
}

/** checker arrow-type text → C# delegate type — the bare-lambda var family.
 * `(a: string, b: number) => string` → `Func<string, int, string>`; void
 * returns → Action. Params map through the one type table; anything
 * unmapped is loud-null (the caller keeps `var` — compile-gate feedback). */
export function arrowTypeTextToCsDelegate(typeText: string): string | null {
  // import-qualification strip (round-15 wave-G inc-7 checkpoint-2 — the
  // schema-snapshot local-arrow census): the checker prints cross-module
  // parameter types with resolution-mode noise — `import("/path", { with:
  // { "resolution-mode": "import" } }).SchemaIndexMeta` — whose nested
  // braces defeat the single-pass regex the return-inference channel uses.
  // Iterate to the fixpoint: each pass strips one qualification layer,
  // nested noise dissolves inside-out, exact by construction.
  let stripped = typeText;
  for (;;) {
    const next = stripped.replace(/import\("[^"]*"(?:,\s*\{(?:[^{}]|\{[^{}]*\})*\})?\)\./g, "");
    if (next === stripped) break;
    stripped = next;
  }
  const m = stripped.match(/^\((.*)\)\s*=>\s*(.+)$/);
  if (!m) return null;
  const paramsText = m[1]!.trim();
  const retText = m[2]!.trim();
  const paramTypes: string[] = [];
  if (paramsText.length > 0) {
    // depth-aware top-level comma — object-literal param types carry commas.
    let depth = 0; let start = 0; const parts: string[] = [];
    for (let i = 0; i < paramsText.length; i++) {
      const ch = paramsText[i]!;
      if (ch === "{" || ch === "<" || ch === "(") depth++;
      else if (ch === "}" || ch === ">" || ch === ")") depth--;
      else if (ch === "," && depth === 0) { parts.push(paramsText.slice(start, i)); start = i + 1; }
    }
    parts.push(paramsText.slice(start));
    for (const part of parts) {
      const pm = part.trim().match(/^\w+\??\s*:\s*(.+)$/);
      if (!pm) return null;
      let cs: string;
      try {
        cs = typeNodeToCs(pm[1]!.trim().replace(/\s*\| undefined$/, ""));
      } catch {
        return null;
      }
      if (!cs) return null;
      paramTypes.push(cs);
    }
  }
  let retCs: string;
  // round-15 W-F increment-14 C2 — the annotated undefined-union member is
  // the author's nullability declaration: stripping it for resolution never
  // drops it — it re-applies as the nullable annotation. `(…): X | undefined`
  // mirrors to Func<…, X?> exactly like the reference statics claim.
  const retHadUndefined = /\s*\| undefined$/.test(retText);
  const retClean = retText.replace(/\s*\| undefined$/, "");
  try {
    retCs = retText === "void" ? "void" : typeNodeToCs(retClean);
  } catch {
    return null;
  }
  if (retHadUndefined && !retCs.endsWith("?") && retCs !== "void") retCs = `${retCs}?`;
  if (retCs === "void") {
    return paramTypes.length === 0 ? "global::System.Action" : `global::System.Action<${paramTypes.join(", ")}>`;
  }
  const all = [...paramTypes, retCs];
  return `global::System.Func<${all.join(", ")}>`;
}

/** single-statement bodies normalize to one-element lists; blocks flatten. */
/** switch-clause terminal validation — the no-fallthrough boundedness:
 *  empty clauses fall through legally in BOTH languages; non-empty ones
 *  must end in a terminal statement. Anything else is TS fallthrough
 *  semantics — loud, never re-plumbed silently. */
function isTerminalStmt(stmt: CsStmt): boolean {
  if (stmt.kind === "return" || stmt.kind === "throw" || stmt.kind === "break" || stmt.kind === "continue") return true;
  // terminal-in-block recursion (round-10) — the reference's uniform case
  // shape is `case "x": { …; break; }`: the clause's last top-level statement
  // is the BLOCK, and the shallow check false-flagged it as fallthrough.
  // Control reaching the end of a trailing block reaches the end of the
  // clause — the recursion is semantic identity, never a relaxation: a
  // block whose own tail is not terminal still throws, and statements after
  // the block were never the last element either way.
  if (stmt.kind === "block" && stmt.body.length > 0) return isTerminalStmt(stmt.body[stmt.body.length - 1]!);
  return false;
}

function assertTerminalSwitchBody(body: readonly CsStmt[], label: string): void {
  if (body.length === 0) return; // empty clause — legal shared fallthrough
  if (isTerminalStmt(body[body.length - 1]!)) return;
  throw new ConversionUnsupported(
    `switch ${label}-clause without terminal statement`,
    "TS case fallthrough is control-flow semantics with no C# mirror — the bounded conversion covers terminal clauses only, never re-plumbed flow",
  );
}

function convertBody(node: Node, ctx: ConversionContext): readonly CsStmt[] {
  if (node.getKind() === SyntaxKind.Block) {
    return convertStatements((node as import("ts-morph").Block).getStatements(), ctx);
  }
  return convertStatements([node as Statement], ctx);
}

export function convertStatements(stmts: readonly Statement[], ctx: ConversionContext): CsStmt[] {
  // pre-scan direct declarations of this block — the TS block binding covers
  // the whole block regardless of textual position, so collisions against
  // enclosing declaration spaces are decided before converting anything.
  const declared: string[] = [];
  for (const s of stmts) {
    if (s.getKind() === SyntaxKind.VariableStatement) {
      for (const d of (s as import("ts-morph").VariableStatement).getDeclarations()) declared.push(d.getName());
    }
  }
  pushScope(ctx, declared);
  try {
    const out: CsStmt[] = [];
    for (const s of stmts) out.push(...convertStatement(s, ctx));
    return out;
  } finally {
    popScope(ctx);
  }
}

export function convertStatement(node: Statement | Node, ctx: ConversionContext): CsStmt[] {
  const kind = node.getKind();

  if (kind === SyntaxKind.VariableStatement) {
    return convertVariableStatement(node, ctx);
  }

  if (kind === SyntaxKind.ExpressionStatement) {
    const expr = (node as import("ts-morph").ExpressionStatement).getExpression();
    // CS-W66 — the yield statement inside generator bodies: `yield expr` is
    // an expression-statement wrapping the yield expression in the TS tree.
    // The exact mirror is C# `yield return` — same lazy single-value
    // production inside the iterator construct, zero invention.
    if (expr.getKind() === SyntaxKind.YieldExpression) {
      const yieldExpr = (expr as import("ts-morph").YieldExpression).getExpression();
      if (yieldExpr === undefined) throw new ConversionUnsupported("bare yield", "yield without a value is iterator-control surface, never data — a conversion decision");
      return [{ kind: "yieldreturn", expr: convertExpr(yieldExpr, ctx) }];
    }
    // round-15 wave-G inc-3 — the .catch promise family in statement position
    // (measured shapes, reference repository.ts:584/:730/:1676/:1681/:2460+).
    // The verbatim chain can never survive: Promise is lib surface and the
    // gate rejects it correctly — but the semantics are exact and small:
    //   awaited swallow `await X.catch(() => {})` — errors deliberately
    //     ignored (rollback compensation) — mirrors to try { await X; } catch { }
    //   fire-and-forget `(void) X.catch((err) => body)` — the promise floats,
    //     faults go to the handler — mirrors to a faulted-only continuation
    //     with err bound to the task exception.
    // Bounded: statement position only, single arrow handler; any other
    // position/shape falls through to the generic path and stays loud.
    {
      let catchProbe: Expression = expr;
      let awaited = false;
      if (catchProbe.getKind() === SyntaxKind.AwaitExpression) {
        catchProbe = (catchProbe as import("ts-morph").AwaitExpression).getExpression() as Expression;
        awaited = true;
      }
      if (catchProbe.getKind() === SyntaxKind.VoidExpression) {
        catchProbe = (catchProbe as import("ts-morph").VoidExpression).getExpression() as Expression;
      }
      let ccRecv: Expression | null = null;
      let ccHandler: import("ts-morph").ArrowFunction | null = null;
      if (catchProbe.getKind() === SyntaxKind.CallExpression) {
        const ce = catchProbe as import("ts-morph").CallExpression;
        const target = ce.getExpression();
        if (target.getKind() === SyntaxKind.PropertyAccessExpression) {
          const pa = target as import("ts-morph").PropertyAccessExpression;
          const cargs = ce.getArguments();
          if (pa.getName() === "catch" && cargs.length === 1 && cargs[0]!.getKind() === SyntaxKind.ArrowFunction) {
            ccRecv = pa.getExpression() as Expression;
            ccHandler = cargs[0] as import("ts-morph").ArrowFunction;
          }
        }
      }
      if (ccRecv && ccHandler) {
        const handlerBody = ccHandler.getBody();
        const emptySwallow = handlerBody.getKind() === SyntaxKind.Block
          && (handlerBody as import("ts-morph").Block).getStatements().length === 0;
        if (awaited && emptySwallow) {
          const awaitedRecv: CsExpr = { kind: "await", operand: convertExpr(ccRecv, ctx) };
          return [{ kind: "try", body: [exprStmt(awaitedRecv)], catchBody: [] }];
        }
        if (!awaited && !emptySwallow) {
          const paramName = ccHandler.getParameters()[0]?.getName() ?? "err";
          let handlerStmts: readonly CsStmt[];
          pushScope(ctx, [paramName, "t"]);
          try {
            if (handlerBody.getKind() === SyntaxKind.Block) {
              handlerStmts = convertStatements((handlerBody as import("ts-morph").Block).getStatements(), ctx);
            } else {
              handlerStmts = [exprStmt(convertExpr(handlerBody as import("ts-morph").Expression, ctx))];
            }
          } finally {
            popScope(ctx);
          }
          const errDecl: CsStmt = {
            kind: "decl", typeName: "var", name: csIdent(paramName),
            init: {
              kind: "nullforgive",
              operand: { kind: "member", obj: { kind: "ident", name: "t" }, name: "Exception" },
            },
          };
          const lambda: CsExpr = {
            kind: "lambda",
            parameters: ["t"],
            bodyStmts: [errDecl, ...handlerStmts],
          };
          // round-15 wave-G inc-7 — the CONDMEMBER receiver `x?.m(args).catch(h)`
          // (measured: repository.ts:1676, the withSeqTx event drain — the only
          // condmember form in the .catch census; the :584 sibling is null-
          // ASSERTED under guard-proof). JS short-circuits the ENTIRE chain
          // when the receiver object is absent — `.catch` never evaluates.
          // The mirror is the null-conditional chain the IR expresses natively:
          // `x?.m(args)?.ContinueWith(...)` — absent port means nothing
          // evaluates and nothing throws, exactly the reference semantics.
          // A bare direct call would NullReference exactly where the reference
          // skips silently; a nullforgive would be the same defect louder.
          let recvCs: CsExpr | null = null;
          if (ccRecv.getKind() === SyntaxKind.CallExpression) {
            const recvCe = ccRecv as import("ts-morph").CallExpression;
            const recvCallee = recvCe.getExpression();
            if (recvCallee.getKind() === SyntaxKind.PropertyAccessExpression
              && (recvCallee as import("ts-morph").PropertyAccessExpression).hasQuestionDotToken()) {
              const recvPa = recvCallee as import("ts-morph").PropertyAccessExpression;
              recvCs = {
                kind: "call",
                target: { kind: "condmember", obj: convertExpr(recvPa.getExpression() as Expression, ctx), name: recvPa.getName() },
                args: recvCe.getArguments().map((a) => convertExpr(a as Expression, ctx)),
              };
            }
          }
          const continuation: CsExpr = recvCs !== null
            ? {
              kind: "call",
              target: { kind: "condmember", obj: recvCs, name: "ContinueWith" },
              args: [
                lambda,
                { kind: "member", obj: { kind: "raw", text: "global::System.Threading.Tasks.TaskContinuationOptions" }, name: "OnlyOnFaulted" },
              ],
            }
            : {
              kind: "call",
              target: { kind: "member", obj: convertExpr(ccRecv, ctx), name: "ContinueWith" },
              args: [
                lambda,
                { kind: "member", obj: { kind: "raw", text: "global::System.Threading.Tasks.TaskContinuationOptions" }, name: "OnlyOnFaulted" },
              ],
            };
          // CS-W68 wave-2r — the continuation VALUE is itself an unobserved Task:
          // C# CS4014 flags the fire-and-forget chain even though the .catch
          // semantics (observe faults, never await) is exactly mirrored. The
          // reference DESIGN is fire-and-forget (audit writes never block the
          // write-path), so the honest mirror is the C# discard idiom:
          // `_ = x.ContinueWith(...)` — intentional non-observation declared
          // in the syntax, never a suppression.
          const discard: CsExpr = { kind: "assign", op: "=", target: { kind: "ident", name: "_" }, value: continuation };
          return [exprStmt(discard)];
        }
      }
    }
    // array pop in statement position — the Count-dance idiom; result unused.
    if (expr.getKind() === SyntaxKind.CallExpression) {
      const ce = expr as import("ts-morph").CallExpression;
      const target = ce.getExpression();
      if (target.getKind() === SyntaxKind.PropertyAccessExpression) {
        const pa = target as import("ts-morph").PropertyAccessExpression;
        // JS Date mutation setters in statement position — setUTCDate et al.
        // mutate in place in the reference; the mirror is immutable-valued,
        // so the exact conversion is reassignment through the rollover-exact
        // primitive (round-4 TIC ratified). Bounded: plain-identifier Date-
        // typed receivers — anything else stays loud, never assumed.
        if ((pa.getName() === "setUTCDate" || pa.getName() === "setUTCMonth" || pa.getName() === "setUTCFullYear")
          && pa.getExpression().getKind() === SyntaxKind.Identifier
          && pa.getExpression().getType().getText() === "Date") {
          const helper = pa.getName() === "setUTCDate" ? "WithUtcDay" : pa.getName() === "setUTCMonth" ? "WithUtcMonth" : "WithUtcYear";
          const varName = csIdent(pa.getExpression().getText());
          return [exprStmt({
            kind: "assign", op: "=",
            target: { kind: "ident", name: varName },
            value: {
              kind: "call",
              target: { kind: "member", obj: { kind: "ident", name: "global::PrimeBrick.Core.JsDate" }, name: helper },
              args: [{ kind: "ident", name: varName }, narrowIntArg(convertExpr(ce.getArguments()[0] as Expression, ctx), ctx)],
            },
          } as CsExpr)];
        }
        if (pa.getName() === "pop") {
          const recv = convertExpr(pa.getExpression(), ctx);
          return [exprStmt({
            kind: "call",
            target: { kind: "member", obj: recv, name: "RemoveAt" },
            args: [{ kind: "bin", op: "-", left: { kind: "member", obj: recv, name: "Count" }, right: { kind: "raw", text: "1" } }],
          })];
        }
        // indexed forEach in statement position — rows.forEach((rec, i) => { … })
        // (CS-W65 increment-1; the complete in-target census: repository.ts:2016,
        // :2039 nested, :3106 — all indexed, all block-bodied, all statement
        // position; the field-validation.ts sites are out of perimeter, the
        // module is not a conversion target). C# carries no forEach instance
        // method on the List-mirrored arrays; the exact mirror is the indexed
        // for-loop — same iteration order, same index semantics. The index
        // parameter is a PER-ITERATION fresh binding in the reference (an
        // arrow parameter): the mirror copies the loop variable into the
        // per-iteration local so body mutation or closure capture can never
        // couple to the iteration control — exact by construction, never
        // detection-dependent. The loop variable is machinery-named and
        // scope-declared, so a colliding body declaration renames through the
        // standard machinery. Bounded: exactly the measured shape — single
        // arrow argument, exactly two parameters, block body, sync, direct
        // call, side-effect-free receiver (identifier or pure member chain —
        // re-evaluated per iteration at the Count/index positions exactly
        // like the reference re-reads it). Anything else falls through to
        // the generic path and stays loud.
        if (pa.getName() === "forEach" && ce.getArguments().length === 1 && !ce.hasQuestionDotToken?.()) {
          const arg0 = ce.getArguments()[0];
          const recvNode = pa.getExpression();
          const sideEffectFree = (n: import("ts-morph").Node): boolean => {
            if (n.getKind() === SyntaxKind.Identifier) return true;
            if (n.getKind() === SyntaxKind.PropertyAccessExpression
              && !(n as import("ts-morph").PropertyAccessExpression).hasQuestionDotToken()) {
              return sideEffectFree((n as import("ts-morph").PropertyAccessExpression).getExpression());
            }
            // `this` receiver — the instance-member iteration shape; pure.
            if (n.getKind() === SyntaxKind.ThisKeyword) return true;
            return false;
          };
          if (arg0 !== undefined && arg0.getKind() === SyntaxKind.ArrowFunction) {
            const arrow = arg0 as import("ts-morph").ArrowFunction;
            const feParams = arrow.getParameters();
            const feBody = arrow.getBody();
            if (feParams.length === 2 && !arrow.isAsync()
              && feBody.getKind() === SyntaxKind.Block
              && sideEffectFree(recvNode)) {
              const valueParam = feParams[0]!.getName();
              const indexParam = feParams[1]!.getName();
              const loopMachinery = `${indexParam}__loop`;
              const recvCs = convertExpr(recvNode as Expression, ctx);
              pushScope(ctx, [valueParam, indexParam, loopMachinery]);
              let emittedValue = "";
              let emittedIndex = "";
              let emittedLoop = "";
              let inner: readonly CsStmt[] = [];
              try {
                emittedValue = csIdent(resolveIdent(ctx, valueParam));
                emittedIndex = csIdent(resolveIdent(ctx, indexParam));
                emittedLoop = csIdent(resolveIdent(ctx, loopMachinery));
                inner = convertStatements((feBody as import("ts-morph").Block).getStatements(), ctx);
              } finally {
                popScope(ctx);
              }
              const loopId = (): CsExpr => ({ kind: "ident", name: emittedLoop });
              const indexCopyDecl: CsStmt = {
                kind: "decl", typeName: "var", name: emittedIndex, init: loopId(),
              };
              const valueDecl: CsStmt = {
                kind: "decl", typeName: "var", name: emittedValue,
                init: { kind: "index", obj: recvCs, index: { kind: "ident", name: emittedIndex } },
              };
              return [{
                kind: "for",
                init: [{ kind: "decl", typeName: "int", name: emittedLoop, init: { kind: "raw", text: "0" } }],
                cond: { kind: "bin", op: "<", left: loopId(), right: { kind: "member", obj: recvCs, name: "Count" } },
                inc: [{ kind: "un", op: "++", operand: loopId(), postfix: true }],
                body: [indexCopyDecl, valueDecl, ...inner],
              }];
            }
          }
        }
      }
    }
    return [exprStmt(convertExpr(expr, ctx))];
  }

  if (kind === SyntaxKind.IfStatement) {
    const ifs = node as import("ts-morph").IfStatement;
    const cond = convertCondition(ifs.getExpression(), ctx);
    const then = convertBody(ifs.getThenStatement(), ctx);
    const elseStmt = ifs.getElseStatement();
    return [{ kind: "if", cond, then, else: elseStmt ? convertBody(elseStmt, ctx) : null }];
  }

  if (kind === SyntaxKind.WhileStatement) {
    const ws = node as import("ts-morph").WhileStatement;
    return [{ kind: "while", cond: convertCondition(ws.getExpression(), ctx), body: convertBody(ws.getStatement(), ctx) }];
  }

  if (kind === SyntaxKind.ForStatement) {
    const fs = node as import("ts-morph").ForStatement;
    const initNode = fs.getInitializer();
    const init: CsStmt[] = [];
    if (initNode) {
      if (initNode.getKind() === SyntaxKind.VariableDeclarationList) {
        for (const decl of (initNode as import("ts-morph").VariableDeclarationList).getDeclarations()) {
          const name = decl.getName();
          const initExpr = decl.getInitializer();
          // loop counters — the numeric-narrowing idiom: int for number-typed
          // initializers. Non-numeric loop variables (the prototype-chain
          // walk `for (let p = ctor; …)` carries System.Type) infer var —
          // never the numeric lie. Numeric LITERALS type as their literal
          // (`0`), never `number` — kind-included, never text-only.
          const isNumericInit = initExpr !== undefined && (
            initExpr.getType().getText() === "number"
            || initExpr.getKind() === SyntaxKind.NumericLiteral
            || (initExpr.getType().getFlags() & ts.TypeFlags.NumberLiteral) !== 0
          );
          init.push({
            kind: "decl", typeName: isNumericInit ? "int" : "var", name: csIdent(name),
            init: initExpr ? convertExpr(initExpr, ctx) : null,
          });
        }
      } else {
        init.push(exprStmt(convertExpr(initNode as import("ts-morph").Expression, ctx)));
      }
    }
    const condNode = fs.getCondition();
    const incs: CsExpr[] = [];
    const incNode = fs.getIncrementor();
    for (const inc of incNode ? [incNode] : []) incs.push(convertExpr(inc, ctx));
    // for(;;) — the empty-shape infinite loop converts to while(true):
    // strict isomorphism, canonical C# shape.
    if (!initNode && !condNode && incs.length === 0) {
      return [{ kind: "while", cond: { kind: "raw", text: "true" }, body: convertBody(fs.getStatement(), ctx) }];
    }
    return [{
      kind: "for", init,
      cond: condNode ? convertCondition(condNode, ctx) : null,
      inc: incs,
      body: convertBody(fs.getStatement(), ctx),
    }];
  }

  if (kind === SyntaxKind.ForInStatement) {
    const fi = node as import("ts-morph").ForInStatement;
    const initNode = fi.getInitializer();
    const name = initNode.getKind() === SyntaxKind.VariableDeclarationList
      ? (initNode as import("ts-morph").VariableDeclarationList).getDeclarations()[0]!.getName()
      : initNode.getText();
    const exprNode = fi.getExpression();
    const csExpr = convertExpr(exprNode, ctx);
    // for-in over tree objects — ordered keys; the snapshot copy in the
    // support type makes value-mutation during the walk enum-safe.
    return [{
      kind: "foreach", typeName: "string", name,
      iterable: { kind: "member", obj: csExpr, name: "Keys" },
      body: convertBody(fi.getStatement(), ctx),
    }];
  }

  // for-of — the exact mirror is foreach. Two bounded forms:
  //   for (const x of iterable)                → foreach (var x in iterable)
  //   for (const [k, v] of Object.entries(o))  → foreach (var (k, v) in o)
  // The Object.entries wrapper DROPS: C# dictionaries enumerate key-value
  // pairs directly and deconstruction is the language-native mirror. Anything
  // else (destructuring over non-entries, no declaration list) is loud.
  if (kind === SyntaxKind.ForOfStatement) {
    const fo = node as import("ts-morph").ForOfStatement;
    const initNode = fo.getInitializer();
    if (initNode.getKind() !== SyntaxKind.VariableDeclarationList) {
      throw new ConversionUnsupported("for-of without declaration list", "the idiom covers for (const x of ...) forms only");
    }
    const decl = (initNode as import("ts-morph").VariableDeclarationList).getDeclarations()[0]!;
    const exprNode = fo.getExpression();
    const nameNode = decl.getNameNode();
    if (nameNode.getKind() === SyntaxKind.ArrayBindingPattern) {
      const elements = (nameNode as import("ts-morph").ArrayBindingPattern).getElements();
      if (elements.length !== 2) throw new ConversionUnsupported("for-of destructuring arity ≠ 2", "the idiom covers the entries pair only");
      // entries unwrap: Object.entries(x) → x — pairs enumerate directly.
      const isEntriesCall = exprNode.getKind() === SyntaxKind.CallExpression
        && (exprNode as import("ts-morph").CallExpression).getExpression().getText() === "Object.entries";
      if (isEntriesCall) {
        const inner = (exprNode as import("ts-morph").CallExpression).getArguments()[0]!;
        const names = elements.map((e) => { const t = e.getText(); return t.length > 0 ? csIdent(t) : "_"; });
        return [{
          kind: "foreach", typeName: "var", name: `(${names[0]}, ${names[1]})`,
          iterable: convertExpr(inner, ctx),
          body: convertBody(fo.getStatement(), ctx),
        }];
      }
      // array.entries() — JS yields [index, element] pairs. The exact mirror
      // is the indexed loop: same order, same index semantics, no lazy
      // enumeration theater. The element binding prepends inside the body.
      const isArrayEntries = exprNode.getKind() === SyntaxKind.CallExpression
        && (exprNode as import("ts-morph").CallExpression).getExpression().getKind() === SyntaxKind.PropertyAccessExpression
        && ((exprNode as import("ts-morph").CallExpression).getExpression() as import("ts-morph").PropertyAccessExpression).getName() === "entries"
        && (((exprNode as import("ts-morph").CallExpression).getExpression() as import("ts-morph").PropertyAccessExpression).getExpression().getType().getText().endsWith("[]")
          || ((exprNode as import("ts-morph").CallExpression).getExpression() as import("ts-morph").PropertyAccessExpression).getExpression().getType().getText().startsWith("Array<")
          || ((exprNode as import("ts-morph").CallExpression).getExpression() as import("ts-morph").PropertyAccessExpression).getExpression().getType().getText().startsWith("readonly "));
      if (isArrayEntries) {
        const arrExpr = ((exprNode as import("ts-morph").CallExpression).getExpression() as import("ts-morph").PropertyAccessExpression).getExpression();
        const idxName = csIdent(elements[0]!.getText());
        const elemName = csIdent(elements[1]!.getText());
        const arrCs = convertExpr(arrExpr, ctx);
        const elemInit: import("./csharp-emit.js").CsStmt = {
          kind: "decl", typeName: "var", name: elemName,
          init: { kind: "index", obj: arrCs, index: { kind: "ident", name: idxName } },
        };
        return [{
          kind: "for",
          init: [{ kind: "decl", typeName: "var", name: idxName, init: { kind: "raw", text: "0" } }],
          cond: { kind: "bin", op: "<", left: { kind: "ident", name: idxName }, right: { kind: "member", obj: arrCs, name: "Count" } },
          inc: [{ kind: "un", op: "++", operand: { kind: "ident", name: idxName }, postfix: true }],
          body: [elemInit, ...convertBody(fo.getStatement(), ctx)],
        }];
      }
      // Map-typed iteration — TS Map iteration yields [key, value] pairs in
      // insertion order; the Dictionary mirror enumerates KeyValuePair which
      // deconstructs in the foreach head. Same shape as Object.entries.
      const iterType = exprNode.getType().getText();
      if (iterType.startsWith("Map<") || iterType.startsWith("ReadonlyMap<")) {
        const names = elements.map((e) => { const t = e.getText(); return t.length > 0 ? csIdent(t) : "_"; });
        return [{
          kind: "foreach", typeName: "var", name: `(${names[0]}, ${names[1]})`,
          iterable: convertExpr(exprNode, ctx),
          body: convertBody(fo.getStatement(), ctx),
        }];
      }
      throw new ConversionUnsupported("for-of pair destructuring outside Object.entries/Map/array.entries", `the mirror requires pair enumeration — receiver type '${iterType.slice(0, 50)}'`);
    }
    // array-literal receiver in iteration position — the bare collection
    // expression has no target type inside a foreach header (the CS9176
    // family, measured in the catalog loops): the target-explicit array
    // construction is the exact mirror. Bounded to homogeneous string
    // literals — anything else keeps the general conversion.
    let iterable: import("./csharp-emit.js").CsExpr;
    // assertion-transparent — `as const`/`as T` are compile-time assertions
    // with zero runtime effect: the array literal underneath is the value.
    let iterNode = exprNode;
    while (iterNode.getKind() === SyntaxKind.AsExpression || iterNode.getKind() === SyntaxKind.SatisfiesExpression) {
      iterNode = (iterNode as import("ts-morph").AsExpression).getExpression();
    }
    if (iterNode.getKind() === SyntaxKind.ArrayLiteralExpression) {
      const els = (iterNode as import("ts-morph").ArrayLiteralExpression).getElements();
      // round-15 W-F increment-14 C4 — the homogeneous-string-literal gate
      // generalizes to the checker-inferred element type: TS infers the
      // array type at the literal (mixed member-access/literal shapes
      // included — the pk?.sqlName census family), the mirror materializes
      // the same element type in the target-explicit array construction.
      // Resolution failure keeps the established fallbacks, never invents.
      let inferredElem: string | null = null;
      const arrTypeText = iterNode.getType().getText().replace(/^readonly /, "");
      const arrMatch = /^(?:ReadonlyArray<(.+)>|(.+)\[\])$/.exec(arrTypeText);
      let elemText = arrMatch ? (arrMatch[1] ?? arrMatch[2] ?? "").trim() : "";
      // the checker parenthesizes union elements in the array print —
      // `(string | undefined)[]`: the wrapping parens are print syntax,
      // never type structure — strip before resolution.
      while (elemText.startsWith("(") && elemText.endsWith(")")) elemText = elemText.slice(1, -1).trim();
      if (elemText.length > 0) {
        try {
          const resolved = typeNodeToCs(elemText);
          if (resolved !== null && resolved !== undefined && resolved.length > 0 && resolved !== "object?" && resolved !== "object") inferredElem = resolved;
        } catch { /* resolution failure — fallbacks below */ }
      }
      if (inferredElem !== null) {
        iterable = { kind: "newarray", elementType: inferredElem, items: els.map((e) => convertExpr(e as import("ts-morph").Expression, ctx)) };
      } else if (els.length > 0 && els.every((e) => e.getKind() === SyntaxKind.StringLiteral)) {
        iterable = { kind: "newarray", elementType: "string", items: els.map((e) => convertExpr(e as import("ts-morph").Expression, ctx)) };
      } else {
        iterable = convertExpr(exprNode, ctx);
      }
    } else {
      iterable = convertExpr(exprNode, ctx);
    }
    // CS-W68 wave-2u — string iteration yields CHAR in the mirror world:
    // `for (const c of inner)` over a string receiver types c as length-1
    // string in the reference, but C# foreach over string yields char by
    // language construction (measured schema-type-normalize.ts:137-141 — the
    // quote/paren scanner). The equality channel consumes the registration.
    const loopName = csIdent(decl.getName());
    if (isStringTyped(exprNode)) recordCharVarDirect(ctx, loopName);
    return [{
      kind: "foreach", typeName: "var", name: loopName,
      iterable,
      body: convertBody(fo.getStatement(), ctx),
      // CS-W66 — for-await carries the await modifier into the mirror:
      // `await foreach` is the exact C# mirror of the JS async iteration
      // protocol (IAsyncEnumerable consumption inside the async iterator).
      ...(fo.getAwaitKeyword() !== undefined ? { isAwait: true } : {}),
    }];
  }

  if (kind === SyntaxKind.ReturnStatement) {
    const rs = node as import("ts-morph").ReturnStatement;
    const expr = rs.getExpression();
    if (!expr) return [{ kind: "return", expr: null }];
    // CS-W66 — the async-generator IIFE return: `return (async function* ():
    // AsyncIterable<T> { … })()`. C# forbids async-iterator lambdas by
    // language design, so the exact structural mirror is the hoisted local
    // async-iterator function — same lazy pull semantics, same closure
    // capture (C# local functions capture exactly like JS closures), plus
    // the invocation at the return. One-to-many statement expansion, the
    // inc-4 precedent. Bounded exact-shape: zero-argument invocation of a
    // (possibly parenthesized) async generator function expression —
    // anything else falls to the standard conversion loud.
    if (expr.getKind() === SyntaxKind.CallExpression) {
      const iife = expr as import("ts-morph").CallExpression;
      let genNode: import("ts-morph").Node = iife.getExpression();
      if (genNode.getKind() === SyntaxKind.ParenthesizedExpression) {
        genNode = (genNode as import("ts-morph").ParenthesizedExpression).getExpression();
      }
      if ((iife.getArguments() ?? []).length === 0 && genNode.getKind() === SyntaxKind.FunctionExpression) {
        const genFn = genNode as import("ts-morph").FunctionExpression;
        if (genFn.isAsync() && genFn.getAsteriskToken() !== undefined) {
          const genBody = genFn.getBody();
          if (genBody === undefined) throw new ConversionUnsupported("bodyless generator expression", "arity violation in reference");
          const retAnn = genFn.getReturnTypeNode();
          const innerT = retAnn !== undefined && retAnn.getText().startsWith("AsyncIterable<")
            ? typeNodeToCs(retAnn.getText(), ctx.typeParamNames ?? new Set<string>())
            : "global::System.Collections.Generic.IAsyncEnumerable<object?>";
          const genName = "__streamGen";
          pushScope(ctx, []);
          let genStmts: readonly CsStmt[];
          try {
            genStmts = convertStatements((genBody as import("ts-morph").Block).getStatements(), ctx);
          } finally {
            popScope(ctx);
          }
          return [
            { kind: "localfunc", name: genName, typeParams: [], params: [], returnType: innerT, body: genStmts, isAsync: true },
            { kind: "return", expr: { kind: "call", target: { kind: "ident", name: genName }, args: [] } as CsExpr },
          ];
        }
      }
    }
    let converted = convertExpr(expr, ctx);
    // async flattening mirror — TS `return promise` inside an async function
    // flattens the promise into the async return; the C# mirror must await
    // explicitly (returning Task<T> where T is expected never compiles).
    // Detection is exact: the nearest enclosing function-like is async AND
    // the expression type is a Promise — never a guess, never double-await
    // (an awaited operand is already unwrapped by the checker).
    if (converted.kind !== "await") {
      const funcLike = rs.getFirstAncestor((a) =>
        a.getKind() === SyntaxKind.FunctionDeclaration ||
        a.getKind() === SyntaxKind.MethodDeclaration ||
        a.getKind() === SyntaxKind.ArrowFunction ||
        a.getKind() === SyntaxKind.FunctionExpression);
      const asyncEnclosing = funcLike !== undefined && "isAsync" in funcLike &&
        typeof (funcLike as { isAsync?: unknown }).isAsync === "function" &&
        (funcLike as import("ts-morph").FunctionDeclaration).isAsync();
      if (asyncEnclosing && expr.getType().getText().startsWith("Promise<")) {
        converted = { kind: "await", operand: converted };
      }
    }
    // round-15 wave-G inc-7 — the void-Task split: `return await x` where x
    // awaits to VOID is not a C# construct (CS1997 — a void value never
    // follows return, measured on the ram-index warmColumn in-flight
    // promise handoff). The exact mirror is the statement pair: await the
    // task, then bare return — the async state machine completes exactly
    // when the handed-off task completes, same flattening semantics.
    if (converted.kind === "await") {
      const retText = expr.getType().getText();
      const voidish = retText.includes("Promise<void>");
      if (voidish) {
        const funcLike2 = node.getFirstAncestor((a) =>
          a.getKind() === SyntaxKind.FunctionDeclaration ||
          a.getKind() === SyntaxKind.MethodDeclaration ||
          a.getKind() === SyntaxKind.ArrowFunction);
        const isAsync2 = funcLike2 !== undefined && "isAsync" in funcLike2 &&
          typeof (funcLike2 as { isAsync?: unknown }).isAsync === "function" &&
          (funcLike2 as import("ts-morph").FunctionDeclaration).isAsync();
        if (isAsync2) {
          return [
            { kind: "expr", expr: converted },
            { kind: "return", expr: null },
          ];
        }
      }
    }
    return [{ kind: "return", expr: converted }];
  }

  if (kind === SyntaxKind.ThrowStatement) {
    const ts2 = node as import("ts-morph").ThrowStatement;
    return [{ kind: "throw", expr: convertExpr(ts2.getExpression(), ctx) }];
  }

  if (kind === SyntaxKind.BreakStatement) return [{ kind: "break" }];
  if (kind === SyntaxKind.ContinueStatement) return [{ kind: "continue" }];

  // try/catch/finally — the structural mirror is exact: C# has the same
  // three-clause construct. A catch binding converts to Exception-typed —
  // in .NET only exceptions propagate through catch, so the binding type IS
  // the honest mirror (JS throwability of non-Error values has no .NET
  // counterpart — the reference never throws non-errors, contract errors
  // already mirror as Exceptions).
  if (kind === SyntaxKind.TryStatement) {
    const tr = node as import("ts-morph").TryStatement;
    const catchClause = tr.getCatchClause();
    const finallyBlock = tr.getFinallyBlock();
    if (!catchClause && !finallyBlock) throw new ConversionUnsupported("bare try", "try without catch/finally is not a construct");
    const binding = catchClause?.getVariableDeclaration();
    let catchVar: string | undefined;
    let catchStmts: readonly import("./csharp-emit.js").CsStmt[] | undefined;
    if (catchClause) {
      // the binding scopes over the catch block — the standard scope
      // machinery handles collisions (rename resolution is automatic).
      const names = binding ? [binding.getName()] : [];
      pushScope(ctx, names);
      // the head name is the rename resolution at push time — collisions
      // rename consistently between head and body references.
      if (binding) catchVar = csIdent(resolveIdent(ctx, binding.getName()));
      catchStmts = convertStatements(catchClause.getBlock().getStatements(), ctx);
      popScope(ctx);
    }
    return [{
      kind: "try",
      body: convertStatements(tr.getTryBlock().getStatements(), ctx),
      ...(catchStmts !== undefined ? { catchBody: catchStmts } : {}),
      ...(catchVar !== undefined ? { catchVar } : {}),
      ...(finallyBlock ? { finallyBody: convertStatements(finallyBlock.getStatements(), ctx) } : {}),
    }];
  }

  // switch — bounded to the no-fallthrough shape: every clause body must
  // end with a terminal statement (return/throw/break/continue). TS case
  // fallthrough is control-flow semantics C# forbids by construction, so a
  // fallthrough clause is loud — never silently re-plumbed. `break` inside
  // the clause is the exact same statement in both languages.
  if (kind === SyntaxKind.SwitchStatement) {
    const sw = node as import("ts-morph").SwitchStatement;
    const expr = convertExpr(sw.getExpression(), ctx);
    const cases: import("./csharp-emit.js").SwitchCase[] = [];
    for (const clause of sw.getCaseBlock().getClauses()) {
      if (clause.getKind() === SyntaxKind.CaseClause) {
        const cc = clause as import("ts-morph").CaseClause;
        const test = convertExpr(cc.getExpression(), ctx);
        const body = convertStatements(cc.getStatements(), ctx);
        assertTerminalSwitchBody(body, "case");
        cases.push({ test, body });
      } else {
        const dc = clause as import("ts-morph").DefaultClause;
        const body = convertStatements(dc.getStatements(), ctx);
        assertTerminalSwitchBody(body, "default");
        cases.push({ test: null, body });
      }
    }
    return [{ kind: "switch", expr, cases }];
  }

  if (kind === SyntaxKind.Block) {
    return [{ kind: "block", body: convertStatements((node as import("ts-morph").Block).getStatements(), ctx) }];
  }

  // CS-W66 — body-local type aliases erase wholesale: a TypeAliasDeclaration
  // is compile-time-only in every world — no runtime artifact exists to
  // mirror. Its uses sit in local bookkeeping positions (the measured
  // uniqueConflictGroups family: `{ … Col[] }[]` annotations) whose shapes
  // resolve through the frame channel or erase through the positional
  // inc-7 doctrine — the alias name inside them never needs substitution
  // because the erasure keys on the outer shape, never the inner members.
  if (kind === SyntaxKind.TypeAliasDeclaration) return [];

  throw new ConversionUnsupported(node.getKindName(), `statement kind not in the conversion table: ${node.getText().slice(0, 60)}`);
}
