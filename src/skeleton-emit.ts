/**
 * skeleton-emit — the deterministic skeleton emitter (§6.3 SKELETON stage).
 * Emits the C# file structure for one conversion target: header with source
 * fingerprint, namespace, class shell, converted module constants, method
 * signatures. Bodies are NOT this layer's concern: the caller provides them
 * pre-emitted (or an unresolved seam), so skeleton emission and body
 * conversion can never accuse each other of the other's failures.
 */
import { createHash } from "node:crypto";
import type { ModuleAnalysis } from "./transpile.js";
import { SyntaxKind } from "ts-morph";
import { constName, csIdent, mapType, pascal } from "./transpile.js";
import { emitStatements, type CsStmt } from "./csharp-emit.js";
import { typeNodeToCs } from "./convert-stmt.js";
import { portMethodSignature } from "./support-emit.js";

/** CS-W68 wave-2n M2 — the behavioral object-literal const detection, ONE
 *  predicate shared verbatim between the emission branch (below) and the
 *  coverage verdict (generate-core): a module const annotated with an
 *  interface type, initialized by an object literal whose members are ALL
 *  empty-bodied method shorthands, over an interface whose members are ALL
 *  void-returning method signatures. The measured family is the noop-port
 *  idiom (noopLogger census); non-empty bodies and Task returns are
 *  unmeasured territory — the predicate rejects them and coverage stays
 *  honestly loud, never an approximated conversion. */
export function analyzeBehavioralConst(c: { readonly name: string; readonly initializerKind?: string; readonly declNode?: import("ts-morph").VariableDeclaration }): { readonly interfaceName: string; readonly methods: readonly import("ts-morph").MethodSignature[] } | null {
  if (c.initializerKind !== "ObjectLiteralExpression") return null;
  const decl = c.declNode;
  if (decl === undefined) return null;
  const typeNode = decl.getTypeNode();
  if (typeNode === undefined) return null;
  const ifaceType = typeNode.getType();
  const ifaceSym = ifaceType.getSymbol() ?? ifaceType.getAliasSymbol();
  const ifaceDecl = (ifaceSym?.getDeclarations() ?? []).find((d) => d.getKind() === SyntaxKind.InterfaceDeclaration) as import("ts-morph").InterfaceDeclaration | undefined;
  if (ifaceDecl === undefined) return null;
  const members = ifaceDecl.getMembers();
  if (members.length === 0 || !members.every((m) => m.getKind() === SyntaxKind.MethodSignature)) return null;
  const methods = members.map((m) => m as import("ts-morph").MethodSignature);
  // void-only bounded shape — a Task-returning noop would need CompletedTask
  // plumbing nobody measured; loud rejection, never approximation.
  if (!methods.every((m) => (m.getReturnTypeNode()?.getText() ?? "void") === "void")) return null;
  const init = decl.getInitializer();
  if (init === undefined || init.getKind() !== SyntaxKind.ObjectLiteralExpression) return null;
  const props = (init as import("ts-morph").ObjectLiteralExpression).getProperties();
  if (props.length === 0) return null;
  const shorthandNames = new Set<string>();
  for (const prop of props) {
    if (prop.getKind() !== SyntaxKind.MethodDeclaration) return null;
    const md = prop as import("ts-morph").MethodDeclaration;
    const body = md.getBody();
    if (body === undefined || (body as import("ts-morph").Block).getStatements().length > 0) return null;
    shorthandNames.add(md.getName());
  }
  // exact coverage — every interface member noop-implemented in the literal,
  // nothing missing (the reference compile proves no extras exist).
  if (!methods.every((m) => shorthandNames.has(m.getName()))) return null;
  return { interfaceName: ifaceDecl.getName(), methods };
}


/**
 * round-15 W-F increment-4 — the WeakMap registration-store initializer
 * parse, SHARED between the emission gate (here) and the coverage gate
 * (generate-core): one table, never two. The exact bounded shape is
 * `new WeakMap<KEY, VALUE>()` with ARBITRARY nesting inside the type
 * arguments — the value `Map<string, string>` carries its own angle
 * brackets, which the former flat regex `[^>]+` could never match: the
 * emission silently skipped while the coverage declared "converted"
 * (the two-tables lie, measured as the ColumnPgIo CS0103 census).
 * Angle-bracket depth scanning is mechanical exactness — no regex can
 * parse nesting, a depth counter can.
 *
 * Returns the key/value type texts verbatim, or null outside the shape.
 */
