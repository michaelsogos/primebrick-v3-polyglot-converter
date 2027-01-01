/**
 * transpile — the TS-module → C#-text conversion core (CS-W01).
 *
 * Architecture (ledgered decision): recursive-descent transpiler over the
 * ts-morph AST emitting the light target tree of csharp-emit, preceded by an
 * analysis pass (module shape, engine-binding detection). The plan's IR stage
 * is realized as this analysis model — no materialized IR tree: the verify
 * gate judges byte-identical output, never intermediate representations.
 *
 * Honesty contract: anything the engine cannot convert is surfaced as an
 * `unresolved` entry in the machine coverage AND emitted as a loud seam —
 * never silently dropped, never silently approximated.
 */
import type { TypeAliasDeclaration, SourceFile, FunctionDeclaration, InterfaceDeclaration, ClassDeclaration } from "ts-morph";
import { SyntaxKind, ts } from "ts-morph";
import { COLUMN_META_SHAPE } from "./megaframe-keys.js";

// ── the conversion unit model (analysis output) ─────────────────────────────

export interface ModuleAnalysis {
  readonly exportedFunctions: readonly FunctionDeclaration[];
  readonly internalFunctions: readonly FunctionDeclaration[];
  readonly interfaces: readonly InterfaceDeclaration[];
  readonly classes: readonly ClassDeclaration[];
  readonly moduleConsts: readonly ModuleConst[];
  readonly imports: readonly ImportInfo[];
  /** exported object-shaped type aliases — public carrier conversion input. */
  readonly typeAliases: readonly TypeAliasDeclaration[];
  /** non-exported object-shaped type aliases — the internal registration-model
   *  shapes (ColumnRegistration/ClassEntityMeta family). Never part of the
   *  coverage surface (zero exported presence); emitted scan-driven when
   *  converted code references them — the interface-helper idiom extended
   *  to type aliases (CS-W03 batch-12). */
  readonly internalTypeAliases: readonly TypeAliasDeclaration[];
  readonly enums: readonly import("ts-morph").EnumDeclaration[];
}

export interface ModuleConst {
  readonly name: string;
  /** full variable-statement source text — the structural-hash input of the
   *  rust fragment weave (rs-emit.ts): export-ness is semantically relevant,
   *  so the statement — never the bare declarator — is the anchored text. */
  readonly declarationText: string;
  /** source start position of the statement — the emission-order sort key. */
  readonly position: number;
  readonly typeText: string | undefined;
  readonly initializerKind: string;
  /** mutable module state (`let`) — converts to a static backing field,
   *  never a const: the module-state idiom of schema-domain et al. */
  readonly isMutable: boolean;
  /** exported consts are the module's public data surface — visibility mirrors. */
  readonly isExported: boolean;
  /** the declaration node — arrow-function const conversion needs the live
   *  node for body conversion; data-only consumers never touch it. */
  readonly declNode: import("ts-morph").VariableDeclaration;
  /** verbatim initializer text for the deterministic-data table when the
   *  shape is covered there (Set-of-literals et al.). */
  readonly initializerText?: string | undefined;
  readonly isRegex: boolean;
  readonly regexPattern?: string | undefined;
  readonly regexFlags?: string | undefined;
  readonly isExternalEngineBinding: boolean;
  /** verbatim literal text for numeric consts — deterministic data emission. */
  readonly literalText?: string | undefined;
  /** verbatim literal value for string consts — deterministic data emission. */
  readonly stringLiteralText?: string | undefined;
  /** string elements for deterministic-data array literals — extracted
   *  structurally at analysis time: homogeneous string literals only.
   *  Absent when ANY element breaks the shape — the array stays loud
   *  (LABEL_SHAPES object elements et al.), never parsed out of raw text. */
  readonly arrayLiteralStrings?: readonly string[] | undefined;
  /** lookup-table entries for deterministic-data object literals — extracted
   *  structurally at analysis time: string-literal keys, values either string
   *  literals or arrays of string literals, homogeneous per table. Absent
   *  when ANY entry breaks the shape — the table stays loud, never parsed
   *  out of raw text. */
  readonly lookupEntries?: readonly (readonly [string, string | readonly string[]])[] | undefined;
}

export interface ImportInfo {
  readonly moduleSpecifier: string;
  readonly isExternalLibrary: boolean;
  /** Named import symbols — the cross-target resolution input (§6.5). */
  readonly namedImports: readonly string[];
}

/** structural extraction of deterministic-data lookup tables — object
 *  literals whose every entry is a string-literal key with either a string
 *  literal or an array of string literals as value. Returns undefined when
 *  any entry steps outside the shape: the table never converts from raw
 *  text, and a non-table object literal stays loud exactly like before. */
function extractLookupEntries(init: import("ts-morph").Expression | undefined): readonly (readonly [string, string | readonly string[]])[] | undefined {
  if (!init || init.getKind() !== SyntaxKind.ObjectLiteralExpression) return undefined;
  const entries: (readonly [string, string | readonly string[]])[] = [];
  let homogeneous: "string" | "array" | null = null;
  for (const prop of (init as import("ts-morph").ObjectLiteralExpression).getProperties()) {
    if (prop.getKind() !== SyntaxKind.PropertyAssignment) return undefined;
    const pa = prop as import("ts-morph").PropertyAssignment;
    const nameNode = pa.getNameNode();
    let key: string;
    if (nameNode.getKind() === SyntaxKind.StringLiteral) key = (nameNode as import("ts-morph").StringLiteral).getLiteralValue();
    else if (nameNode.getKind() === SyntaxKind.Identifier) key = nameNode.getText();
    else return undefined;
    const valueNode = pa.getInitializer();
    if (!valueNode) return undefined;
    if (valueNode.getKind() === SyntaxKind.StringLiteral) {
      if (homogeneous === "array") return undefined;
      homogeneous = "string";
      entries.push([key, (valueNode as import("ts-morph").StringLiteral).getLiteralValue()] as const);
    } else if (valueNode.getKind() === SyntaxKind.ArrayLiteralExpression) {
      if (homogeneous === "string") return undefined;
      homogeneous = "array";
      const items: string[] = [];
      for (const el of (valueNode as import("ts-morph").ArrayLiteralExpression).getElements()) {
        if (el.getKind() !== SyntaxKind.StringLiteral) return undefined;
        items.push((el as import("ts-morph").StringLiteral).getLiteralValue());
      }
      entries.push([key, items] as const);
    } else return undefined;
  }
  return entries.length > 0 ? entries : undefined;
}

/** structural extraction of deterministic-data string arrays — array
 *  literals whose every element is a string literal. Returns undefined when
 *  any element steps outside the shape: non-string arrays never convert
 *  from raw text. */
function extractArrayLiteralStrings(init: import("ts-morph").Expression | undefined): readonly string[] | undefined {
  // round-15 wave-G inc-7 — the `as const` unwrap: immutability assertions
  // are compile-time-only theater over identical values (the measured
  // RENAME_MATCH_RULE_LABELS in schema-rename-heuristics — `[...] as const`).
  // The mirror world carries no const-assertion concept; the array IS the
  // same array. Bounded: exactly one AsExpression wrapper, nothing deeper.
  if (init !== undefined && init.getKind() === SyntaxKind.AsExpression) {
    init = (init as import("ts-morph").AsExpression).getExpression();
  }
  if (!init || init.getKind() !== SyntaxKind.ArrayLiteralExpression) return undefined;
  const items: string[] = [];
  for (const el of (init as import("ts-morph").ArrayLiteralExpression).getElements()) {
    if (el.getKind() !== SyntaxKind.StringLiteral) return undefined;
    items.push((el as import("ts-morph").StringLiteral).getLiteralValue());
  }
  return items.length > 0 ? items : undefined;
}