export function parseWeakMapInitializer(text: string): { keyTs: string; valTs: string } | null {
  return parseEmptyGenericInit(text, "new WeakMap<");
}

/**
 * round-15 wave-G increment-6b — the plain-Map registration-store initializer
 * parse, same doctrine as the WeakMap one: the exact bounded shape is
 * `new Map<KEY, VALUE>()` with arbitrary nesting inside the type arguments
 * and an EMPTY constructor argument list (a entries-seeded Map is outside —
 * the seeded-literal shape never existed in the conversion surface and stays
 * loud). Shared with the coverage gate in generate-core — one table, never
 * two. ENTITY_SERVICES is the primed specimen: module-level mutable storage
 * mutated through registerEntityService, exact behavioral mirror of the
 * static readonly Dictionary backing field.
 */
export function parseMapInitializer(text: string): { keyTs: string; valTs: string } | null {
  return parseEmptyGenericInit(text, "new Map<");
}

/** the shared depth-scanning core — no regex can parse nesting, a depth
 *  counter can. Returns the key/value type texts verbatim, or null outside
 *  the empty-args shape. */
function parseEmptyGenericInit(text: string, prefix: string): { keyTs: string; valTs: string } | null {
  if (!text.startsWith(prefix)) return null;
  // scan from the opening angle: depth 1 at start; the matching close is
  // where depth returns to 0.
  let depth = 1;
  let i = prefix.length;
  let commaAt = -1;
  for (; i < text.length; i++) {
    const ch = text[i];
    if (ch === "<") depth++;
    else if (ch === ">") {
      depth--;
      if (depth === 0) break;
    } else if (ch === "," && depth === 1 && commaAt === -1) {
      commaAt = i;
    }
  }
  if (depth !== 0 || commaAt === -1) return null;
  // after the closing angle exactly `()` terminates the shape.
  if (text.slice(i + 1) !== "()") return null;
  const keyTs = text.slice(prefix.length, commaAt).trim();
  const valTs = text.slice(commaAt + 1, i).trim();
  if (keyTs.length === 0 || valTs.length === 0) return null;
  return { keyTs, valTs };
}

export interface MemberEmission {
  /** The C# member placement dotted name, e.g. "ExtJson.Parse". */
  readonly placement: string;
  readonly parameters: readonly { readonly name: string; readonly csType: string; readonly optional: boolean; readonly defaultValue?: string | undefined; readonly prologue?: string | undefined }[];
  readonly returnType: string;
  /** Pre-emitted body statements — or null for the unresolved seam. */
  readonly body: readonly CsStmt[] | null;
  /** T3 woven fragment — verbatim body text, mutually exclusive with body. */
  readonly rawBody?: string | undefined;
  readonly unresolvedReason?: string;
  /** TSDoc description carried into the XML doc — docs are the contract. */
  readonly docLines: readonly string[];
  /** async member — the exact mirror of the reference async function:
   *  the return type is already Task-shaped via the Promise mapping. */
  readonly isAsync?: boolean | undefined;
}

export interface SkeletonInput {
  readonly targetNamespace: string;
  readonly sourceFingerprint: string;
  readonly pipelineVersion: string;
  readonly analysis: ModuleAnalysis;
  readonly members: readonly MemberEmission[];
  /** Internal helper types (converted interfaces) emitted inside the class. */
  readonly helperTypes: readonly string[];
  /** Public support types (value model) emitted before the class — verbatim. */
  readonly supportTypes?: readonly string[] | undefined;
  /** Engine materialization helpers emitted inside the class — verbatim block. */
  readonly engineHelpers?: string | undefined;
  /** Manifest exclusion keys — excluded module consts never emit their backing fields. */
  readonly exclusions?: ReadonlySet<string> | undefined;
  /** Private static internal method emissions — verbatim text. */
  readonly internalMethods?: readonly string[] | undefined;
  /** Nested private state/helper classes — verbatim text. */
  readonly auxTypes?: readonly string[] | undefined;
  /** Public namespace-level types (wire-shape carriers, contract errors) — verbatim. */
  readonly publicTypes?: readonly string[] | undefined;
}

function unresolvedBody(symbol: string, reason: string): readonly CsStmt[] {
  return [{
    kind: "throw",
    expr: {
      kind: "new",
      typeName: "global::System.NotImplementedException",
      args: [{ kind: "str", value: `unresolved conversion: ${symbol} — ${reason}` }],
    },
  }];
}

/**
 * parseDataMembers — the deterministic data-object boundedness gate (round-9):
 * bigint/numeric/string literals and nested uniform-string objects parse to
 * their exact mirror members; anything outside returns null and the shape
 * stays loud. Module-level since round-15 W-E: the namespace-level emission
 * pre-pass, the in-class emission, and the coverage census in generate-core
 * consume the SAME parser — never two tables.
 */
export function parseDataMembers(objNode: import("ts-morph").Node | undefined): { name: string; csType: string; init: string }[] | null {
  if (objNode === undefined || objNode.getKind() !== SyntaxKind.ObjectLiteralExpression) return null;
  const members: { name: string; csType: string; init: string }[] = [];
  for (const prop of (objNode as import("ts-morph").ObjectLiteralExpression).getProperties()) {
    if (prop.getKind() !== SyntaxKind.PropertyAssignment) return null;
    const pa = prop as import("ts-morph").PropertyAssignment;
    const v = pa.getInitializerOrThrow();
    const vk = v.getKind();
    if (vk === SyntaxKind.BigIntLiteral) {
      const digits = v.getText().replace(/n$/, "");
      members.push({ name: pa.getName(), csType: "global::System.Numerics.BigInteger", init: `new global::System.Numerics.BigInteger(${digits})` });
    } else if (vk === SyntaxKind.NumericLiteral) {
      const t = v.getText();
      members.push(/^-?\d+$/.test(t)
        ? { name: pa.getName(), csType: "int", init: t }
        : { name: pa.getName(), csType: "double", init: t });
    } else if (vk === SyntaxKind.StringLiteral) {
      const sv = (v as import("ts-morph").StringLiteral).getLiteralValue().replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      members.push({ name: pa.getName(), csType: "string", init: `"${sv}"` });
    } else if (vk === SyntaxKind.ObjectLiteralExpression) {
      // nested uniform-string object — the exact consumption shape of
      // the partitions records (Required<SequencePartitions> materializes
      // Dictionary<string,string> everywhere — measured TokenCtxFrame).
      const nested: [string, string][] = [];
      let nestedOk = true;
      for (const np of (v as import("ts-morph").ObjectLiteralExpression).getProperties()) {
        if (np.getKind() !== SyntaxKind.PropertyAssignment) { nestedOk = false; break; }
        const npa = np as import("ts-morph").PropertyAssignment;
        const nv = npa.getInitializerOrThrow();
        if (nv.getKind() !== SyntaxKind.StringLiteral) { nestedOk = false; break; }
        nested.push([npa.getName(), (nv as import("ts-morph").StringLiteral).getLiteralValue()]);
      }
      if (!nestedOk) return null;
      const entries = nested.map(([k2, v2]) => `["${k2.replace(/"/g, '\\"')}"] = "${v2.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(", ");
      members.push({ name: pa.getName(), csType: "global::System.Collections.Generic.Dictionary<string, string>", init: `new global::System.Collections.Generic.Dictionary<string, string> { ${entries} }` });
    } else {
      return null;
    }
  }
  return members.length > 0 ? members : null;
}

/** unwrapAs — the `as const` assertion is compile-time-only; the object literal inside is the data. */
export function unwrapAs(node: import("ts-morph").Node | undefined): import("ts-morph").Node | undefined {
  return node !== undefined && node.getKind() === SyntaxKind.AsExpression
    ? (node as import("ts-morph").AsExpression).getExpression()
    : node;
}

export function emitSkeleton(input: SkeletonInput): string {
  const out: string[] = [];
  out.push("// <auto-generated> by primebrick-v3-polyglot-converter — never hand-edit\n");
  out.push(`// pipeline-version: ${input.pipelineVersion}\n`);
  out.push(`// source-sha256: ${input.sourceFingerprint}\n`);
  out.push("// regeneration contract: byte-identical verify gate (plan §6.7) — a diff means the source changed, the pipeline changed, or a hand-edit happened. There is no fourth case.\n");
  out.push("\n");
  // auto-generated files do NOT inherit the project nullable context — the
  // compiler requires the explicit directive in source (verified CS8669).
  out.push("#nullable enable\n\n");
  out.push(`namespace ${input.targetNamespace};\n\n`);

  // public support types — the value model, verbatim pipeline-owned blocks.
  for (const st of input.supportTypes ?? []) out.push(`${st}\n`);

  // public namespace-level types — wire-shape carriers and contract errors.
  for (const pt of input.publicTypes ?? []) out.push(`${pt}\n`);

  // round-15 W-E — exported deterministic data-object consts emit at
  // namespace level, never nested inside the module static class. The
  // nesting was the double defect measured in the probe census: invisible
  // to cross-module consumers (the DalErrorCodes family — DalErrors.cs
  // references `DalErrorCodes.ERR02` bare, same namespace) and dropped
  // ENTIRELY in function-less modules (no classes map entry → the class
  // loop never runs → zero emission while coverage counted converted).
  // Exported data is the module's public surface exactly like the frame
  // carriers and the error classes — same doctrine, same channel.
  // Internal (non-exported) data objects keep the nested emission below —
  // implementation details never escape the module class.
  const namespaceDataConsts = new Set<string>();
  for (const c of input.analysis.moduleConsts) {
    if (!c.isExported || c.isExternalEngineBinding) continue;
    if (input.exclusions?.has(c.name)) continue;
    if (c.initializerKind !== "AsExpression") continue;
    const dmembers = parseDataMembers(unwrapAs(c.declNode?.getInitializer()));
    if (dmembers === null) continue;
    namespaceDataConsts.add(c.name);
    const cn = constName(c.name);
    const dlines: string[] = [];
    dlines.push(`/// <summary>Deterministic data object converted from the reference exported const ${c.name} — public data surface, values verbatim.</summary>`);
    dlines.push(`public static class ${cn}\n{\n`);
    for (const mem of dmembers) {
      dlines.push(`    /// <summary>Data member ${mem.name} — deterministic reference value.</summary>`);
      dlines.push(`    public static readonly ${mem.csType} ${mem.name} = ${mem.init};\n`);
    }
    dlines.push(`}\n`);
    out.push(`${dlines.join("\n")}\n`);
  }

  // group members by class placement — v1: single class per file, the first
  // dotted segment shared by every member placement.
  const classes = new Map<string, MemberEmission[]>();
  for (const m of input.members) {
    const cls = m.placement.split(".")[0] ?? m.placement;
    if (!classes.has(cls)) classes.set(cls, []);
    classes.get(cls)!.push(m);
  }

  for (const [className, members] of classes) {
    out.push(`/// <summary>Generated conversion of the reference TypeScript module — see source fingerprint in the file header.</summary>\n`);
    // partial — converted module classes stay extensible by hand-written shell
    // siblings without ever touching Generated/ (DR-9): the batch-12 attribute
    // loader registration seam lives in such a partial extension.
    out.push(`public static partial class ${className}\n{\n`);

    // module constants — converted deterministic data, never engine bindings.
    let anyConst = false;
    // visibility mirrors the reference export-ness exactly: an exported
    // const is the module's public data surface (SEQUENCE_REVIVE_UNITS et
    // al.), an internal one stays private.
    const vis = (c: (typeof input.analysis.moduleConsts)[number]) => c.isExported ? "public" : "internal";
    // round-15 W-F increment-4 completion — module-level visibility mirror:
    // TS module scope reaches EVERY class the converter splits the module
    // into; C# `private` is class-scoped and walls the siblings out (the
    // CS0122 census — qualification exposed what CS0103 hid). internal is
    // the narrowest visibility covering exactly that unit — the RepoInternal
    // precedent generalized to every module-level symbol.
    // publicly visible members carry XML doc or the consumer assemblies
    // reject them (CS1591-as-error measured in sdk-cs — the batch-12 oracle
    // regression of the const-table round): the reference consts are the
    // module's documented public data surface.
    const constDoc = (c: (typeof input.analysis.moduleConsts)[number]) => c.isExported
      ? `    /// <summary>Public deterministic-data constant converted from the reference module — see source fingerprint in the file header.</summary>
`
      : "";
    for (const c of input.analysis.moduleConsts) {
      if (c.isExternalEngineBinding) continue; // T3 serializer seam — excluded here, counted in coverage
      if (input.exclusions?.has(c.name)) continue; // manifest exclusion — the deferral covers the backing field exactly like the functions
      if (c.isRegex) {
        // T2 regex idiom: JS \d is ASCII-only; .NET \d is unicode-aware —
        // the conversion rewrites \d → [0-9] so semantics cannot drift.
        const pattern = (c.regexPattern ?? "").replace(/\\d/g, "[0-9]");
        out.push(`    private static readonly global::System.Text.RegularExpressions.Regex ${constName(c.name)} = new(@"${pattern.replace(/"/g, '""')}", global::System.Text.RegularExpressions.RegexOptions.Compiled);\n`);
        anyConst = true;
      } else if (c.initializerKind === "NumericLiteral") {
        // numeric module consts — internal machinery narrows to int.
        const value = (c as { readonly literalText?: string }).literalText ?? "0";
        if (c.isExported) out.push(constDoc(c));
        out.push(`    ${vis(c)} const int ${constName(c.name)} = ${value};\n`);
        anyConst = true;
      } else if (c.initializerKind === "StringLiteral") {
        // string module consts — compile-time constants (default-param use
        // is exactly why const-ness matters, never static readonly).
        const lit = (c as { readonly stringLiteralText?: string }).stringLiteralText ?? "";
        if (c.isExported) out.push(constDoc(c));
        out.push(`    ${vis(c)} const string ${constName(c.name)} = "${lit.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}";\n`);
        anyConst = true;
      } else if (c.isMutable) {
        // mutable module state (`let`) — a static backing field, never a
        // const: the module-state idiom. Bounded: null-initialized state
        // only — anything else is loud in coverage, never approximated.
        if (c.initializerKind !== "NullKeyword") continue; // coverage counts it loud
        const stateType = c.typeText ? typeNodeToCs(c.typeText) : "object?";
        out.push(`    private static ${stateType} ${constName(c.name)};\n`);
        anyConst = true;
      } else if (c.lookupEntries !== undefined) {
        // deterministic-data lookup tables — object literals with string
        // keys and string/string-array values (the pg-type pin/alias/allow
        // tables): the exact mirror is a static readonly Dictionary with
        // indexer initializer entries. Extraction is structural at analysis
        // time — anything outside the shape never reaches this branch.
        const esc = (v: string) => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        const isArrayTable = c.lookupEntries.some(([, v]) => Array.isArray(v));
        const valType = isArrayTable ? "string[]" : "string";
        const entries = c.lookupEntries.map(([k, v]) => {
          const valueText = Array.isArray(v)
            ? `new string[] { ${v.map((item) => `"${esc(item)}"`).join(", ")} }`
            : `"${esc(v as string)}"`;
          return `["${esc(k)}"] = ${valueText}`;
        });
        out.push(`    private static readonly global::System.Collections.Generic.Dictionary<string, ${valType}> ${constName(c.name)} = new global::System.Collections.Generic.Dictionary<string, ${valType}> { ${entries.join(", ")} };\n`);
        anyConst = true;
      } else if (c.initializerKind === "NewExpression" && /^new Set(?:<[^>]+>)?\(/.test(c.initializerText ?? "")) {
        // deterministic-data set of string literals — ordered-set emission:
        // insertion order IS the iteration contract. Bounded shape: array
        // literal of string literals only — coverage counts deviation loud.
        // The generic-args form (`new Set<string>(…)`) is the same shape —
        // the type argument is compile-time theater over string elements.
        const m = (c.initializerText ?? "").match(/^new Set(?:<[^>]+>)?\(\[([^\]]*)\]\)$/);
        if (!m) continue; // coverage loud
        const elements = (m[1] ?? "").split(",").map((e) => e.trim()).filter((e) => e.length > 0);
        if (!elements.every((e) => e.startsWith('"') && e.endsWith('"'))) continue; // coverage loud
        const items = elements.map((e) => e.slice(1, -1).replace(/\\/g, "\\\\").replace(/"/g, '\\"'));
        if (c.isExported) out.push(constDoc(c));
        out.push(`    ${vis(c)} static readonly OrderedSet<string> ${constName(c.name)} = new OrderedSet<string>(new string[] { ${items.map((i) => `"${i}"`).join(", ")} });\n`);
        anyConst = true;
      } else if ((c.initializerKind === "ArrayLiteralExpression" || c.initializerKind === "AsExpression") && c.arrayLiteralStrings !== undefined) {
        // deterministic-data arrays of string literals — the PERIOD_ORDER/
        // SEQUENCE_REVIVE_UNITS shape. The mirror is List<string>, never a
        // bare array: the reference consumes indexOf/includes/iteration and
        // List mirrors every one of them instance-side exactly — a bare
        // array would strand indexOf on the static Array class and the
        // naive method-name conversion would not compile (measured
        // interlock). Extraction is structural at analysis time — arrays
        // outside the shape (LABEL_SHAPES object elements et al.) never
        // reach this branch and stay loud exactly like before.
        const escArr = (v: string) => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        if (c.isExported) out.push(constDoc(c));
        out.push(`    ${vis(c)} static readonly global::System.Collections.Generic.List<string> ${constName(c.name)} = new global::System.Collections.Generic.List<string> { ${c.arrayLiteralStrings.map((i) => `"${escArr(i)}"`).join(", ")} };\n`);
        anyConst = true;
      } else if (c.initializerKind === "NewExpression" && (c.initializerText ?? "").startsWith("new WeakMap<")) {
        // registration-store seam — WeakMap constructor-keyed metadata. Weak
        // keys are unobservable for type keys (constructors are eternal in
        // practice), the strong Dictionary is the exact behavioral mirror.
        // Type arguments map through the internal table (Function → Type).
        const wm = parseWeakMapInitializer(c.initializerText ?? "");
        if (!wm) continue; // coverage loud — the SHARED parse, never a second table
        const keyCs = typeNodeToCs(wm.keyTs);
        const valCs = typeNodeToCs(wm.valTs);
        out.push(`    private static readonly global::System.Collections.Generic.Dictionary<${keyCs}, ${valCs}> ${constName(c.name)} = new global::System.Collections.Generic.Dictionary<${keyCs}, ${valCs}>();\n`);
        anyConst = true;
      } else if (c.initializerKind === "NewExpression" && (c.initializerText ?? "").startsWith("new Map<")) {
        // round-15 wave-G increment-6b — plain-Map registration storage: the
        // reference module-level `new Map<K,V>()` is mutable module state
        // consumed through the module functions; the static readonly
        // Dictionary backing field is the exact behavioral mirror (Map IS
        // strong — no weak-keys doctrine needed here). Type arguments map
        // through the internal table exactly like the WeakMap seam.
        const mm = parseMapInitializer(c.initializerText ?? "");
        if (!mm) continue; // coverage loud — the SHARED parse, never a second table
        const keyCs = typeNodeToCs(mm.keyTs);
        const valCs = typeNodeToCs(mm.valTs);
        out.push(`    private static readonly global::System.Collections.Generic.Dictionary<${keyCs}, ${valCs}> ${constName(c.name)} = new global::System.Collections.Generic.Dictionary<${keyCs}, ${valCs}>();
`);
        anyConst = true;
      } else if (c.initializerKind === "CallExpression" && ((c.initializerText ?? "").startsWith("Symbol(") || (c.initializerText ?? "").startsWith("Symbol.for("))) {
        // unique-symbol construction token — the reference uses it to gate
        // constructors package-internally (documented: unreachable through
        // the package exports map). The exact mirror is a reference-identity
        // object: `!==` over symbols IS reference equality. internal because
        // the converted Repository class consumes it cross-class in the same
        // assembly — private would wall it inside the ops class.
        out.push(`    internal static readonly object ${constName(c.name)} = new object();\n`);
        anyConst = true;
      } else if (c.initializerKind === "AsExpression" || c.initializerKind === "Identifier") {
        // ── deterministic data-object consts (round-9) — `{ … } as const`
        // objects and identifier aliases of them. Bounded member shapes:
        // bigint/numeric/string literals and nested uniform-string objects;
        // anything outside stays loud exactly like before (the branch test
        // itself is the boundedness gate — parse failure skips emission).
        // round-15 W-E — the parser is the module-level shared one now
        // (never two tables); exported data objects emit at namespace level
        // in the pre-pass and never reach the nested emission here.
        if (c.initializerKind === "AsExpression") {
          if (namespaceDataConsts.has(c.name)) continue;
          const members = parseDataMembers(unwrapAs(c.declNode?.getInitializer()));
          if (members !== null) {
            const cn = constName(c.name);
            if (c.isExported) out.push(constDoc(c));
            out.push(`    ${vis(c)} static class ${cn}\n    {\n`);
            for (const mem of members) {
              if (c.isExported) out.push(`        /// <summary>Data member ${mem.name} — deterministic reference value.</summary>\n`);
              out.push(`        public static readonly ${mem.csType} ${mem.name} = ${mem.init};\n`);
            }
            out.push(`    }\n`);
            anyConst = true;
          }
        } else {
          // identifier alias — forwarding static class: two names survive in
          // the mirror exactly like the reference; inline substitution would
          // rename structure, forbidden. The target must itself parse as a
          // data-object const — anything else stays loud.
          const targetName = (c.initializerText ?? "").trim();
          const targetConst = input.analysis.moduleConsts.find((x) => x.name === targetName);
          if (targetConst !== undefined) {
            const members = parseDataMembers(unwrapAs(targetConst.declNode?.getInitializer()));
            if (members !== null) {
              const cn = constName(c.name);
              const tn = constName(targetName);
              out.push(`    internal static class ${cn}\n    {\n`);
              for (const mem of members) {
                out.push(`        public static ${mem.csType} ${mem.name} => ${tn}.${mem.name};\n`);
              }
              out.push(`    }\n`);
              anyConst = true;
            }
          }
        }
      } else if (c.initializerKind === "ArrayLiteralExpression" && c.arrayLiteralStrings === undefined) {
        // ── deterministic arrays of uniform object literals (round-9) —
        // the LABEL_SHAPES shape: element members regex/string/int literals.
        // The mirror is a typed element frame plus a static readonly typed
        // list — consumption converts against real member types, never
        // stringly-typed tree probing. Bounded exactly like the string-array
        // precedent: non-uniform shapes skip emission and stay loud.
        const arrNode = c.declNode?.getInitializer();
        if (arrNode !== undefined && arrNode.getKind() === SyntaxKind.ArrayLiteralExpression) {
          const elements = (arrNode as import("ts-morph").ArrayLiteralExpression).getElements();
          type ElMember = { name: string; kind: "regex" | "string" | "int"; value: string };
          const rows: ElMember[][] = [];
          let keyset: string[] | null = null;
          let uniform = elements.length > 0;
          for (const el of elements) {
            if (el.getKind() !== SyntaxKind.ObjectLiteralExpression) { uniform = false; break; }
            const row: ElMember[] = [];
            for (const prop of (el as import("ts-morph").ObjectLiteralExpression).getProperties()) {
              if (prop.getKind() !== SyntaxKind.PropertyAssignment) { uniform = false; break; }
              const pa = prop as import("ts-morph").PropertyAssignment;
              const v = pa.getInitializerOrThrow();
              if (v.getKind() === SyntaxKind.RegularExpressionLiteral) {
                row.push({ name: pa.getName(), kind: "regex", value: v.getText() });
              } else if (v.getKind() === SyntaxKind.StringLiteral) {
                row.push({ name: pa.getName(), kind: "string", value: (v as import("ts-morph").StringLiteral).getLiteralValue() });
              } else if (v.getKind() === SyntaxKind.NumericLiteral && /^-?\d+$/.test(v.getText())) {
                row.push({ name: pa.getName(), kind: "int", value: v.getText() });
              } else {
                uniform = false; break;
              }
            }
            if (!uniform) break;
            const keys = row.map((m) => m.name);
            if (keyset === null) keyset = keys;
            else if (keys.join("|") !== keyset.join("|")) { uniform = false; break; }
            rows.push(row);
          }
          if (uniform && keyset !== null) {
            const cn = constName(c.name);
            const frameName = `${cn}Entry`;
            const fieldType = (k: "regex" | "string" | "int") => k === "regex" ? "global::System.Text.RegularExpressions.Regex" : k === "string" ? "string" : "int";
            out.push(`    internal sealed class ${frameName}\n    {\n`);
            for (const key of keyset) {
              const kind = rows[0]!.find((m) => m.name === key)!.kind;
              const ft = fieldType(kind);
              out.push(`        public ${ft} ${key}${kind === "int" ? "" : " = null!"};\n`);
            }
            out.push(`    }\n`);
            out.push(`    private static readonly global::System.Collections.Generic.List<${frameName}> ${cn} = new global::System.Collections.Generic.List<${frameName}>\n    {\n`);
            for (const row of rows) {
              const entries = row.map((m) => {
                if (m.kind === "regex") {
                  const pattern = m.value.replace(/^\/(.*)\/[a-z]*$/, "$1").replace(/\\d/g, "[0-9]").replace(/"/g, '""');
                  return `${m.name} = new global::System.Text.RegularExpressions.Regex(@"${pattern}", global::System.Text.RegularExpressions.RegexOptions.Compiled)`;
                }
                if (m.kind === "string") return `${m.name} = "${m.value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
                return `${m.name} = ${m.value}`;
              }).join(", ");
              out.push(`        new ${frameName} { ${entries} },\n`);
            }
            out.push(`    };\n`);
            anyConst = true;
          }
        }
      } else if (c.initializerKind === "ObjectLiteralExpression") {
        // typed-annotation integer records (round-11) — `const X: Record<K,
        // number> = { k: 0, … }` with every value an int literal: deterministic
        // compile-time data exactly like the round-9 as-const family. The
        // mirror is a typed integer dictionary — the index consumption
        // (`X[key]` in arithmetic/comparison) types its reads int, never a
        // tree probe. Bounded strict: every value a plain int literal —
        // anything richer skips emission and stays loud in coverage.
        const objNode = c.declNode?.getInitializer();
        const annotText = c.declNode?.getTypeNode()?.getText() ?? "";
        if (objNode !== undefined && objNode.getKind() === SyntaxKind.ObjectLiteralExpression
          && /^Record<[^,]+,\s*number>$/.test(annotText)) {
          const entries: [string, string][] = [];
          let allInt = true;
          for (const prop of (objNode as import("ts-morph").ObjectLiteralExpression).getProperties()) {
            if (prop.getKind() !== SyntaxKind.PropertyAssignment) { allInt = false; break; }
            const pa = prop as import("ts-morph").PropertyAssignment;
            if (pa.getNameNode().getKind() === SyntaxKind.ComputedPropertyName) { allInt = false; break; }
            const v = pa.getInitializerOrThrow();
            if (v.getKind() !== SyntaxKind.NumericLiteral || !/^-?\d+$/.test(v.getText())) { allInt = false; break; }
            entries.push([pa.getName(), v.getText()]);
          }
          if (allInt && entries.length > 0) {
            const cn = constName(c.name);
            const body = entries.map(([k, v]) => `[${JSON.stringify(k)}] = ${v}`).join(", ");
            out.push(`    private static readonly global::System.Collections.Generic.Dictionary<string, int> ${cn} = new global::System.Collections.Generic.Dictionary<string, int> { ${body} };\n`);
            anyConst = true;
          }
        }
        // CS-W68 wave-2n M2 — behavioral object-literal consts: the noop-port
        // idiom. The reference annotates the literal with the port interface
        // and implements every member as an empty shorthand — the mirror is
        // a nested private implementation class (member signatures from the
        // ONE port-signature table, never a second reading) plus the static
        // readonly singleton instance. internal visibility: module consts
        // cross classes inside the assembly (the Repository census).
        {
          const behavioral = analyzeBehavioralConst(c);
          if (behavioral !== null) {
            const cn = constName(c.name);
            out.push(`    private sealed class ${cn}Impl : ${behavioral.interfaceName}\n    {\n`);
            for (const m of behavioral.methods) {
              const sig = portMethodSignature(m);
              out.push(`        public ${sig.csReturn} ${m.getName()}(${sig.parts.join(", ")}) { }\n`);
            }
            out.push(`    }\n`);
            out.push(`    internal static readonly ${behavioral.interfaceName} ${cn} = new ${cn}Impl();\n`);
            anyConst = true;
          }
        }
      }
    }
    if (anyConst) out.push("\n");

    if (input.engineHelpers) out.push(`${input.engineHelpers}\n`);

    // methods
    for (const m of members) {
      const methodName = m.placement.split(".").slice(1).join(".");
      const parms = m.parameters.map((p) => `${p.csType} ${csIdent(p.name)}${p.optional ? ` = ${p.defaultValue ?? "null"}` : ""}`).join(", ");
      // TSDoc carried from the reference — docs are the contract.
      for (const line of m.docLines) out.push(`    /// ${line}\n`);
      out.push(`    public static ${m.isAsync ? "async " : ""}${m.returnType} ${methodName}(${parms})\n    {\n`);
      for (const prm of m.parameters) {
        if (prm.prologue) out.push(`        ${prm.prologue}\n`);
      }
      if (m.rawBody !== undefined) {
        // T3 woven fragment — verbatim, ledgered, hash-invalidating.
        out.push(m.rawBody.split("\n").map((l) => l.length > 0 ? `        ${l}` : l).join("\n"));
        if (!m.rawBody.endsWith("\n")) out.push("\n");
      } else {
        const body = m.body ?? unresolvedBody(methodName, m.unresolvedReason ?? "body conversion pending");
        out.push(emitStatements(body, { indent: "    " }, 2));
      }
      out.push(`    }\n\n`);
    }

    // internal converted methods — private static, verbatim emission.
    for (const im of input.internalMethods ?? []) out.push(`${im}\n`);

    // helper types (converted interfaces) — nested private shells in v1.
    for (const h of input.helperTypes) out.push(h);

    // nested auxiliary types — closure-restructured state classes, boxes.
    for (const a of input.auxTypes ?? []) out.push(`${a}\n`);

    out.push("}\n");
  }
  return out.join("");
}

export function fingerprintSource(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export { pascal, mapType };