export function analyzeModule(sf: SourceFile): ModuleAnalysis {
  const exportedFunctions: FunctionDeclaration[] = [];
  const internalFunctions: FunctionDeclaration[] = [];
  const interfaces: InterfaceDeclaration[] = [];
  const classes: ClassDeclaration[] = [];
  const moduleConsts: ModuleConst[] = [];
  const imports: ImportInfo[] = [];
  const typeAliases: TypeAliasDeclaration[] = [];
  const enums: import("ts-morph").EnumDeclaration[] = [];

  for (const imp of sf.getImportDeclarations()) {
    const spec = imp.getModuleSpecifierValue();
    const named = (imp.getNamedImports() ?? []).map((n) => n.getName());
    const ns = imp.getNamespaceImport();
    if (ns) named.push(ns.getText());
    imports.push({ moduleSpecifier: spec, isExternalLibrary: !spec.startsWith("."), namedImports: named });
  }
  for (const fn of sf.getFunctions()) {
    (fn.isExported() ? exportedFunctions : internalFunctions).push(fn);
  }
  for (const iface of sf.getInterfaces()) interfaces.push(iface);
  for (const en of sf.getEnums()) { if (en.isExported()) enums.push(en); }
  const internalTypeAliases: TypeAliasDeclaration[] = [];
  for (const ta of sf.getTypeAliases()) {
    // object-shaped exported aliases convert as carriers; anything else is
    // never silently dropped — the coverage gate measures them unresolved.
    if (ta.isExported()) typeAliases.push(ta);
    else if (ta.getTypeNode()?.getKind() === SyntaxKind.TypeLiteral) internalTypeAliases.push(ta);
    // intersection aliases join the internal-carrier family (round-15 W-B —
    // the SequenceRowSpecRaw Omit-intersection): the carrier conversion owns
    // the bounded shapes (sibling-literal intersections, Omit & literal) and
    // stays loud on anything else. Brand-intersections never reach emission
    // — the erasure mirror resolves every position first, the demand gate
    // never fires on a name no emission text references.
    else if (ta.getTypeNode()?.getKind() === SyntaxKind.IntersectionType) internalTypeAliases.push(ta);
  }
  for (const cls of sf.getClasses()) classes.push(cls);
  for (const vs of sf.getVariableStatements()) {
    for (const decl of vs.getDeclarations()) {
      const init = decl.getInitializer();
      const initText = init?.getText() ?? "";
      const isRegex = init?.getKind() === SyntaxKind.RegularExpressionLiteral;
      moduleConsts.push({
        name: decl.getName(),
        declarationText: vs.getText(),
        position: vs.getStart(),
        typeText: decl.getTypeNode()?.getText(),
        initializerKind: init?.getKindName() ?? "none",
        isMutable: vs.getDeclarationKind() === "let",
        isExported: vs.isExported(),
        declNode: decl,
        initializerText: initText || undefined,
        isRegex,
        regexPattern: isRegex ? initText.replace(/^\/(.*)\/[a-z]*$/, "$1") : undefined,
        regexFlags: isRegex ? (initText.match(/^\/.*\/([a-z]*)$/)?.[1] ?? "") : undefined,
        // engine-binding scaffolding: consts whose initializer reaches the
        // host JSON engine or external serialization libraries — they belong
        // to the T3 serializer seam, never to converted logic.
        isExternalEngineBinding: initText.includes("JSON") || initText.includes("JSONBig"),
        literalText: init?.getKind() === SyntaxKind.NumericLiteral ? initText : undefined,
        stringLiteralText: init?.getKind() === SyntaxKind.StringLiteral
          ? (init as import("ts-morph").StringLiteral).getLiteralValue() : undefined,
        arrayLiteralStrings: extractArrayLiteralStrings(init),
        lookupEntries: extractLookupEntries(init),
      });
    }
  }
  return { exportedFunctions, internalFunctions, interfaces, classes, moduleConsts, imports, typeAliases, internalTypeAliases, enums };
}

// ── naming — deterministic, never improvised per call site ──────────────────

/** C# keywords needing verbatim escaping — deterministic, exhaustive. */
export const CS_KEYWORDS = new Set([
  "abstract", "as", "base", "bool", "break", "byte", "case", "catch", "char",
  "checked", "class", "const", "continue", "decimal", "default", "delegate",
  "do", "double", "else", "enum", "event", "explicit", "extern", "false",
  "finally", "fixed", "float", "for", "foreach", "goto", "if", "implicit",
  "in", "int", "interface", "internal", "is", "lock", "long", "namespace",
  "new", "null", "object", "operator", "out", "override", "params", "private",
  "protected", "public", "readonly", "ref", "return", "sbyte", "sealed",
  "short", "sizeof", "stackalloc", "static", "string", "struct", "switch",
  "this", "throw", "true", "try", "typeof", "uint", "ulong", "unchecked",
  "unsafe", "ushort", "using", "virtual", "void", "volatile", "while",
]);

/** identifier escaping — @-verbatim when the TS name collides with a keyword. */
export function csIdent(name: string): string {
  return CS_KEYWORDS.has(name) ? `@${name}` : name;
}

/** camelCase TS → PascalCase C# (deterministic first-letter upper). */
export function pascal(name: string): string {
  return name.length === 0 ? name : name[0]!.toUpperCase() + name.slice(1);
}

/** UPPER_SNAKE module const → PascalCase private const (BSLASH → Bslash). */
export function constName(name: string): string {
  if (/^[A-Z][A-Z0-9_]*$/.test(name)) {
    return name
      .split("_")
      .map((w) => w[0] + w.slice(1).toLowerCase())
      .join("");
  }
  return pascal(name);
}

// ── type mapping (§6.4) — the explicit table, never heuristics ──────────────

/**
 * Map a TS type annotation to its C# target type. null when the mapping is
 * not yet decided — the caller counts the symbol unresolved, never guesses.
 * The table grows deliberately surface-by-surface; every entry is a ratified
 * §6.4 row or a T2 idiom declared in this file.
 */
/** anonymous frames — the curated registry, single machine-readable table.
 *  Shape keys are normalized: whitespace-collapsed, `| undefined` noise
 *  stripped (megaframe keys), trailing semicolon before brace stripped.
 *  mapType consumes the exact-text lookup; the structural unification
 *  machinery (convert-expr) parses the same shapes into field lists —
 *  never a second registry. */
// CS-W68 wave-2p — measured monomorphization verdicts: type-param-valued
// records whose instantiation is UNIQUE across the closed program. The
// reference writes structural generics (`<T extends {shape}>(columns:
// Record<string, T>)`) — TypeScript checks the shape at the call site, C#
// has no structural constraints. The wave-G evaporation doctrine collapsed
// them to the tree because the instantiation was unmeasured; the wave-2p
// census measured it: exactly ONE concrete type flows through the door in
// the whole program, so the mirror specializes — semantically exact in a
// closed program, zero runtime cost, compile-enforced member accesses.
// Fail-closed by construction: a second distinct instantiation breaks the
// compile at that call site, forcing re-examination — never a silent
// approximation. Keyed on the type-param name — uniqueness of the NAME
// itself measured program-wide (TColumnMeta appears only in
// field-write-path.ts:52-53, grep census).
const MONOMORPHIZED_TYPE_PARAM_VALUES: ReadonlyMap<string, string> = new Map([
  // partitionSecuredKeys<TColumnMeta extends { sqlName: string; fieldSecured?: boolean }>
  // — 3 call sites measured (repository.ts:2223/4668/5694), ALL pass meta.columns
  // typed Record<string, {propertyKey; sqlName; isKey; isUnique; ...}> — the shape
  // the mirror materializes as EntityPersistenceColumnMeta (probe-exact frame).
  ["TColumnMeta", "EntityPersistenceColumnMeta"],
]);

/** wave-2p — the monomorphization verdict for a type-param-valued record:
 *  the concrete mirror carrier when the instantiation is measured unique,
 *  undefined otherwise (the evaporation doctrine still applies). */
export function monomorphizedRecordValue(valueText: string): string | undefined {
  return MONOMORPHIZED_TYPE_PARAM_VALUES.get(valueText);
}

export const FRAME_SHAPES: readonly (readonly [string, string])[] = [
  ["{ tableSchema?: string; tableName?: string }", "EntitySchemaMeta"],
  ["{ schema: string; tableName: string }", "EntityTableCoordsFrame"],
  ["{ entity_uuid: string; value: unknown }", "ExtScanRowFrame"],
  ["{ uuid: string; value: unknown }", "RamIndexEntryFrame"],
  ["{ entity?: string; schema?: string; allowed?: string[] }", "SchemaDomainViolationDetails"],
  ["{ ownerTable: string; parentField: string; kind: \"vocab\" | \"graph\" }", "ReasonCompanionOfFrame"],
  ["{ sqlName: string; propertyKey: string }", "SqlColumnRef"],
  // the reference interface IndexSpecColumn — shape registered so structural
  // unification can construct the carrier (`{ name: entry }` inside the
  // columns-member normalization ternary). Emission is NOT duplicated:
  // the interface-conversion path owns the class; FRAME_CARRIERS never
  // carries this name.

  ["{ name: string; sort?: \"asc\" | \"desc\"; nulls?: \"first\" | \"last\" }", "IndexSpecColumn"],
  ["{ sqlName: string; value: string | null }", "SqlLiteralPair"],
  ["{ clause: string; visibleKeys: string[]; rowKeyToSqlName: Map<string, string> }", "ReturningClauseFrame"],
  ["{ as: string; sql: string }", "AsSqlFrame"],
  ["{ castRightTo?: string; castLeftTo?: string; rightExpr?: string }", "JoinOptionsFrame"],
  ["{ castRightTo?: string; castLeftTo?: string; rightExpr?: string; alias?: string; display?: { as: string; sql: string }; projections?: { as: string; sql: string }[] }", "JoinOptionsInputFrame"],
  ["{ visibleKeys: string[]; rowKeyToSqlName: Map<string, string> }", "ReturningClauseFrame"], // CS-W68 — width-subsumption: the narrow view is statically curated, the dynamic registry never sees it; zero narrow constructions measured in the reference (only repository.ts:464 wide), the flowing objects ARE the clause frame — same doctrine as inc-2 timeout collapse
  ["{ expectedVersion: bigint; remainingPayload: Record<string, unknown> }", "VersionExtractionFrame"],
  // CS-W68 wave-2q — concrete width-subsumption: the entityUpdatedAt narrow
  // structural view (repository.ts:215) reads only auditableType/sqlName off
  // the wide persistence meta — the flowing objects ARE EntityPersistenceColumnMeta
  // (call sites pass meta.columns verbatim, measured), so the narrow shape resolves
  // to the wide carrier and never materializes — the ReturningClauseFrame doctrine.
  ["{ auditableType?: unknown; sqlName: string }", "EntityPersistenceColumnMeta"],
  ["{ dir: SequenceDirective | null; idxs: number[] }", "SeqGroupFrame"],
  ["{ partition_key: string; in_use: bigint; max_value: bigint | null }", "SeqPartitionFrame"],
  ["{ from_uuid: string; to_uuid: string; name: string }", "RevivedLinkFrame"],
  ["{ sqlName: string; literalSql: string }", "EqualityLiteralFrame"],
  ["{ sqlName: string; ref: string }", "KeyRefFrame"],
  ["{ name: string; sql: string; keyRefs: { sqlName: string; ref: string }[] }", "ConflictPredicateFrame"],
  ["{ name: string; sql: string; keys: string[] }", "BulkConflictPredicateFrame"],
  ["{ tableName?: string }", "TableNameOverrideFrame"],
  // round-16 CS-W67 inc-2 — the `{ timeoutMs?: number }` narrow view resolves
  // to the unified wide carrier, never a dedicated frame: the measured
  // perimeter is exactly ONE position (the private bulkBegin param,
  // repository.ts:633) and EVERY call site passes algebraic-family options
  // objects (the AuditableWriteOptions & … & BulkOptions intersection that
  // the wide-carrier collapse already mirrors as WriteOptions<dynamic>) —
  // homogeneous flow, zero fresh narrow literals, zero other consumers of
  // the frame (the full census is ledgered in the lane plan). Width-
  // subsumption is legal in the reference; the exact mirror of the values
  // that actually flow is the wide carrier. A future heterogeneous position
  // fails loud through the compile probe, never silently.
  ["{ timeoutMs?: number }", "WriteOptions<dynamic>"],
  ["{ page?: number; page_size?: number; search?: string }", "AuditActorPageFrame"],
  ["{ actor: string }", "ActorFrame"],
  ["{ uuid: string }", "UuidFrame"],
  ["{ sequence_uuid: string; period_key: string; partition_key: string; count: number; step: bigint; start: bigint; actor: string }", "SeqAllocateSpec"],
  ["{ seq: { uuid: string }; next: bigint; sez?: string | null; sez2?: string | null; sez3?: string | null; at?: Date; actor: string }", "SeqSetSpec"],
  ["{ seq: { uuid: string }; table?: string; column?: string; sez?: string | null; sez2?: string | null; sez3?: string | null; at?: Date }", "SeqAnalyzeSpec"],
  ["{ actor: string; now?: Date; only_uuid?: string }", "SeqReviveSpec"],
  ["{ uuid: string; version: bigint; every?: string | null; grace?: string | null; expire_at: Date | null; switch_at: Date | null; bumpVersion: boolean; actor: string }", "SeqAxesUpdateSpec"],
  ["{ restartIdentity?: boolean; cascade?: boolean }", "TruncateOptionsFrame"],
  ["{ first: bigint; last: bigint }", "SeqAllocationFrame"],
  ["{ counter_uuid: string; period_key: string; partition_key: string; counter: bigint }", "SeqCounterRowFrame"],
  ["{ revived: Array<{ from_uuid: string; to_uuid: string; name: string }>; switched: string[] }", "SeqReviveResultFrame"],
  ["{ items: { value: string; label: string; group: number }[]; total: bigint }", "AuditActorListFrame"],
  ["{ value: string; label: string; group: number }", "AuditActorItemFrame"],
  ["{ table: string; column: string; in_use: bigint; max_value: bigint | null; suggested_start: bigint; next_proposed: string | null; next_in_use: boolean; conflicts_above: bigint | null; partitions: { partition_key: string; in_use: bigint; max_value: bigint | null }[]; ambiguous: string[] }", "SeqAnalysisFrame"],
  [COLUMN_META_SHAPE, "EntityPersistenceColumnMeta"],
  // CS-W68 wave-2l — width-subsumption across the nominal boundary, same
  // doctrine as the Returning entry above: the narrow view is the acceptsDalNow
  // parameter annotation (column-pg-io.ts:142) and exists NOWHERE else in the
  // reference — zero constructions measured (grep-integral census, ledgered in
  // the lane plan): the flowing objects are always the wide column metas
  // (meta.columns[sqlName]). The reference compiles because TS structural
  // typing admits the width pass; the exact mirror of the runtime truth is
  // resolving the narrow view to the wide carrier — every read the function
  // performs (jsType type-erased comparison, pgType/inferredPgType string
  // chain) lands on members the wide carrier carries verbatim.
  ["{ jsType?: unknown; pgType?: string; inferredPgType?: string }", "EntityPersistenceColumnMeta"],
  ["{ sqlName: string; order: number; sort?: \"asc\" | \"desc\"; nulls?: \"first\" | \"last\" }", "IndexGroupColFrame"],
  ["{ cols: { sqlName: string; order: number; sort?: \"asc\" | \"desc\"; nulls?: \"first\" | \"last\" }[]; using: IndexMethod; opclass?: string; where?: string; with?: Record<string, string | number> }", "IndexGroupFrame"],
  ["{ sqlName: string; sort?: \"asc\" | \"desc\"; nulls?: \"first\" | \"last\" }", "IndexSpecColFrame"],
  ["{ ownerTable: string; parentField: string }", "ReasonVocabularyOfFrame"],
  ["{ propertyKey: string; sqlName: string; expr: string; pgType?: string; nullable?: boolean }", "CalculatedMetaFrame"],
  ["{ column: string; interval: string; keepTable: boolean; premake?: number }", "PartitionDeclFrame"],
  ["{ column: string; duration: string }", "RetentionDeclFrame"],
  ["{ parentTable: string; parentSchema: string; refColumn: string; parentRefColumn: string }", "PartitionChildOfDeclFrame"],
  ["{ name: string; columns: string[]; using: IndexMethod; opclass?: string; where?: string; sort?: (\"asc\" | \"desc\")[]; nulls?: (\"first\" | \"last\")[]; with?: Record<string, string | number>; expressions?: string[]; isUnique?: boolean }", "IndexDeclFrame"],
  ["{ column: string; refSchema: string; refTable: string; refColumn: string; onDelete: ForeignKeyAction; onUpdate: ForeignKeyAction; name: string }", "ForeignKeyDeclFrame"],
  ["{ name: string; order: number }", "UniqueMembershipFrame"],
  ["{ duration: string }", "RetentionOptsFrame"],
];
const FRAME_MAP: ReadonlyMap<string, string> = new Map(FRAME_SHAPES);

// string-literal union alias registry — the module-local knowledge of which
// uppercase-led names are string-literal union aliases. Those aliases have
// zero runtime presence even in the reference (they ARE strings): type
// positions mirror as string per the batch-6 ratified doctrine, and a
// verbatim emission of the alias NAME is a type that does not exist in the
// mirror world (the Sequence.cs compile census spoke — CS0246 x7). The
// registry is module-local structural knowledge, never a hardcoded name
// list: generate-core populates it from the target module's own analysis at
// conversion start, resetting per target — conversion is strictly
// sequential, so the registry is deterministic. Cross-module alias
// resolution arrives with the owner-mechanism round (the cross-assembly
// type resolution design); until then cross-module aliases keep the legacy
// curated list in the member mapper.
const stringUnionAliases = new Set<string>();

/** Reset and populate the registry for the target about to convert. */
export function registerStringUnionAliases(names: readonly string[]): void {
  stringUnionAliases.clear();
  for (const n of names) stringUnionAliases.add(n);
}

/** Is the exact uppercase-led type name a registered string-literal union alias? */
// the canonical type-shape normalization — ONE function, consumed by the
// type tables, the frame-carrier prescan, and the contextual-type lookup
// alike: keys and lookups converge by construction, never by parallel
// reimplementation.
export function normalizeTypeText(typeText: string): string {
  // CS-W66 — the pipe-first union formatting strip: TypeScript admits the
  // leading-pipe union style (`| A | B` — the fleDecryptPorts return
  // annotation, repository.ts:718) as pure formatting; the pipe carries
  // zero semantics and no valid type annotation begins with a semantic
  // pipe, so stripping exactly the leading occurrence is lossless. Without
  // it the normalized key never converges with the same union written
  // pipe-last — the frame lookup died on the formatting artifact.
  return typeText.replace(/\/\*\*[^]*?\*\//g, " ").replace(/\s+/g, " ").replace(/;\s*\}/g, " }").trim().replace(/^\|\s+/, "");
}

export function isStringUnionAlias(name: string): boolean {
  return stringUnionAliases.has(name);
}

// transparent type-alias mirror registry — aliases that are pure type-level
// compositions (never unions, never object-literal carriers: those families
// have their own conversion paths and EMIT types). When the alias expansion
// fully resolves through the generalized table, the alias name in type
// positions resolves to the same mirror — the alias itself emits nothing,
// exactly like the union aliases. generate-core populates per-target.
// anonymous-shape frame carrier registry — type literals in signature
// positions materialize as carriers (round-4 ratified machinery). Keyed by
// the whitespace/comment-normalized shape text exactly as the type tables
// normalize it. Registration is failure-driven BY CONSTRUCTION: shapes the
// tables already map (the hardcoded curated carriers et al.) never register,
// so already-converting modules emit zero new carriers — zero regression
// surface. Dedup is structural: the same shape in two positions (the
// parseReviveInterval/reviveAdvanceSpec shared return) materializes exactly
// one carrier — required for correctness, never just elegance: distinct
// carrier types for the same shape would fail cross-assignments inside the
// converted bodies.
export interface FrameShapeMember {
  readonly name: string;
  readonly typeText: string;
  readonly optional: boolean;
}
export interface FrameShapeEntry {
  readonly carrierName: string;
  readonly members: readonly FrameShapeMember[];
  /** CS-W68 wave-2g — cross-assembly ownership. Stamped at mint time with the
   *  targetNamespace of the module whose emission carries the frame class.
   *  Undefined for unified-alias entries (no emission — the alias's own path
   *  owns the class, unchanged legacy behavior). Consumers qualify the
   *  reference when the owner namespace differs from the converting module's:
   *  C# nominal typing makes a re-emitted same-name frame in the consumer
   *  assembly a DIFFERENT type — duplication is never the repair. */
  readonly ownerNamespace?: string;
}
const frameShapeCarriers = new Map<string, FrameShapeEntry>();
/** round-15 W-D — assembly-scoped frame ownership. The registry accumulates
 *  across every module of a conversion run (one run = one assembly): the
 *  same inline shape declared independently in two modules (the measured
 *  VectorSearchOptions.lexical / VectorHybridInput.lexical family — values
 *  flow directly between the positions, so two distinct carrier types would
 *  break the assignment) resolves to ONE carrier owned by the first module
 *  to register it. First-wins: a shape already registered keeps its first
 *  contextual name — deterministic because conversion order is deterministic.
 *  Reset happens once per run in generateAll, never per module. */
export function resetFrameShapeCarriers(): void {
  frameShapeCarriers.clear();
}
export function registerFrameShapeCarriers(entries: readonly (readonly [string, FrameShapeEntry])[]): void {
  for (const [k, v] of entries) {
    if (!frameShapeCarriers.has(k)) frameShapeCarriers.set(k, v);
  }
}
/** CS-W68 wave-2g — the namespace of the module currently converting, set
 *  once per target by generateTarget. Construction/type positions consult it
 *  to qualify carrier references whose owner lives in another assembly. */
let currentTargetNamespace: string | undefined;
export function setCurrentTargetNamespace(ns: string | undefined): void {
  currentTargetNamespace = ns;
}
/** The reference spelling for a frame carrier at a use position: bare when
 *  the owner is unknown or same-assembly, global::-qualified cross-assembly. */
export function frameCarrierReference(entry: FrameShapeEntry): string {
  if (entry.ownerNamespace !== undefined && entry.ownerNamespace !== currentTargetNamespace) {
    return `global::${entry.ownerNamespace}.${entry.carrierName}`;
  }
  return entry.carrierName;
}

/** collision oracle for carrier naming — a fresh contextual name must never
 *  shadow an already-taken one (different shape, same derived name). */
export function frameCarrierNameInUse(name: string): boolean {
  for (const entry of frameShapeCarriers.values()) {
    if (entry.carrierName === name) return true;
  }
  return false;
}
export function frameShapeCarrier(shapeText: string): FrameShapeEntry | undefined {
  const hit = frameShapeCarriers.get(shapeText);
  if (hit === undefined) return undefined;
  // round-16 CS-W67 — width-subsumption unification. TS structural typing
  // admits passing a WIDER object array where a narrower shape is declared
  // (the measured bulkJoinPredicate family: the signature views matchCols as
  // `{ sqlName: string }[]` while resolveBulkMatchColumns produces
  // `{ sqlName, propertyKey, hints }[]` — legal width-subsumption in the
  // reference, a nominal impossibility in C#). The exact mirror of the
  // runtime truth — the objects flowing ARE the wider ones — is resolving
  // the narrow view to the wider carrier: every consumer reads members the
  // superset carries verbatim, so behavior is exact by construction. Guard:
  // member types AND optionality must match exactly; ambiguity (two minimal
  // supersets) refuses the unification — the narrow carrier stands, loud
  // through the compile probe. Fresh narrow literals would surface as
  // missing-member errors at their construction site — the probe judges
  // them, none exist in the measured reference.
  let current = hit;
  for (let depth = 0; depth < 8; depth++) {
    let best: FrameShapeEntry | undefined;
    let ambiguous = false;
    for (const candidate of frameShapeCarriers.values()) {
      if (candidate === current) continue;
      if (candidate.members.length <= current.members.length) continue;
      const isSuperset = current.members.every((m) =>
        candidate.members.some((cm) => cm.name === m.name && cm.typeText === m.typeText && cm.optional === m.optional),
      );
      if (!isSuperset) continue;
      // widest-first: the production shape is the wide one — narrow views
      // exist to consume it (the measured matchCols physics). A coincidental
      // mid-width overlap (EntityUpdatedAtMetaColumnsFrame measured) is never
      // the flowing type; choosing it redistributes the errors without
      // closing any (the measured zero-delta probe). Widest-first is a
      // decision procedure, not a semantics claim — a wrong choice fails
      // loud through the compile probe, never silently.
      if (best === undefined || candidate.members.length > best.members.length) {
        best = candidate;
        ambiguous = false;
      } else if (candidate.members.length === best.members.length && candidate !== best) {
        ambiguous = true;
      }
    }
    if (best === undefined || ambiguous) return current === hit ? hit : current;
    current = best;
  }
  return current;
}
/** enumeration over the registered frame shapes — the round-6 narrowing
 *  resolves carrier-name → members through the SAME registry, never a
 *  second table. */
export function registeredFrameShapes(): readonly FrameShapeEntry[] {
  return [...frameShapeCarriers.values()];
}

/** round-15 W-F — generic-carrier string-constrained type-parameter positions.
 *  Carrier name → per-position booleans (aligned with the declaration's type
 *  parameter order): true when the constraint is string-ish (the `string`
 *  intrinsic or an intersection containing it — `K extends keyof TEntity &
 *  string`). Keys are always strings at runtime in this codebase (the
 *  ratified PropertyKey collapse), so an evaporated argument (`any`/`unknown`)
 *  in a string-constrained position fills `string` exactly — never `object?`,
 *  whose lost string-ness cascades argument-mismatch errors at every consumer.
 *  Assembly-scoped like the frame shapes: same carrier, same facts, first
 *  registration wins; reset once per run. */
const genericCarrierStringParams = new Map<string, readonly boolean[]>();
export function resetGenericCarrierStringParams(): void {
  genericCarrierStringParams.clear();
  genericCarrierNotnullParams.clear();
}

/** round-15 W-F increment-15 W2 — parallel notnull-constraint registry.
 *  `TEntity extends object` (the WriteOptions census family) mirrors as C#
 *  `where TEntity : notnull` — an any/unknown type argument erased to object?
 *  violates the constraint (CS8714) where TS admits it exactly because any is
 *  oblivious. The exact mirror of the obliviousness is dynamic: nullability-
 *  oblivious, constraint-satisfying, never a lie about the value domain. */
const genericCarrierNotnullParams = new Map<string, readonly boolean[]>();
export function registerGenericCarrierNotnullParams(entries: readonly (readonly [string, readonly boolean[]])[]): void {
  for (const [k, v] of entries) {
    if (!genericCarrierNotnullParams.has(k)) genericCarrierNotnullParams.set(k, v);
  }
}
export function genericCarrierNotnullParamPositions(name: string): readonly boolean[] | undefined {
  return genericCarrierNotnullParams.get(name);
}
export function registerGenericCarrierStringParams(entries: readonly (readonly [string, readonly boolean[]])[]): void {
  for (const [k, v] of entries) {
    if (!genericCarrierStringParams.has(k)) genericCarrierStringParams.set(k, v);
  }
}
/** the string-constraint positions of a registered generic carrier, or
 *  undefined when the carrier is not generic-registered (never a guess —
 *  absence means no fill, the conservative direction). */
export function genericCarrierStringParamPositions(name: string): readonly boolean[] | undefined {
  return genericCarrierStringParams.get(name);
}

const aliasedTypeMirrors = new Map<string, string>();

/** Reset and populate the transparent-alias mirrors for the target about to convert. */
export function registerAliasedTypeMirrors(entries: ReadonlyMap<string, string>): void {
  aliasedTypeMirrors.clear();
  for (const [k, v] of entries) aliasedTypeMirrors.set(k, v);
}

/** The registered mirror of a transparent alias name, when one exists. */
export function aliasedTypeMirror(name: string): string | undefined {
  return aliasedTypeMirrors.get(name);
}

/** member-level ` | undefined` noise strip — brace-depth aware. Checker prints
 *  of structural types annotate every optional member `name?: T | undefined`;
 *  the frame-registry keys are built noise-free (the scan pipeline strips all),
 *  so a lookup carrying the noise NEVER matches — the batch-9 mega-frame
 *  inference-position census (round-15 wave-G increment-5: the repository
 *  new-Map inferred type argument vs COLUMN_META_SHAPE, probe-exact byte
 *  equality after strip). Depth-aware, never global: a TOP-LEVEL trailing
 *  `| undefined` is nullability signal (the resolveStructuralText doctrine),
 *  only occurrences inside braces are member noise. */
function stripMemberUndefinedNoise(text: string): string {
  let out = "";
  let depth = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    if (depth > 0 && text.startsWith(" | undefined", i)) {
      i += " | undefined".length;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

export function mapType(typeText: string): string | null {
  const t = stripMemberUndefinedNoise(typeText.replace(/\/\*\*[^]*?\*\//g, " ").replace(/\s+/g, " ").replace(/;\s*\}/g, " }").trim());
  const frameHitEarly = FRAME_MAP.get(t);
  if (frameHitEarly !== undefined) return frameHitEarly;
  // anonymous-shape frame carriers — the round-4 registry. One oracle for
  // every table, the doctrine the member-access machinery already declares:
  // "never two tables" — the same hit drives signature positions, exported
  // return positions (the §6.4 path), and carrier member-access detection.
  const anonFrameHit = frameShapeCarrier(t);
  if (anonFrameHit !== undefined) return anonFrameHit.carrierName;
  // string-literal union aliases — type positions are string (batch-6
  // ratified). Must precede every uppercase-led verbatim passthrough: the
  // alias never emits a type, so verbatim is always wrong.
  if (stringUnionAliases.has(t)) return "string";
  // decimal package type-owner — `@primebrick/decimal`'s Decimal class is
  // the TS reference of the sibling-native BigDecimal (the pinned
  // ProjectReference port). One oracle entry drives signature positions,
  // instanceof constructor tests, and alias expansion — never two tables.
  if (t === "Decimal") return "global::PrimeBrick.Decimal.BigDecimal";
  switch (t) {
    case "string": return "string";
    case "boolean": return "bool";
    case "number": return "double"; // §6.4 — floating contract default; integer-semantic narrowing is a T2 refinement
    case "void": return "void";
    case "unknown": return "object?";
    case "never": return "void"; // never-returning helpers emit void — the throw is the semantics
    case "number[]": return "global::System.Collections.Generic.List<double>";
    case "string[]": return "global::System.Collections.Generic.List<string>";
    case "bigint": return "global::System.Numerics.BigInteger";
    case "Date": return "global::System.DateTimeOffset"; // the ratified instant mirror (type-mapping shell precedent — always UTC)
    case "RegExp": return "global::System.Text.RegularExpressions.Regex"; // the compiled-pattern mirror — regex literals already materialize as Regex fields (round-4 machinery)
    case "Error": return "global::System.Exception"; // the JS root error constructor — every converted error class derives from System.Exception and instanceof/is semantics match exactly (round-15 wave-G inc-6c: the flow-narrowing cast materializes the name verbatim in cast positions, the table owns the mirror)
    case "Buffer": return "byte[]";
    case "Uint8Array": return "byte[]"; // Web Crypto byte buffer — same byte[] mirror as Buffer (R.26 node-purge era)
    case "Function": return "global::System.Type"; // class constructors as values — the EntityClass mirror (System.Type design, batch-6 ledgered)
    case "EntityClass": return "global::System.Type";
    case "string | symbol": return "string"; // PropertyKey collapse — entity property keys are never symbols in practice (they would be invisible to SQL naming); compile-time-only precision loss, coverage-noted
    case "EntityWriteAction": return "string"; // string-literal union — same collapse as the sql operator family
    case "EntityEventsConfig": return "object?"; // false | frame mixed union — manifest-excluded compile-time-only type; positions collapse (batch-11)
    case "EntityEventsConfig | undefined": return "object?";
    // nullable-string unions in full spelling (round-15 wave-G inc-7:
    // normalizeDefaultExpr in schema-type-normalize). The trailing-member
    // unions never reach the switch as single cases — exact spellings here.
    case "string | null | undefined": return "string?";
    case "string | undefined | null": return "string?";
    case "string | null": return "string?";
    case "string | undefined": return "string?";

    case "Record<string, string>": return "global::System.Collections.Generic.Dictionary<string, string>";
    // round-15 W-F increment-3 — the conversion-identity unification: the
    // tree collapse wins over the naked dictionary in EVERY position,
    // signatures included. The bodies' doctrine was already ratified
    // (convert-stmt Record-fold: the indexer/GetOrNull machinery is
    // load-bearing) and insertion order is observable reference behavior —
    // it feeds the generated SQL column order, the byte-exact oracle would
    // measure any divergence. Two mappers disagreeing about what one
    // reference type IS was the CS0029 census family: a tree-typed local
    // initialized from a naked-dictionary literal, the inverted return.
    case "Record<string, unknown>": return "global::PrimeBrick.Core.ExtJsonObject";
    case "Record<string, any>": return "global::PrimeBrick.Core.ExtJsonObject";
    case "Buffer | null": return "byte[]?";
    case "Uint8Array | null": return "byte[]?";
    case "ReadonlySet<string>": case "Set<string>": return "OrderedSet<string>";
    case "Promise<void>": case "Promise<never>": return "global::System.Threading.Tasks.Task";
    case "Map<string, string>": return "global::System.Collections.Generic.Dictionary<string, string>";
    // anonymous frames — curated registry, deterministic-named carriers.
    // repository module frames — internal write-path machinery shapes
    // (curated, one carrier per shape, ledgered conversion decisions).
    default:
      // nullable-union — `X | null` over reference types: the nullable
      // reference. multi-unions stay loud, never silently lossy. Function
      // types are excluded: their trailing `| null` belongs to the RETURN
      // type, not to a union over the function itself.
      if (t.endsWith(" | null") && !t.slice(0, -7).includes(" | ") && !t.includes("=>")) {
        const inner = mapType(t.slice(0, -7).trim());
        if (inner !== null) return inner.endsWith("?") ? inner : inner + "?";
      }
      // type predicates (x is T) are type theater over the wire — the
      // runtime semantics is a plain boolean test.
      if (/\w+ is \w+/.test(t)) return "bool";
      // string-literal union aliases + string enums — type positions are
      // string; literals/const-members at use sites convert verbatim (D-W5).
      // BEFORE the uppercase-verbatim rule: these names are uppercase-led too.
      if (t === "WithDeletedRecords" || t === "OnConflictMode" || t === "VectorDistanceOp" || t === "AuditAction" || t === "SqlOperator" || t === "SqlSortDirection" || t === "SqlJoinType" || t === "SqlExpressionOperand" || t === "IndexMethod" || t === "ForeignKeyAction" || t === "ColumnDefault" || t === "PgColumnType" || t === "AuditableFieldType" || t === "DeletableFieldType" || t === "CloneFieldType" || t === "SynchronizableFieldType") return "string";
      if (t === "JsType") return "object";
      if (t === "EntityClass") return "global::System.Type"; // constructor token — the reified class mirror (decorator-metadata reflection seam)
      // key-type + collection mirrors — MUST precede the uppercase-verbatim
      // rule: PropertyKey/Map/Set are uppercase-led too and verbatim emission
      // would be a silent lie.
      if (t === "PropertyKey") return "string"; // entity keys are never symbols/numbers in practice — SQL-named collapse, coverage-noted
      if (t.startsWith("Map<") || t.startsWith("WeakMap<") || t.startsWith("ReadonlyMap<")) {
        const innerArgs = t.slice(t.indexOf("<") + 1, -1);
        let depth = 0; let commaAt = -1;
        for (let ci = 0; ci < innerArgs.length; ci++) {
          const ch = innerArgs[ci];
          if (ch === "<") depth++;
          else if (ch === ">") depth--;
          else if (ch === "," && depth === 0) { commaAt = ci; break; }
        }
        if (commaAt > 0) {
          const k = mapType(innerArgs.slice(0, commaAt).trim()) ?? "object?";
          const v = mapType(innerArgs.slice(commaAt + 1).trim()) ?? "object?";
          return `global::System.Collections.Generic.Dictionary<${k}, ${v}>`;
        }
      }
      if (t.startsWith("Set<") && t.endsWith(">")) {
        const el = mapType(t.slice(4, -1).trim()) ?? "object?";
        return `OrderedSet<${el}>`;
      }
      // transparent type-alias mirrors — module-local structural knowledge,
      // same registry doctrine as the union aliases: the alias is a pure
      // type-level composition whose expansion fully maps (Partial<Record>
      // et al.) — zero runtime presence, positions resolve to the expansion
      // mirror. MUST precede the uppercase-verbatim passthrough exactly like
      // the union check: the alias emits no type, verbatim is always a lie
      // (the SequencePartitions census family).
      if (aliasedTypeMirrors.has(t)) return aliasedTypeMirrors.get(t)!;
      // Partial<Record<K, V>> — presence-optional keys over a record. The
      // runtime semantics IS the record: key lookup may miss, and a
      // Dictionary carries exactly that — Partial is compile-time theater
      // over the keyspace, never a runtime shape. Bounded exactly to the
      // Record composition: Partial of anything else stays loud (frame
      // member optionality is semantics, never theater).
      if (t.startsWith("Partial<Record<") && t.endsWith(">>")) {
        const partialInner = mapType(t.slice("Partial<".length, -1));
        if (partialInner !== null) return partialInner;
      }
      // Partial<X-carrier> — optional-member version of a converted carrier.
      // The wire-carrier mirror ALREADY models every optional member as a
      // nullable field: a sparsely-populated carrier IS the exact runtime
      // shape of the reference partial. Bounded to uppercase-led carrier
      // names — Partial of anything else stays loud.
      if (t.startsWith("Partial<") && t.endsWith(">")) {
        const pcInner = t.slice("Partial<".length, -1).trim();
        if (/^[A-Z]\w*$/.test(pcInner) && !["Record", "Map", "Set", "Array", "Promise"].includes(pcInner)) return pcInner;
      }
      // Pick<X, keys> collapse (round-15 wave-G inc-7: comparablePgType in
      // schema-type-normalize — Pick<SchemaColumnMeta, "typname" | …>). The
      // measured domain decides honestly: every picked member is OPTIONAL in
      // the full carrier (typname/typcategory/dataType/formatType all
      // `string | null` optional in SchemaColumnMeta), so the full type
      // admits exactly the partial shapes the reference call sites construct
      // — `{ typname: base }` materializes through the target-typed literal
      // machinery, the spread sites carry full metas. X's own mirror is the
      // honest parameter type; compile-time precision loss coverage-noted.
      // Bounded to uppercase-led converted carriers — the key union is
      // compile-time-only selection, never a runtime shape.
      {
        const pickInner = t.match(/^Pick<([A-Z]\w*),\s*.+>$/s);
        if (pickInner) {
          const collapsed = mapType(pickInner[1]!);
          if (collapsed !== null) return collapsed;
        }
      }
      // Required<aliased-composition> — the utility strips member
      // optionality, pure compile-time theater over the runtime shape: a
      // fully-populated record IS the same dictionary, a fully-populated
      // carrier IS the same carrier. Bounded exactly to transparent-alias
      // inners (the Required<Partial<Record>> chain — the tokenCtx
      // partitions member); anything else stays loud.
      if (t.startsWith("Required<") && t.endsWith(">")) {
        const reqInner = t.slice("Required<".length, -1).trim();
        const reqAliased = aliasedTypeMirrors.get(reqInner);
        if (reqAliased !== undefined) return reqAliased;
      }
      // Record<K, V> recursion — the batch-12 indexed-access family
      // (EntityPersistenceMeta["columns"] → Record<string, {meta shape}>):
      // verbatim re-emission is a type that does not exist in the mirror
      // world. Depth-aware top-level comma; unknown/any values keep the
      // ExtJsonObject json-tree collapse (the indexer machinery is
      // load-bearing in the bodies).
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
          // Record keys are strings at runtime by ECMAScript construction —
          // every key type TS admits (string subtypes, union literals,
          // branded strings, numbers) coerces to the string keyspace; the
          // only exception is an exactly-symbol key (never a Record shape
          // in the measured reference). Collapsing the key mirror to string
          // is therefore EXACT, never a bet — same doctrine as the keyof
          // erasure below (the round-15 W-B SequenceSezToken census family:
          // the cross-module union alias is invisible to the importing
          // module, and verbatim passthrough emits a type that does not
          // exist in the mirror world).
          const rawKey = recArgs.slice(0, rcommaAt).trim();
          const rk = rawKey === "symbol" ? (mapType(rawKey) ?? "object?") : "string";
          const monoRv = MONOMORPHIZED_TYPE_PARAM_VALUES.get(rawVal);
          const rv = monoRv ?? mapType(rawVal) ?? "object?";
          return `global::System.Collections.Generic.Dictionary<${rk}, ${rv}>`;
        }
      }
      // converted-interface types — the public wire-shape class carries the
      // same name. TypeScript generic container heads are never
      // verbatim-convertible (the batch-12 bare-Record census leak) — they
      // fall loud so resolution paths produce the parametrized shape.
      if (/^[A-Z]\w+$/.test(t) && !["Record", "Map", "WeakMap", "ReadonlyMap", "Set", "ReadonlySet", "Array", "ReadonlyArray", "Promise"].includes(t)) return t;
      // keyof positions — a key name is a string at runtime; the constraint
      // is compile-time-only even in the reference (behaviorally lossless).
      if (/^keyof \w+ & string$/.test(t)) return "string";
      // NonNullable<X> — the utility type is pure type theater: the mirror
      // is the inner type with nullability stripped. MUST precede the
      // carrier-generic branch: NonNullable is uppercase-led too, and
      // verbatim re-emission is a type that does not exist in the mirror
      // world (the batch-12 census leak).
      if (t.startsWith("NonNullable<") && t.endsWith(">")) {
        const nnInner = mapType(t.slice("NonNullable<".length, -1).trim());
        if (nnInner !== null) return nnInner.replace(/\?$/, "");
      }
      // generic applications on converted carrier names — verbatim name,
      // arguments recursive. Bounded: single uppercase-led identifier head.
      // TypeScript UTILITY-type heads (NonNullable/Partial/Required/Pick/
      // Omit/Readonly) are EXCLUDED — they are type-level computation, never
      // runtime carriers; verbatim emission is a silent lie, the resolution
      // paths (structural print) produce the evaluated shape instead.
      const carrierGapp = t.match(/^([A-Z]\w*)<(.+)>$/);
      if (carrierGapp && !t.startsWith("Array<") && !t.startsWith("Record<") && !t.startsWith("Promise<") && !t.startsWith("ReadonlyArray<") && !t.startsWith("Map<") && !t.startsWith("Set<")
        && !["NonNullable", "Partial", "Required", "Pick", "Omit", "Readonly", "ReturnType", "Parameters", "ConstructorParameters", "InstanceType", "Awaited", "ThisType", "OmitThisParameter", "ThisParameterType", "Exclude", "Extract"].includes(carrierGapp[1]!)) {
        const head = carrierGapp[1];
        // round-15 W-F — depth-aware argument split (nested applications carry
        // commas) + string-constraint fill: an evaporated argument in a
        // string-constrained position fills string exactly (keys are always
        // strings at runtime — the ratified collapse), never object? whose
        // lost string-ness cascades argument mismatches at every consumer —
        // and whose invariance mismatch against the filled positions breaks
        // the perimeter (the QueryDsl.cs factory-signature family measured).
        const cStringParams = genericCarrierStringParamPositions(head ?? "");
        const cRawArgs = carrierGapp[2] ?? "";
        const cArgTexts: string[] = [];
        let cdepth = 0; let ccur = "";
        for (const ch of cRawArgs) {
          if (ch === "<") cdepth++;
          else if (ch === ">") cdepth--;
          if (ch === "," && cdepth === 0) { cArgTexts.push(ccur); ccur = ""; } else ccur += ch;
        }
        cArgTexts.push(ccur);
        const args = cArgTexts.map((a, ai) => {
          const inner = a.trim();
          // any/unknown in type-argument position erases to object? — the
          // uniform non-null experiment (round-15 W-B) is REVERTED: the
          // nullability annotation is compile-time-only, but Roslyn treats
          // object vs object? mismatches across positions as CS8619 errors
          // in this assembly's configuration, and a uniform object erasure
          // clashed against the object? positions the rest of the pipeline
          // produces (the QueryDsl perimeter regression measured). The
          // constraint-satisfying cases resolve through the union-collapse
          // machinery instead — the exact path, never the erasure hack.
          if (inner === "any" || inner === "unknown") {
            if (cStringParams?.[ai] === true) return "string";
            // W2 — the notnull-constrained position: object? violates the
            // constraint (CS8714 — the WriteOptions<any> census family) where
            // TS admits any exactly because it is oblivious. dynamic is the
            // obliviousness mirror — constraint-satisfying by construction.
            if (genericCarrierNotnullParamPositions(head ?? "")?.[ai] === true) return "dynamic";
            return "object?";
          }
          if (inner === "TEntity" || inner === "TResult" || /^T[A-Z]\w*$/.test(inner)) return inner;
          return mapType(inner) ?? "object?";
        });
        return `${head}<${args.join(", ")}>`;
      }
      // undefined-union — symmetric to the null-union: absence over reference
      // types is the nullable mirror. (null/undefined stay distinct in the
      // wire-semantics layer; type-space both narrow to nullable.)
      if (t.endsWith(" | undefined") && !t.slice(0, -12).includes(" | ") && !t.includes("=>")) {
        const inner = mapType(t.slice(0, -12).trim());
        if (inner !== null) return inner.endsWith("?") ? inner : inner + "?";
      }
      // arrays — the collection mirror is recursive over ANY convertible
      // element type, never a per-element-type table row. Element types that
      // don't map keep the whole array loud.
      if (t.endsWith("[]") && (!t.includes(" ") || (t.startsWith("{") && t.slice(0, -2).trimEnd().endsWith("}")))) {
        const inner = mapType(t.slice(0, -2));
        if (inner !== null) return `global::System.Collections.Generic.List<${inner}>`;
      }
      // union-element arrays — `(string | IndexSpecColumn)[]`: C# has no union
      // types, the element collapses to object? exactly like every union
      // position does (the ratified collapse doctrine) — but the COLLECTION
      // shape is never part of the collapse: iteration, .map and .length are
      // the reference semantics the bodies use, a bare object? would lie
      // about all three. Parenthesized unions only — bare multi-unions stay
      // loud exactly like before.
      if (t.endsWith("[]")) {
        const elem = t.slice(0, -2).trim();
        if (elem.startsWith("(") && elem.endsWith(")") && elem.includes(" | ")) {
          // CS-W68 wave-2w — the array-element nullability coherence: elements
          // mirror object non-nullable (the any compile-truth doctrine) unless
          // the union carries null/undefined genuinely (the wave-2v receipt).
          return /null|undefined/.test(elem)
            ? "global::System.Collections.Generic.List<object?>"
            : "global::System.Collections.Generic.List<object>";
        }
        // round-15 W-F increment-5 — the bare array form composes the ratified
        // mappings: the element mirror is the element's own mapping, any/unknown
        // elements follow the unknown doctrine (object?). Array.isArray narrowing
        // answers `any[]` at the checker — unmapped here, the narrowing cast
        // mirror had no target (ColumnPgIo Select(value, ...) measured hole).
        const elemMirror = mapType(elem) ?? (elem === "any" || elem === "unknown" ? "object" : null);
        if (elemMirror !== null) return `global::System.Collections.Generic.List<${elemMirror}>`;
      }
      if (t.startsWith("Array<") && t.endsWith(">")) {
        const inner = mapType(t.slice(6, -1).trim());
        if (inner !== null) return `global::System.Collections.Generic.List<${inner}>`;
      }
      // Promise<T> — the async mirror: Task of the recursively mapped inner.
      if (t.startsWith("Promise<") && t.endsWith(">")) {
        const inner = mapType(t.slice(8, -1).trim());
        if (inner !== null) return `global::System.Threading.Tasks.Task<${inner}>`;
      }
      // the node-pg result shape — the driver-boundary contract as the
      // converted code consumes it. The QueryResult carrier is the
      // hand-written class-B shell seam (Connection/Queryable.cs ratified
      // MG2): rows always present, elements the ext-json object tree.
      // round-15 wave-G inc-6c — the execute-port family surfaced it in
      // member positions (custody/write/read-path input frames).
      if (t === "{ rows: unknown[] }") return "global::PrimeBrick.Dal.Pg.QueryResult";
      // function types — the resolver/injection port shape. round-15 wave-G
      // inc-6c: multi-parameter depth-aware — the execute port `(sql: string,
      // params: unknown[]) => Promise<{ rows: unknown[] }>` carries commas
      // inside the parameter list and array-shaped parameter types; the
      // single-param regex never saw it. Bounded: simple `name: type` pairs,
      // anything else falls loud to null exactly like before.
      {
        const fnGen = t.match(/^\((.*)\) => (.+)$/);
        if (fnGen) {
          const argsRaw = fnGen[1] ?? "";
          const retRaw = (fnGen[2] ?? "").trim();
          const rt = mapType(retRaw);
          if (rt !== null) {
            const parts: string[] = [];
            let depth = 0; let cur = "";
            for (const ch of argsRaw) {
              if (ch === "<" || ch === "(" || ch === "[") depth++;
              else if (ch === ">" || ch === ")" || ch === "]") depth--;
              if (ch === "," && depth === 0) { parts.push(cur); cur = ""; } else cur += ch;
            }
            if (cur.trim().length > 0) parts.push(cur);
            const mappedParams: string[] = [];
            let paramsOk = true;
            for (const part of parts) {
              const pm = part.trim().match(/^(\w+)\??\s*:\s*(.+)$/);
              if (!pm) { paramsOk = false; break; }
              const inner = mapType(pm[2]!.trim());
              if (inner === null) {
                // array-of-unknown erasure — the port params carry unknown[]
                // where the generalized table stays loud; the member-position
                // doctrine (mapDalMemberType twin) mirrors it as the object
                // list. object? is the exact erasure of unknown.
                if (pm[2]!.trim() === "unknown[]") mappedParams.push("global::System.Collections.Generic.List<object?>");
                else if (pm[2]!.trim() === "unknown") mappedParams.push("object?");
                else { paramsOk = false; break; }
              } else mappedParams.push(inner);
            }
            if (paramsOk && mappedParams.length > 0) {
              return `global::System.Func<${[...mappedParams, rt].join(", ")}>`;
            }
          }
        }
      }
      return null;
  }
}

/**
 * Resolve a type annotation through the compiler when the text tables fail.
 * Bounded scope: type-operator expressions (`ReturnType<typeof X>` et al.)
 * whose text is not a type but a TYPE COMPUTATION — the checker evaluates it
 * (compiler semantics, never a guess) and the resolved symbol name is the
 * annotation. Returns null when the resolution is anonymous or absent —
 * loudness preserved, never approximation.
 */
/**
 * Structural checker-print resolution — type-computation nodes the static
 * table cannot map textually (indexed access `X["member"]`, nested indexed
 * chains) are evaluated BY THE COMPILER (never a guess — the evaluation is
 * the compiler's own semantics) and printed structurally. The printed text
 * re-enters the ordinary mapping pipeline: normalization strips the
 * checker-print `| undefined` noise optional members carry (the `?` already
 * encodes it), so the frame registry keys serve source-text and printed-text
 * shapes identically.
 */
export function resolveStructuralText(typeNode: import("ts-morph").TypeNode): string | null {
  try {
    const t = typeNode.getType();
    const printed = t.getText(undefined, ts.TypeFormatFlags.NoTruncation);
    if (!printed || printed === "unknown" || printed === "any") return null;
    // top-level nullability is SIGNAL, never noise: `X | undefined` as the
    // OUTERMOST union (the trailing token — inside-brace undefined belongs
    // to optional members and stays stripped) is the absence contract of the
    // declaration — dropping it non-nullifies the mirror type and unassigned
    // locals lose their exact `= null` initialization (the batch-12 CS0165
    // census family). Detected before normalization, re-appended after.
    const topLevelUndefined = /(?:\}|\]|\w) \| undefined$/.test(printed.trimEnd());
    // checker-print normalization — ` | undefined` noise on optional members,
    // whitespace collapse, trailing-semicolon-before-brace strip. Mirrors the
    // mapType normalization exactly so registry keys match either origin.
    const norm = printed
      .replace(/ \| undefined/g, "")
      .replace(/\/\*\*[^]*?\*\//g, " ")
      .replace(/\s+/g, " ")
      .replace(/;\s*\}/g, " }")
      .trim();
    if (norm.length === 0) return null;
    return topLevelUndefined ? `${norm} | undefined` : norm;
  } catch {
    return null;
  }
}

export function resolveTypeViaChecker(typeNode: import("ts-morph").TypeNode): string | null {
  try {
    const t = typeNode.getType();
    // `__type` is the checker's name for anonymous shapes — the genuine name
    // of an alias-to-anonymous (ReturnType<typeof X> resolving to an object
    // alias) lives in the ALIAS symbol. Prefer the real symbol, fall to the
    // alias when the shape itself is anonymous.
    const symName = t.getSymbol()?.getName();
    const aliasName = t.getAliasSymbol()?.getName();
    const name = (symName && symName !== "__type") ? symName : aliasName;
    if (!name || name === "__type" || name === "Promise" || name === "Array") return null;
    return name;
  } catch {
    return null;
  }
}
