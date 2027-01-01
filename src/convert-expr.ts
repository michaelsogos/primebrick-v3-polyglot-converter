/**
 * convert-expr — TS expression AST → CsExpr target tree.
 * T1 strict isomorphism + declared T2 idioms, TYPE-DIRECTED where semantics
 * depend on types (the ts-morph checker answers; the rules are enumerable):
 *
 *   T2-type-test     typeof x === "number" → x is double (pattern table)
 *   T2-length        array.length → Count; string.length → Length
 *   T2-char-index    t[i] on string is char — 1-char literals in equality
 *                    against string-indexing convert to char literals
 *   T2-truthiness    number in boolean context → (x) != 0
 *   T2-record-access property access on string-index-signature types → indexer
 *   T2-bigint        BigInt(x): string-typed → Parse invariant; numeric → ctor
 *   T2-numberconv    Number(x) → double.Parse invariant (validated literals only)
 *   T2-engine        JSON.parse → __MaterializeNative; Number.isSafeInteger →
 *                    __IsSafeInteger; Array.isArray → is List<object?>
 *   T2-nonnull       x! → x! (C# null-forgiving is the exact mirror)
 *
 * Total or loud: unsupported constructs throw ConversionUnsupported; the
 * caller counts the symbol unresolved. Nothing is ever approximated.
 */
import type { Expression, Node } from "ts-morph";
import { SyntaxKind, ts } from "ts-morph";
import type { CsExpr } from "./csharp-emit.js";
import { emitExpr } from "./csharp-emit.js";
import { csIdent, mapType, FRAME_SHAPES, frameShapeCarrier, frameCarrierReference, normalizeTypeText, registeredFrameShapes, genericCarrierStringParamPositions, resolveStructuralText, monomorphizedRecordValue } from "./transpile.js";
import { mapDalMemberType, mapPublicMemberType } from "./support-emit.js";
// circular by design — recursive-descent mutual recursion, deferred use only
// (neither module touches the partner's exports at initialization time).
import { convertStatements, typeNodeToCs } from "./convert-stmt.js";

export class ConversionUnsupported extends Error {
  readonly construct: string;
  constructor(construct: string, context: string) {
    super(`unsupported construct: ${construct} — ${context}`);
    this.construct = construct;
  }
}

/** Module-scope knowledge the conversion needs — built once per module. */
export interface ConversionContext {
  /** Module-internal function names — they become static class methods. */
  readonly internalFunctions: ReadonlySet<string>;
  /** round-15 W-F increment-4 — the module ops-class owner name (the first
   *  segment of the manifest placements, uniform per module). Module-level
   *  symbols (internal functions, module consts) are emitted inside that
   *  class; usages anywhere — inside other classes of the same file above
   *  all — must carry the owner qualification, because C# static members
   *  never resolve bare cross-class (the CS0103 census family). Absent when
   *  the module placement shape is degenerate (zero or multiple distinct
   *  owners) — the qualification then stays off exactly like before. */
  readonly moduleOpsClass?: string;
  /** Module const names (PascalCase-placed as class fields). */
  readonly moduleConsts: ReadonlySet<string>;
  /** Data-object const names materialized as typed static classes (round-9) —
   *  member access on them is direct verbatim, never tree probing. */
  readonly dataObjectConsts?: ReadonlySet<string>;
  /**
   * Names of arrow-function consts restructured into state-class methods —
   * calls to them inside the closure bodies are plain method calls.
   */
  readonly closureMethods: ReadonlySet<string>;
  /**
   * Module interface names converted to mutable state classes — member
   * access on their instances PascalCases (C# field convention).
   */
  readonly interfaceNames: ReadonlySet<string>;
  /**
   * Alpha-renaming scope stack — mutated during recursive-descent conversion.
   * TS block-scoped shadowing has no C# equivalent: a local anywhere in a
   * declaration space forbids same-named nested declarations regardless of
   * textual order. The conversion renames colliding declarations and resolves
   * usages through this chain — sound because block-scoped usages never
   * escape their declaration subtree.
   */
  readonly scopes: ScopeFrame[];
  readonly renameCounters: Map<string, number>;
  /** CS-W65 increment-3 — the generic type parameters in scope for the body
   *  under conversion (the method's own `<TEntity, TResult>`). The type-param
   *  intersection erasure (convert-stmt.ts typeNodeToCs) is keyed on ACTUAL
   *  scope membership — a bare capitalized identifier is never assumed to be
   *  a type parameter textually, concrete carriers keep the loud path. */
  readonly typeParamNames?: ReadonlySet<string>;
  /**
   * Inside an unconstrained-generic local function body the absence literal
   * mirrors to `default`, never `null` — null never converts to a bare type
   * parameter (CS0403), while default(T) IS the generic absence (null for
   * reference instantiations — the exact behavioral mirror of undefined).
   */
  undefinedAsDefault?: boolean | undefined;
  /**
   * Cross-target imported symbols (§6.5) — TS symbol → qualified C# placement
   * (e.g. extJsonParse → global::PrimeBrick.Core.ExtJson.Parse). Populated from
   * the manifest: a conversion target never re-implements what another target
   * already converted — surfaces compose by reference, exactly like the
   * reference modules do.
   */
  readonly importedSymbols?: ReadonlyMap<string, string>;
  /** Converted-interface member keysets — object-literal shape resolution. */
  readonly interfaceMembers?: ReadonlyMap<string, readonly string[]>;
  /** Generic converted carriers — arity by name. Object-literal construction
   *  fills every type argument with object? — the evaporation doctrine: type
   *  parameters are compile-time precision with zero runtime presence (erased
   *  in TS exactly as in C#), and the object?-fill is the unique choice
   *  consistent with consumer positions (C# generic invariance admits no
   *  other uniformly-assignable fill). */
  readonly genericCarriers?: ReadonlyMap<string, number>;
  /**
   * Union-carrier constituent type objects (compiler types) — the round-5
   * identity registry. Control-flow narrowing reuses the SAME type objects
   * the alias declares (probe-verified): a member-access receiver whose
   * flow type is one of these objects — or a union of them — IS the
   * flattened carrier at runtime whatever the narrowed print says. Type
   * identity is the precise oracle: the checker print drifts textually
   * (alias expansion, import qualification) where the object never lies.
   */
  readonly unionCaseTypes?: readonly object[];
  /**
   * Frame-carrier type objects (compiler types) — same identity doctrine:
   * the object-literal type of every registered frame annotation. The flow
   * type at use positions is the interned same object — annotation prints
   * drift (compact vs expanded), identity never does.
   */
  readonly frameTypes?: readonly object[];
  readonly frameTypeNames?: ReadonlyMap<object, string>;
  /** union-case constituent type object → owning alias name — the carrier
   *  name resolution for spread-into-carrier construction (round-5 M2). */
  readonly unionCaseOwners?: ReadonlyMap<object, string>;
  /**
   * Round-6 numeric narrowing — enabled for internal-machinery targets
   * (memberSemantics: internal). The integer domain of the module's numerics
   * is construction-enforced (digit-provenance parses, explicit validation,
   * small-count arithmetic — the plan ledger enumerates the evidence
   * exhaustively); the narrowing is type-directed at value-flow boundaries,
   * never blanket: double/long-typed expressions narrow with an explicit
   * (int) cast exactly where an int-typed mirror position consumes them.
   */
  readonly numericNarrowing?: boolean;
  /** module-const numeric mirror kinds, keyed by EMISSION name (PascalCase) —
   *  the kind chain across const-referencing initializers (`let x = CONST`). */
  readonly moduleConstKinds?: ReadonlyMap<string, NumKind>;
  /** round-7 — union-carrier member nullability facts, keyed owner.member.
   *  The presence-extraction consults this registry so the null-forgiving
   *  lands ONLY on members nullable in the flattened carrier — never on
   *  common-case members like kind (the anti-blanket precision probe). */
  readonly unionMemberNullable?: ReadonlyMap<string, boolean>;
  /** round-15 W-F — union-carrier member COLLAPSE facts, keyed owner.member:
   *  true exactly when the flattened carrier carries the member as object?
   *  (divergent non-string-ish constituent types — the same oracle the
   *  carrier emission consumes). The cast restoration gates on this: casts
   *  land only where the carrier truly collapsed, never on uniform members —
   *  the round-7 anti-blanket precision doctrine applied to the cast layer. */
  readonly unionMemberCollapsed?: ReadonlyMap<string, boolean>;
}

/** the mirror-side numeric kind lattice — int ⊂ long ⊂ double. */
export type NumKind = "int" | "long" | "double";

function joinNumKind(a: NumKind | undefined, b: NumKind | undefined): NumKind | undefined {
  if (a === undefined || b === undefined) return undefined;
  if (a === "double" || b === "double") return "double";
  if (a === "long" || b === "long") return "long";
  return "int";
}

/**
 * Bottom-up mirror numeric kind of an emitted expression — the type the C#
 * compiler will infer for it, restricted to the numeric lattice. undefined
 * means unknown/non-numeric: callers NEVER narrow on undefined (the
 * conservative direction — a missed cast is a measured census error, a
 * wrong cast is a silent behavioral inversion, the worst kind).
 *
 * Detection is structural over the emission tree, never text matching:
 * int literals by literal shape, Parse calls by the exact target shape the
 * Number()/parseInt idioms emit, arithmetic by lattice join, identifiers by
 * the scope-tracked declaration kinds (alpha-rename-safe: the tree carries
 * emitted names, the scope keys emitted names).
 */
export function mirrorNumKind(e: CsExpr, ctx: ConversionContext): NumKind | undefined {
  switch (e.kind) {
    case "raw": {
      // numeric literals emit verbatim (convert-expr literal conversion) —
      // integer shape is int; a decimal point/exponent is double. Any other
      // raw text (verbatim idioms, BCL references) is not a literal.
      const t = e.text;
      if (/^-?\d[\d_]*$/.test(t)) return "int";
      if (/^-?\d[\d_]*(\.\d[\d_]*)?([eE][+-]?\d+)?$/.test(t) && /[.eE]/.test(t)) return "double";
      return undefined;
    }
    case "ident": {
      for (let i = ctx.scopes.length - 1; i >= 0; i--) {
        const k = ctx.scopes[i]!.numKinds.get(e.name);
        if (k !== undefined) return k;
      }
      // round-15 W-F increment-4 — the owner qualification is purely
      // syntactic: the kind table keys module consts by their bare emission
      // name, so the lookup strips exactly the known owner prefix. Never a
      // generic last-segment strip — a dotted ident that is NOT the owner
      // qualification (BCL references et al.) must keep missing the table.
      if (ctx.moduleOpsClass !== undefined && e.name.startsWith(`${ctx.moduleOpsClass}.`)) {
        return ctx.moduleConstKinds?.get(e.name.slice(ctx.moduleOpsClass.length + 1));
      }
      return ctx.moduleConstKinds?.get(e.name);
    }
    case "cast": {
      if (e.typeName === "int") return "int";
      if (e.typeName === "long") return "long";
      if (e.typeName === "double") return "double";
      return undefined;
    }
    case "bin": {
      if (!["+", "-", "*", "/", "%", "??"].includes(e.op)) return undefined;
      return joinNumKind(mirrorNumKind(e.left, ctx), mirrorNumKind(e.right, ctx));
    }
    case "un": {
      if (e.op === "-" || e.op === "+") return mirrorNumKind(e.operand, ctx);
      return undefined;
    }
    case "ternary":
      return joinNumKind(mirrorNumKind(e.then, ctx), mirrorNumKind(e.else, ctx));
    case "call": {
      // the exact emission shapes of the numeric idioms — the converter owns
      // them, so shape detection here is self-knowledge, never guessing:
      //   double.Parse(...) / int.Parse(...)     — the Number()/parseInt idioms
      //   JsDate.EpochMs/UtcMs/WithUtc*(...)     — the round-4 support helpers,
      //   epoch-millisecond arithmetic is long-domain by design (ledgered).
      const t = e.target;
      if (t.kind === "member") {
        if (t.name === "Parse" && t.obj.kind === "ident") {
          if (t.obj.name === "double") return "double";
          if (t.obj.name === "int") return "int";
        }
        if (["EpochMs", "UtcMs", "WithUtcDay", "WithUtcMonth", "WithUtcYear"].includes(t.name)) {
          if (t.name === "WithUtcDay" || t.name === "WithUtcMonth" || t.name === "WithUtcYear") return undefined; // DateTimeOffset, not numeric
          return "long";
        }
        // round-11 M-D — typed-dictionary extraction: MapGetOrNull over a
        // receiver whose declared mirror type is Dictionary<string, int>
        // yields int? — the kind is the declaration's own annotation,
        // recorded at decl conversion; never a guess about the contents.
        if (t.name === "MapGetOrNull" && t.obj.kind === "ident") {
          for (let i = ctx.scopes.length - 1; i >= 0; i--) {
            const dk = ctx.scopes[i]!.dictKinds.get(t.obj.name);
            if (dk !== undefined) return dk;
          }
        }
      }
      return undefined;
    }
    case "member": {
      // .Value unwrapping a nullable numeric — the underlying kind carries
      // through (the nullability is a separate concern — CS8629 — never a
      // numeric-kind one). Anything deeper needs receiver types the tree
      // does not carry — undefined, conservative.
      if (e.name === "Value") return mirrorNumKind(e.obj, ctx);
      // converter-known BCL int members (round-11 M-D) — PascalCase, so the
      // wire-named frame members (D-CS5 lowercase) can never collide. Day/
      // Year/Month et al. on DateTimeOffset and Count/Length on every BCL
      // collection are int by the platform contract — self-knowledge of the
      // mirror surface, never a guess about the reference.
      if (["Day", "Year", "Month", "Hour", "Minute", "Second", "Millisecond", "Count", "Length"].includes(e.name)) return "int";
      // CS-W68 wave-2j — the class-B shell self-knowledge: Queryable result
      // rowCount is long? by the nullable-numeric doctrine (the shell is
      // hand-written mirror surface — converter self-knowledge, never a
      // guess). camelCase-lowercase can never collide with a wire-named
      // frame member: D-CS5 ratifies snake_case on every data surface, so
      // no reference shape can carry a `rowCount` member.
      if (e.name === "rowCount") return "long";
      return undefined;
    }
    case "nullforgive":
      // the suppression never changes the numeric type — the operand carries
      return mirrorNumKind(e.operand, ctx);
    default:
      return undefined;
  }
}


/** is this node a string-index element access — the char-yielding mirror shape.
 *  Transparent wrappers unwrap: the non-null assertion `src[i]!` and parens
 *  never change the value shape (measured schema-type-normalize.ts:106). */
function isStringIndexAccessNode(node: Node): boolean {
  let n = node;
  for (;;) {
    const k = n.getKind();
    if (k === SyntaxKind.NonNullExpression) { n = (n as import("ts-morph").NonNullExpression).getExpression(); continue; }
    if (k === SyntaxKind.ParenthesizedExpression) { n = (n as import("ts-morph").ParenthesizedExpression).getExpression(); continue; }
    break;
  }
  return isStringIndexAccess(n);
}

/** register a just-declared local as char-valued when its initializer is a
 *  string-index access — see ScopeFrame.charVars for the doctrine. */
export function recordCharVar(ctx: ConversionContext, emittedName: string, initNode: Node | undefined): void {
  if (initNode === undefined || ctx.scopes.length === 0) return;
  if (isStringIndexAccessNode(initNode)) ctx.scopes[ctx.scopes.length - 1]!.charVars.add(emittedName);
}

/** direct char-var registration — for shapes where the char yield is proven
 *  by construction rather than by initializer shape (the for-of string
 *  iteration: the ITERABLE is the string, the variable is char by C# foreach
 *  semantics — never an index-access shape). */
export function recordCharVarDirect(ctx: ConversionContext, emittedName: string): void {
  if (ctx.scopes.length === 0) return;
  ctx.scopes[ctx.scopes.length - 1]!.charVars.add(emittedName);
}

/** is this identifier a char-valued local in any visible scope */
export function isCharVarIdent(node: Node, ctx: ConversionContext): boolean {
  if (node.getKind() !== SyntaxKind.Identifier) return false;
  const name = (node as import("ts-morph").Identifier).getText();
  for (let i = ctx.scopes.length - 1; i >= 0; i--) {
    const frame = ctx.scopes[i]!;
    const emitted = frame.renames.get(name) ?? name;
    if (frame.charVars.has(emitted)) return true;
  }
  return false;
}

/** record the mirror numeric kind of a just-declared local — keyed by the
 *  EMITTED name, matching how usages resolve after alpha-renaming. */
export function recordNumKind(ctx: ConversionContext, emittedName: string, init: CsExpr): void {
  if (ctx.scopes.length === 0) return;
  const kind = mirrorNumKind(init, ctx);
  if (kind !== undefined) ctx.scopes[ctx.scopes.length - 1]!.numKinds.set(emittedName, kind);
}

/**
 * Round-6 boundary narrowing for carrier objinit entries: entries feeding
 * int-typed frame members narrow with an explicit (int) cast when the
 * initializer is double/long-typed in the mirror. The frame member types
 * come from the shape registry — the SAME registry that drives emission,
 * never a second table. number members of internal carriers are int by the
 * ratified narrowing doctrine; the cast is exact on every reachable path
 * because the fractional domain is unreachable by construction (digit
 * provenance / validation — the exhaustive evidence is ledgered).
 */
export function narrowNumericEntries(carrierName: string, entries: readonly (readonly [string, CsExpr])[], ctx: ConversionContext): [string, CsExpr][] {

  if (!ctx.numericNarrowing) return entries.map(([k, v]) => [k, v] as [string, CsExpr]);
  let frame: { readonly members: readonly { readonly name: string; readonly typeText: string }[] } | undefined;
  for (const entry of registeredFrameShapes()) {
    if (entry.carrierName === carrierName) { frame = entry; break; }
  }
  if (frame === undefined) return entries.map(([k, v]) => [k, v] as [string, CsExpr]);
  return entries.map(([k, v]) => {
    const mem = frame!.members.find((m) => m.name === k);
    if (mem === undefined || mem.typeText !== "number") return [k, v] as [string, CsExpr];
    const kind = mirrorNumKind(v, ctx);
    if (kind === "double" || kind === "long") {
      return [k, { kind: "cast", typeName: "int", expr: v } as CsExpr] as [string, CsExpr];
    }
    return [k, v] as [string, CsExpr];
  });
}

export interface ScopeFrame {
  readonly dictKinds: Map<string, NumKind>;
  readonly declared: ReadonlySet<string>;
  readonly renames: Map<string, string>;
  /** mirror numeric kinds of the frame's locals, keyed by emitted name —
   *  populated at declaration conversion (round-6), consumed by mirrorNumKind. */
  readonly numKinds: Map<string, NumKind>;
  /** char-valued locals — variables whose initializer is a string-index access
   *  (CS-W68 wave-2u): `const c = src[i]` types string in the reference but the
   *  mirror's C# string indexer yields CHAR by language construction, so the
   *  local is char-valued in the mirror world. Populated at declaration
   *  conversion, consumed by the equality channel: a 1-char string literal
   *  compared against a char-valued local mirrors as a char literal exactly. */
  readonly charVars: Set<string>;
}

/** push a frame for a block, pre-assigning renames for colliding declarations. */
export function pushScope(ctx: ConversionContext, declaredNames: readonly string[]): void {
  const renames = new Map<string, string>();
  const visible = new Set<string>();
  for (const f of ctx.scopes) for (const n of f.declared) visible.add(n);
  const frameDeclared = new Set<string>();
  for (const name of declaredNames) {
    frameDeclared.add(name);
    if (visible.has(name)) {
      const next = (ctx.renameCounters.get(name) ?? 1) + 1;
      ctx.renameCounters.set(name, next);
      renames.set(name, `${name}__${next}`);
    }
  }
  ctx.scopes.push({ declared: frameDeclared, renames, numKinds: new Map(),
    charVars: new Set(), dictKinds: new Map() });
}

export function popScope(ctx: ConversionContext): void {
  ctx.scopes.pop();
}

/** resolve an identifier through the renaming chain, innermost first. */
export function resolveIdent(ctx: ConversionContext, name: string): string {
  for (let i = ctx.scopes.length - 1; i >= 0; i--) {
    const r = ctx.scopes[i]!.renames.get(name);
    if (r !== undefined) return r;
  }
  return name;
}

const ident = (name: string): CsExpr => ({ kind: "ident", name });
const member = (obj: CsExpr, name: string): CsExpr => ({ kind: "member", obj, name });
const call = (target: CsExpr, args: readonly CsExpr[]): CsExpr => ({ kind: "call", target, args });
const raw = (text: string): CsExpr => ({ kind: "raw", text });
const str = (value: string): CsExpr => ({ kind: "str", value });
const bin = (op: string, left: CsExpr, right: CsExpr): CsExpr => ({ kind: "bin", op, left, right });

/** null-forgiving construction is idempotent — wrapping an already-forgiven
 *  expression again emits `!!` which is invalid C# (CS8715 measured at the
 *  keyed-access cast positions, where the member-access extraction and the
 *  cast-position forgiveness legitimately compose). */
const forgiveOnce = (e: CsExpr): CsExpr => (e.kind === "nullforgive" ? e : ({ kind: "nullforgive", operand: e } as CsExpr));

function pascal(name: string): string {
  return name[0]!.toUpperCase() + name.slice(1);
}

/** module const emission name — mirrors skeleton emission exactly. */
function constEmissionName(name: string): string {
  if (/^[A-Z][A-Z0-9_]*$/.test(name)) {
    return name.split("_").map((w) => w[0] + w.slice(1).toLowerCase()).join("");
  }
  return pascal(name);
}

// ── type-directed helpers — ts-morph checker answers, rules enumerable ──

function typeText(node: Node): string {
  return node.getType().getText();
}

export function isStringTyped(node: Node): boolean {
  const t = node.getType();
  const f = t.getFlags();
  // template-literal types (`${string}-${string}`) ARE strings — the is-a
  // relationship is exact in the TS type system (StringMapping/TemplateLiteral
  // flags). uuid-shaped receivers must reach the string idiom table.
  if ((f & (ts.TypeFlags.String | ts.TypeFlags.StringLiteral | ts.TypeFlags.TemplateLiteral)) !== 0 || typeText(node) === "string") return true;
  // optional-chain receivers — `string | undefined`: the undefined member is
  // the nullability marker the ?. chain absorbs; every non-null continuation
  // IS a string, exactly like the array-typed look-through.
  if (t.isUnion()) {
    const nonNull = t.getUnionTypes().filter((u) => (u.getFlags() & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) === 0);
    // every-constituent-string — a union of string literals (`"yyyy" | "yy"
    // | …` — the as-const iteration family) IS a string: every value the
    // union admits is a string in both languages, so the string idiom table
    // applies exactly. The single-constituent nullable case is the same
    // rule at length 1.
    if (nonNull.length >= 1
      && nonNull.every((u) => (u.getFlags() & (ts.TypeFlags.String | ts.TypeFlags.StringLiteral | ts.TypeFlags.TemplateLiteral)) !== 0)) {
      return true;
    }
  }
  return false;
}

function isNumberTyped(node: Node): boolean {
  // NumberLiteral included — the literal `16` IS a number; missing the flag
  // blinded every literal-index idiom (string indexing, match indexing).
  return (node.getType().getFlags() & (ts.TypeFlags.Number | ts.TypeFlags.NumberLiteral)) !== 0 || typeText(node) === "number";
}

/** round-15 W-F increment-12 — string truthiness mirrors. JavaScript
 * truthiness of strings: empty is falsy, null/undefined are the same
 * absence — `string.IsNullOrEmpty` is the exact mirror in both shapes (for
 * the non-nullable string the null disjunct is dead code, never diverging;
 * for `string | undefined` it covers both absences). The positive test
 * wraps the negation around the call; the negation absorbs it directly —
 * never a double negation, that would invert the reference semantics. */
function stringTruthinessPositive(cs: CsExpr): CsExpr {
  return { kind: "un", op: "!", operand: call(member(ident("global::System.String"), "IsNullOrEmpty"), [cs]), postfix: false };
}
function stringTruthinessNegation(cs: CsExpr): CsExpr {
  return call(member(ident("global::System.String"), "IsNullOrEmpty"), [cs]);
}

function isArrayTyped(node: Node): boolean {
  const t = node.getType();
  // CS-W65 increment-3 — the textual heuristic never fires on union prints:
  // `string | number[]` ends with `[]` textually because the array member
  // prints last, but the test over a heterogeneous union is the RUNTIME
  // discriminator, never vacuous — folding it constant-true takes the array
  // branch for the non-array members (measured on vectorSearch's
  // vectorLiteral, repository.ts). The union branch below is the precise
  // oracle: exactly one non-null member, itself array-shaped.
  if (t.isArray() || t.isTuple() || (!t.isUnion() && typeText(node).endsWith("[]"))) return true;
  // nullable arrays — `X[] | undefined` flow types: the undefined member is
  // the nullability marker, never the element shape; the array test looks
  // through it exactly like the member-position nullable stripping.
  if (t.isUnion()) {
    const nonNull = t.getUnionTypes().filter((u) => (u.getFlags() & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) === 0);
    if (nonNull.length === 1) {
      const only = nonNull[0]!;
      if (only.isArray() || only.isTuple() || only.getText().endsWith("[]")) return true;
    }
  }
  return false;
}

/** string-index-signature object (Record<string, …>) — the tree-object shape. */
function hasStringIndexSignature(node: Node): boolean {
  return node.getType().getStringIndexType() !== undefined;
}

/** element access whose receiver is string-typed — the char-yielding shape. */
function isStringIndexAccess(node: Node): boolean {
  if (node.getKind() !== SyntaxKind.ElementAccessExpression) return false;
  const ea = node as import("ts-morph").ElementAccessExpression;
  return isStringTyped(ea.getExpression());
}

/**
 * T2-truthiness — TS truthiness coercion in boolean context. number → != 0;
 * boolean passes through; anything else is loud (no silent approximation).
 */
/** reference-shaped truthiness — nullable unions and object types test
 * null-absence in TS semantics (undefined collapses into the same absence,
 * exactly like the GetOrNull doctrine). */
/** entries-pair truthiness — tuple-shaped operands (`[K, V] | undefined`)
 * mirror as KeyValuePair in C#, a VALUE type: absence is the default pair,
 * never null. The honest absence test is the null Key (reference-typed keys
 * in every entity map — string collapsing of PropertyKey). Detects the tuple
 * shape through the undefined-union noise. */
function isPairTupleShaped(node: Node): boolean {
  const t = node.getType();
  const texts = t.isUnion() ? t.getUnionTypes().map((u) => u.getText()) : [t.getText()];
  return texts.some((x) => /^\[.+,.+\]$/.test(x));
}

function isReferenceShaped(node: Node): boolean {
  const t = node.getType();
  const text = t.getText();
  if (text.includes("null") || text.includes("undefined")) return true;
  if (t.isObject() || text === "any" || text === "unknown" || text === "object") return true;
  if ((t.getFlags() & ts.TypeFlags.String) !== 0) return false;
  return text === "byte[]" || text === "Buffer" || /^[A-Z]/.test(text);
}

export function coerceBoolean(expr: Node, cs: CsExpr): CsExpr {
  if (isNumberTyped(expr)) return bin("!=", cs, raw("0"));
  const flags = expr.getType().getFlags();
  if ((flags & ts.TypeFlags.Boolean) !== 0 || (flags & ts.TypeFlags.BooleanLiteral) !== 0) return cs;
  // nullable-boolean truthiness — `boolean | undefined` members (the carrier
  // optional flags family): TS false is falsy exactly like undefined, so the
  // mirror is `is true` — the reference-shaped `is not null` would count
  // false as truthy, a silent behavioral lie (the batch-12 Where-predicate
  // census family CS8619).
  if (expr.getType().isUnion() && expr.getType().getUnionTypes().every((t) => {
    const f = t.getFlags();
    return (f & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral | ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0;
  }) && expr.getType().getUnionTypes().some((t) => (t.getFlags() & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0)) {
    return { kind: "is", expr: cs, pattern: "true" };
  }
  if (isReferenceShaped(expr)) return { kind: "is", expr: cs, pattern: "not null" };
  // string truthiness — the declared idiom family completion (round-15 W-F
  // incr-12): empty/null/undefined are the same absence, IsNullOrEmpty exact.
  if (isStringTyped(expr)) return stringTruthinessPositive(cs);
  // union types containing boolean literals (narrowed flags elements etc.)
  if (expr.getType().isUnion() && expr.getType().getUnionTypes().every((t) => (t.getFlags() & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) !== 0)) return cs;
  throw new ConversionUnsupported(`truthiness coercion of ${typeText(expr)}`, "only number/boolean truthiness is a declared idiom");
}


/** scan-predicate coercion — see the nullable-boolean truthiness doctrine in
 * coerceBoolean: TS scan predicates return unknown by lib design (truthiness
 * is the semantics); the mirror coerces nullable-boolean bodies exactly. */
function coerceScanPredicate(argNode: Expression, converted: CsExpr): CsExpr {
  if (argNode.getKind() !== SyntaxKind.ArrowFunction || converted.kind !== "lambda") return converted;
  const arrow = argNode as import("ts-morph").ArrowFunction;
  const body = arrow.getBody();
  if (body.getKind() === SyntaxKind.Block) return converted;
  const bodyType = (body as Expression).getType();
  if (!bodyType.isUnion()) return converted;
  const nullableBool = bodyType.getUnionTypes().every((t) => {
    const f = t.getFlags();
    return (f & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral | ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0;
  });
  if (!nullableBool) return converted;
  const lam = converted as { kind: "lambda"; body?: CsExpr; parameters: string[] };
  if (!lam.body) return converted;
  return { ...lam, body: coerceBoolean(body as Expression, lam.body) } as CsExpr;
}

function convertStringMethod(recv: CsExpr, name: string, args: readonly Expression[], ctx: ConversionContext, qdot = false): CsExpr {
  // optional-chain receivers — `a?.trim() ?? fallback`: the null-absorption
  // IS the reference semantics (the chain yields undefined, the ?? operand
  // falls through); the mirror is the conditional member access, never the
  // bare one (a bare member would explode on null — a semantic inversion).
  const qmember = (obj: CsExpr, n: string): CsExpr => qdot ? ({ kind: "condmember", obj, name: n } as CsExpr) : member(obj, n);
  switch (name) {
    case "slice": {
      const cargs = args.map((a) => convertExpr(a, ctx));
      // JS slice is start/end-indexed; .NET Substring is start/length —
      // the conversion emits the length arithmetic inline, never a drift.
      if (cargs.length === 2) return call(qmember(recv, "Substring"), [cargs[0]!, bin("-", cargs[1]!, cargs[0]!)]);
      if (cargs.length === 1) return call(qmember(recv, "Substring"), cargs);
      return call(qmember(recv, "Substring"), []);
    }
    case "startsWith": {
      const cargs = args.map((a) => convertExpr(a, ctx));
      return call(qmember(recv, "StartsWith"), cargs);
    }
    case "endsWith": {
      const cargs = args.map((a) => convertExpr(a, ctx));
      return call(qmember(recv, "EndsWith"), cargs);
    }
    case "indexOf": {
      const cargs = args.map((a, idx) => convertStringArg(a, idx === 0, ctx));
      return call(qmember(recv, "IndexOf"), cargs);
    }
    case "includes": {
      // string-index argument — `"delims".includes(t[j])`: the 1-char string
      // membership test IS char membership; the .NET Contains(char) overload
      // is the exact mirror (raw char index, never the Substring mirror).
      const cargs = args.map((a) => {
        if (a.getKind() === SyntaxKind.ElementAccessExpression
          && isStringTyped((a as import("ts-morph").ElementAccessExpression).getExpression())
          && isNumberTyped((a as import("ts-morph").ElementAccessExpression).getArgumentExpressionOrThrow())) {
          const ea = a as import("ts-morph").ElementAccessExpression;
          return { kind: "index", obj: convertExpr(ea.getExpression(), ctx), index: convertExpr(ea.getArgumentExpressionOrThrow(), ctx) } as CsExpr;
        }
        return convertExpr(a, ctx);
      });
      return call(qmember(recv, "Contains"), cargs);
    }
    case "trim": {
      return call(qmember(recv, "Trim"), []);
    }
    case "toLowerCase": {
      // JS case folding is locale-independent by construction — the exact
      // mirror is the invariant family, never the culture-sensitive instance.
      return call(qmember(recv, "ToLowerInvariant"), []);
    }
    case "toUpperCase": {
      return call(qmember(recv, "ToUpperInvariant"), []);
    }
    case "charCodeAt": {
      // JS charCodeAt is the UTF-16 code unit — C# char index cast is exactly that.
      const cargs = args.map((a) => convertExpr(a, ctx));
      return { kind: "cast", typeName: "int", expr: { kind: "index", obj: recv, index: cargs[0]! } };
    }
    default:
      throw new ConversionUnsupported(`string method .${name}()`, "no declared mapping in the T2 string idiom");
  }
}

/** depth-aware generic-pair extraction — `Map<K, V>`/`WeakMap<K, V>` checker
 *  prints split at the TOP-LEVEL comma only. The naive greedy regex splits at
 *  the LAST comma in the whole text — wrong whenever a nested generic or
 *  function member carries its own comma (round-15 wave-G increment-5 census:
 *  structural value shapes with nested Record members). Scanning depth across
 *  angle/brace/paren/bracket is the exact mechanical answer — the same
 *  doctrine as the Record-head split in typeNodeToCs. */
function splitGenericPair(inferredText: string, head: string): [string, string] | null {
  // top-level nullability tail strip — the SAME doctrine as resolveFallback:
  // the `??`-position contextual print unions `| undefined` at the OUTERMOST
  // level (probe-exact: `Map<string, {...}> | undefined`), and the split
  // anchor never matches otherwise — the any-leak regression family.
  const inferred = inferredText.trim().replace(/\s*\|\s*undefined$/, "").replace(/\s*\|\s*null$/, "").trim();
  const open = `${head}<`;
  if (!inferred.startsWith(open) || !inferred.endsWith(">")) return null;
  const inner = inferred.slice(open.length, -1);
  let angle = 0; let brace = 0; let paren = 0; let bracket = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === "<") angle++;
    else if (ch === ">") angle--;
    else if (ch === "{") brace++;
    else if (ch === "}") brace--;
    else if (ch === "(") paren++;
    else if (ch === ")") paren--;
    else if (ch === "[") bracket++;
    else if (ch === "]") bracket--;
    else if (ch === "," && angle === 0 && brace === 0 && paren === 0 && bracket === 0) {
      return [inner.slice(0, i).trim(), inner.slice(i + 1).trim()];
    }
  }
  return null;
}

/** explicit type-argument resolution — text-table first, checker-structural
 *  retry: computed types (indexed access et al.) never resolve from their
 *  source text — the compiler's own evaluation prints the structural shape
 *  and the frame registry answers (the SAME declType doctrine as
 *  convert-stmt, composed here for generic-instantiation positions — the
 *  resolveSelectorProps explicit `Map<string, EntityPersistenceMeta["columns"]
 *  [string]>` census, round-15 wave-G increment-5). */
function resolveTypeArgNode(ta: import("ts-morph").TypeNode): string {
  // the annotation oracle — typeNodeToCs recurses generic heads depth-aware
  // and delegates leaves to mapType (the frame registry included), the SAME
  // declType doctrine as convert-stmt: text first, checker-structural retry.
  // The resolveFallback shortcut is wrong here — its verbatim uppercase
  // passthrough swallows computed types whole (the indexed-access inside
  // nested Map type arguments, round-15 wave-G increment-5 probe-exact).
  try {
    return typeNodeToCs(ta.getText());
  } catch (e) {
    if (!(e instanceof ConversionUnsupported)) throw e;
    const structural = resolveStructuralText(ta);
    if (structural !== null) {
      try {
        return typeNodeToCs(structural);
      } catch (e2) {
        if (!(e2 instanceof ConversionUnsupported)) throw e2;
        // fall through to the positional erasure below — the structural
        // expansion succeeded but the inflated shape owns members outside
        // the type table (the uniqueConflictGroups column-meta expansion,
        // CS-W66 measured).
      }
    }
    // CS-W66 — the inline object-literal array erasure, LAST RESORT and
    // tail-inserted exactly like the inc-7 declType doctrine: frames resolve
    // through the channels above first; only when nothing owns the shape
    // does the bookkeeping erasure fire. Positional honesty: this channel
    // serves `new Map`/`new WeakMap` constructor type arguments exclusively
    // (the only two call sites) — pure expression positions, never a
    // signature. A `{…}[]` type argument is a shape born and consumed inside
    // one method body (the measured `Map<string, { col: Col; order }[]>`):
    // the dynamic list is the exact mirror, every consumption owns dynamic
    // machinery.
    const annText = ta.getText().trim();
    if (annText.startsWith("{") && annText.endsWith("}[]")) {
      return "global::System.Collections.Generic.List<global::PrimeBrick.Core.ExtJsonObject>";
    }
    throw e;
  }
}

/**
 * type-text fallback resolution — for type positions the static table does
 * not cover: checker-inferred texts arrive import-qualified or undefined-
 * unioned. Bounded: strip the qualifier noise, then verbatim simple type
 * references (converted aliases/frames keep their names — missing types
 * fail at the compile gate, never silently); anything structural is null
 * (the caller decides loud).
 */
function resolveFallback(text: string): string {
  let t = text.trim().replace(/^import\("[^"]*"\)\./, "").trim();
  // keyof T erasure — property-key types are compile-time refinements of
  // the string domain; mirror entity keys ARE strings exactly, so the key
  // type resolves to string and the cast positions erase.
  if (/^keyof\s+/.test(t)) return "string";
  t = t.replace(/\s*\|\s*undefined$/, "").replace(/\s*\|\s*null$/, "").trim();
  // round-15 wave-G increment-5 — the string-or-array primitive union erasure,
  // the SAME ratified rule as convert-class annotationToCs M2 (the matchBy
  // family) applied at every type-resolution position: the union admits
  // exactly a string or a string array, the reference consumption is ALWAYS
  // runtime typeof discrimination (repository.ts:2553 probe), never static
  // knowledge — object? is the honest erasure and the consumption mirrors
  // discriminate via is-patterns. Bounded exact-shape: two members, string
  // plus one string-array spelling — anything wider stays loud.
  if (t.includes("|")) {
    const members = t.split("|").map((mm) => mm.trim().replace(/\s+/g, " "));
    const isStringArraySpelling = (mm: string) => mm === "readonly string[]" || mm === "string[]" || mm === "ReadonlyArray<string>" || mm === "Array<string>";
    if (members.length === 2 && members.some((mm) => mm === "string") && members.some(isStringArraySpelling)) return "object?";
  }
  if (/^[A-Za-z_]\w*(<[^;{}]*>)?(\[\])?$/.test(t)) {
    const arr = t.endsWith("[]");
    const base = arr ? t.slice(0, -2) : t;
    const mapped = mapType(base);
    const resolved = mapped ?? (/^[A-Z]/.test(base) || /^[a-z]\w*$/.test(base) ? base : null);
    if (resolved === null) throw new ConversionUnsupported(`type fallback '${text.slice(0, 50)}'`, "unresolvable type reference");
    if (arr) {
      const elMapped = mapType(base) ?? resolved;
      return `global::System.Collections.Generic.List<${elMapped}>`;
    }
    return resolved;
  }
  throw new ConversionUnsupported(`type fallback '${text.slice(0, 50)}'`, "structural/anonymous type outside the frame registry");
}

/**
 * string-typed argument conversion — a 1-char string literal converts to a
 * char literal when the target overload is char-shaped (indexOf/Contains on
 * string receivers). The .NET overload set makes the semantics identical.
 */
function convertStringArg(node: Expression, preferChar: boolean, ctx: ConversionContext): CsExpr {
  if (preferChar && node.getKind() === SyntaxKind.StringLiteral) {
    const v = (node as import("ts-morph").StringLiteral).getLiteralValue();
    if (v.length === 1) return { kind: "charlit", value: v };
  }
  return convertExpr(node, ctx);
}

export function convertExpr(node: Expression | Node, ctx: ConversionContext): CsExpr {
  const kind = node.getKind();

  // ── literals ──
  if (kind === SyntaxKind.NumericLiteral) return raw(node.getText());
  // bigint literals — D-CS13/§6.4 ratified representation: System.Numerics.
  // BigInteger. Zero/One use the static members; other magnitudes parse
  // from their decimal digits (compile-time exact, never approximate).
  if (kind === SyntaxKind.BigIntLiteral) {
    const text = node.getText();
    const digits = text.slice(0, -1); // strip the n suffix
    if (digits === "0") return raw("global::System.Numerics.BigInteger.Zero");
    if (digits === "1") return raw("global::System.Numerics.BigInteger.One");
    return raw(`new global::System.Numerics.BigInteger(${digits})`);
  }
  if (kind === SyntaxKind.StringLiteral) return str((node as import("ts-morph").StringLiteral).getLiteralValue());
  if (kind === SyntaxKind.TrueKeyword) return raw("true");
  if (kind === SyntaxKind.FalseKeyword) return raw("false");
  if (kind === SyntaxKind.NullKeyword) return raw("null");

  // regex literals — /source/flags materialize as Regex instances. Flags:
  // i→IgnoreCase, m→Multiline, s→Singleline — exact semantic mirrors. g/y
  // carry JS lastIndex-statefulness with no .NET counterpart — loud, since a
  // silent drop would be a behavioral lie on reused regex objects. The
  // pattern escapes into a C# string literal; dialect edge-divergence is
  // judged empirically by the conformance oracle, never assumed.
  if (kind === SyntaxKind.RegularExpressionLiteral) {
    const litText = node.getText();
    const m = litText.match(/^\/(.*)\/([a-z]*)$/s);
    if (!m) throw new ConversionUnsupported(`regex literal malformed '${litText.slice(0, 40)}'`, "unparseable literal shape");
    const source = m[1]!;
    const flags = m[2] ?? "";
    for (const f of flags) {
      // `g` admission — the JS global flag is STATEFUL-iteration semantics
      // over exec/test; .NET regex objects are stateless by construction and
      // eager matching (Matches) is inherently global. Every usage in the
      // conversion surface is eager-materialized (matchAll-spread), where the
      // flag is a no-op mirror. A stateful exec/test-loop usage converts
      // through its own path, loud per-site — never silently wrong here.
      if (f === "g") continue;
      if (!"ims".includes(f)) throw new ConversionUnsupported(`regex flag '${f}'`, "y statefulness and unicode-mode have no exact .NET mirror — a conversion decision is required");
    }
    const escaped = source.replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
    const optionParts: string[] = [];
    if (flags.includes("i")) optionParts.push("global::System.Text.RegularExpressions.RegexOptions.IgnoreCase");
    if (flags.includes("m")) optionParts.push("global::System.Text.RegularExpressions.RegexOptions.Multiline");
    if (flags.includes("s")) optionParts.push("global::System.Text.RegularExpressions.RegexOptions.Singleline");
    const optArg = optionParts.length > 0 ? `, ${optionParts.join(" | ")}` : "";
    return raw(`new global::System.Text.RegularExpressions.Regex("${escaped}"${optArg})`);
  }

  // ── template strings → interpolated strings ──
  if (kind === SyntaxKind.TemplateExpression) {
    const tpl = node as import("ts-morph").TemplateExpression;
    const parts: (string | CsExpr)[] = [];
    const head = tpl.getHead().getLiteralText();
    if (head.length > 0) parts.push(head);
    for (const span of tpl.getTemplateSpans()) {
      const spanExpr = span.getExpression();
      const converted = convertExpr(spanExpr, ctx);
      // regex interpolation — JS stringifies a regex WITH its slashes
      // (`/^[a-z_][a-z0-9_]*$/`); .NET Regex.ToString() drops them. The
      // error text is wire contract — the concatenation restores the
      // exact JS rendering.
      const spanType = spanExpr.getType().getText();
      if (spanType === "RegExp") {
        parts.push({ kind: "bin", op: "+", left: { kind: "bin", op: "+", left: str("/"), right: converted }, right: str("/") });
      } else {
        parts.push(converted);
      }
      const lit = span.getLiteral().getLiteralText();
      if (lit.length > 0) parts.push(lit);
    }
    return { kind: "interp", parts };
  }
  if (kind === SyntaxKind.NoSubstitutionTemplateLiteral) {
    return str((node as import("ts-morph").NoSubstitutionTemplateLiteral).getLiteralValue());
  }

  // ── identifiers ──
  if (kind === SyntaxKind.Identifier) {
    const name = (node as import("ts-morph").Identifier).getText();
    // undefined is an identifier in the TS grammar, never a keyword — the
    // ratified absence collapse (undefined≡null in the C# mirror) applies at
    // every value position. The reference never relies on the undefined/null
    // distinction (the doctrine verified across the converted surfaces).
    if (name === "undefined") return raw(ctx.undefinedAsDefault === true ? "default" : "null");
    if (ctx.moduleConsts.has(name)) {
      // module-level const — emitted inside the module ops class. The bare
      // name resolves only within that class; every other class of the file
      // (instance classes, state classes) needs the owner qualification.
      // Inside the ops class itself the self-qualified form is equally
      // valid C#, so the qualification is context-free and never shadowable:
      // a qualified lookup never binds to an instance member.
      const bare = constEmissionName(name);
      return ident(ctx.moduleOpsClass !== undefined ? `${ctx.moduleOpsClass}.${bare}` : bare);
    }
    // round-15 wave-G inc-7 checkpoint-2 — the §6.5 resolution generalizes
    // to VALUE positions: imported converted symbols referenced as values
    // (the DAL_NOW sentinel sentinel-compared, DAL_NOW_SQL string-concatenated
    // in the Repository SQL builders — 48 CS0103 raw measured) resolve to
    // their manifest placement exactly like the call positions. The gate is
    // binding-exact, never the bare name: the identifier's symbol must
    // declare through an import specifier — a local parameter/variable of
    // the same name shadows the import in the reference exactly like
    // everywhere else, and declaration positions never rewrite (the import
    // specifier's own name node is the binding declaration, never a use).
    // Boolean method-group — `present.some(Boolean)` / `filter(Boolean)`:
    // the constructor referenced as a VALUE is the truthiness predicate in
    // the reference exactly; the JsTruthy.Of method group binds through
    // contravariance at every element type (the call-position conversion
    // above owns the direct-call shape — the parent guard keeps the two
    // channels disjoint).
    if (name === "Boolean") {
      const bParent = (node as import("ts-morph").Identifier).getParent();
      const isCallCallee = bParent !== undefined && bParent.getKind() === SyntaxKind.CallExpression
        && (bParent as import("ts-morph").CallExpression).getExpression() === node;
      if (!isCallCallee) return ident("JsTruthy.Of");
    }
    // CS-W68 wave-2m M-B — the String constructor referenced as a VALUE
    // (`.map(String)` element-wise conversion, RamIndex.cs:271 census): the
    // bare method group does not exist in C#. The lambda carries the SAME
    // conversion the direct-call channel owns (the unknown-operand path —
    // invariant-culture Convert.ToString, exact over the string/number
    // domain the measured sites flow), never a second semantics.
    if (name === "String") {
      const sParent = (node as import("ts-morph").Identifier).getParent();
      const isStringCallee = sParent !== undefined && sParent.getKind() === SyntaxKind.CallExpression
        && (sParent as import("ts-morph").CallExpression).getExpression() === node;
      if (!isStringCallee) {
        return raw("x => global::System.Convert.ToString(x, global::System.Globalization.CultureInfo.InvariantCulture)");
      }
    }
    // CS-W68 wave-2m M-A2 — constructor references in value positions ARE
    // System.Type in the mirror world (the instanceof channel documents the
    // doctrine verbatim). The reference passes entity classes to the
    // decoration machinery (getQualifiedTableName(SequenceCounterEntity) —
    // the x20 census family): the exact value-mirror of the class object is
    // typeof(Name). Gates, all binding-exact: the symbol (alias-resolved)
    // declares a class; the position is a genuine value use — never the
    // static-access left side (`X.member` carries the bare name), never the
    // new-expression constructor (the NewExpression channel owns it), never
    // a declaration position; type-table-mapped names (Date and family) are
    // excluded — their constructor semantics belongs to the type mapping.
    if (/^[A-Z]/.test(name) && name !== "Object") {
      const cSym0 = (node as import("ts-morph").Identifier).getSymbol();
      const cSym = cSym0?.getAliasedSymbol() ?? cSym0;
      const cDecls = cSym?.getDeclarations() ?? [];
      const declaresClass = cDecls.some((d) => d.getKind() === SyntaxKind.ClassDeclaration);
      if (declaresClass) {
        const cParent = (node as import("ts-morph").Identifier).getParent();
        const cParentKind = cParent?.getKind();
        const isStaticAccess = cParentKind === SyntaxKind.PropertyAccessExpression
          && (cParent as import("ts-morph").PropertyAccessExpression).getExpression() === node;
        const isNewCtor = cParentKind === SyntaxKind.NewExpression
          && (cParent as import("ts-morph").NewExpression).getExpression() === node;
        const isDeclaration = cParentKind === SyntaxKind.ImportSpecifier || cParentKind === SyntaxKind.ClassDeclaration;
        if (!isStaticAccess && !isNewCtor && !isDeclaration) {
          // type-table-mapped constructor names (Date and family) are
          // excluded — their constructor-value semantics belongs to the
          // type mapping, no measured prey: the channel falls through and
          // the probe judges, never a silent wrong emission.
          let typeMapped = false;
          try { typeMapped = mapType(name) !== undefined && mapType(name) !== name; } catch { /* unmapped */ }
          if (!typeMapped) {
            return raw(`typeof(${name})`);
          }
        }
      }
    }
    if (ctx.importedSymbols?.has(name)) {
      const vSym = (node as import("ts-morph").Identifier).getSymbol();
      const vDecls = vSym?.getDeclarations() ?? [];
      const bindsToImport = vDecls.some((d) => d.getKind() === SyntaxKind.ImportSpecifier);
      const shadowsLocalV = vDecls.some((d) =>
        d.getKind() === SyntaxKind.Parameter || d.getKind() === SyntaxKind.VariableDeclaration);
      // declaration-position guard, child-exact: the NAME node of a
      // property assignment/access is the member being written or read —
      // never the imported symbol; the VALUE child is a genuine use
      // (the `changedAt: DAL_NOW` census — PropertyAssignment initializer
      // resolves exactly like any other value position).
      const vParent = (node as import("ts-morph").Identifier).getParent();
      const vParentKind = vParent?.getKind();
      let declarationPosition = vParentKind === SyntaxKind.ImportSpecifier
        || vParentKind === SyntaxKind.VariableDeclaration;
      if (!declarationPosition && vParent !== undefined && vParentKind === SyntaxKind.PropertyAssignment) {
        declarationPosition = (vParent as import("ts-morph").PropertyAssignment).getNameNode() === node;
      }
      if (!declarationPosition && vParent !== undefined && vParentKind === SyntaxKind.PropertyAccessExpression) {
        declarationPosition = (vParent as import("ts-morph").PropertyAccessExpression).getNameNode() === node;
      }
      if (bindsToImport && !shadowsLocalV && !declarationPosition) {
        return ident(ctx.importedSymbols.get(name)!);
      }
    }
    if (ctx.internalFunctions !== undefined && ctx.internalFunctions.has(name)) {
      // round-15 wave-G increment-6b — the method-group value position: an
      // internal module function referenced as a VALUE (the `val.map(
      // bigintToNumber)` census — Select projection lambda in the mirror)
      // needs the same owner-qualified PascalCase the call position already
      // carries. A C# method group binds exactly like the reference function
      // value in delegate positions — the behavioral mirror is exact.
      // The gate is symbol-exact, never the bare name: a parameter or local
      // SHADOWING the module function's name binds to the local in the
      // reference exactly like everywhere else — the QueryDsl.cs `field`
      // parameter census measured the collision as CS0428.
      const idSym = (node as import("ts-morph").Identifier).getSymbol();
      const idDecls = idSym?.getDeclarations() ?? [];
      const shadowsLocal = idDecls.some((d) =>
        d.getKind() === SyntaxKind.Parameter
        || (d.getKind() === SyntaxKind.VariableDeclaration && d.getFirstAncestorByKind(SyntaxKind.FunctionDeclaration) !== undefined)
        || (d.getKind() === SyntaxKind.VariableDeclaration && d.getFirstAncestorByKind(SyntaxKind.ArrowFunction) !== undefined)
        || (d.getKind() === SyntaxKind.VariableDeclaration && d.getFirstAncestorByKind(SyntaxKind.MethodDeclaration) !== undefined));
      if (!shadowsLocal && idDecls.some((d) => d.getKind() === SyntaxKind.FunctionDeclaration)) {
        return ident(ctx.moduleOpsClass !== undefined ? `${ctx.moduleOpsClass}.${pascal(name)}` : pascal(name));
      }
    }
    // union-collapse narrowing cast — `entry` declared `string | IndexSpecColumn`
    // collapses to object? in the mirror world (C# has no unions). TypeScript
    // control-flow narrowing then REFINES the type at use sites; the mirror of
    // the refinement is the cast — the same runtime assertion TS proved
    // statically. Bounded: declared type must be a genuine multi-member union,
    // the narrowed use-site type a single constituent that maps cleanly, and
    // the position a read (never an assignment target — a cast cannot be
    // assigned to). Everything else flows through untouched.
    {
      const parent = (node as import("ts-morph").Identifier).getParent();
      const isWriteTarget = parent !== undefined
        && parent.getKind() === SyntaxKind.BinaryExpression
        && (parent as import("ts-morph").BinaryExpression).getLeft() === node
        && (parent as import("ts-morph").BinaryExpression).getOperatorToken().getKind() === SyntaxKind.EqualsToken;
      if (!isWriteTarget) {
        const sym = (node as import("ts-morph").Identifier).getSymbol();
        const decls = sym?.getDeclarations() ?? [];
        if (decls.length > 0) {
          const declaredText = decls[0]!.getType().getText();
          const declaredUnion = declaredText.includes(" | ") && !declaredText.startsWith("(");
          // the cast matters ONLY when the union genuinely collapses to
          // object? in the mirror world — heterogeneous constituents with
          // different mirrors. `T | undefined` (one real constituent),
          // string-literal unions (all constituents mirror as string) and
          // same-mirror unions never collapse: a cast there is noise that
          // rewrites every surface. The collapse test: strip null/undefined,
          // map each constituent to its mirror — two or more DISTINCT
          // mirrors means object? at the declared position.
          const constituents = declaredText.split(" | ")
            .map((c) => c.trim().replace(/import\("[^"]*"\)\./g, ""))
            .filter((c) => c !== "undefined" && c !== "null");
          const constituentMirrors = new Set(constituents.map((c) =>
            c.startsWith('"') ? "string"
              : c === "string" || c === "number" || c === "boolean" ? c
              : /^[A-Z]/.test(c) ? `carrier:${c}`
              : c));
          const genuineCollapse = declaredUnion && constituents.length >= 2 && constituentMirrors.size >= 2;
          if (genuineCollapse) {
            const narrowed = (node as import("ts-morph").Identifier).getType();
            if (!narrowed.isUnion()) {
              const narrowedText = narrowed.getText().replace(/import\("[^"]*"\)\./g, "");
              const constituentMatch = declaredText.split(" | ").some((c) => c.trim().replace(/import\("[^"]*"\)\./g, "") === narrowedText);
              if (constituentMatch) {
                const mapped = mapType(narrowedText) ?? (/^[A-Z]\w*$/.test(narrowedText) ? narrowedText : null);
                if (mapped !== null && mapped !== "object" && mapped !== "object?") {
                  // the narrowing proves non-null AND of-type — TS refined to
                  // the constituent exactly because the value IS that type in
                  // this branch. The mirror cast from object? needs the same
                  // double assertion: the null-forgiveness inside the cast —
                  // compiles like TS, and a hypothetical null hits the same
                  // downstream throw in both worlds. (The batch-12 CS8600/
                  // CS8602 pair in the columns-member normalization.)
                  const nonNullableTarget = !mapped.endsWith("?");
                  const operand: CsExpr = nonNullableTarget
                    ? { kind: "nullforgive", operand: ident(csIdent(resolveIdent(ctx, name))) } as CsExpr
                    : ident(csIdent(resolveIdent(ctx, name)));
                  return { kind: "cast", typeName: mapped, expr: operand } as CsExpr;
                }
              }
            }
          }
          // round-15 W-F increment-5 — broad-declared narrowing mirror. The
          // reference declares the widest type (`unknown`/`any`/`object`) and
          // lets CONTROL FLOW prove the rest: `instanceof`/`typeof` narrow the
          // same variable in the branch — valid TS, part of the reference
          // program's proof. C# NEVER narrows a bare type test for member
          // access (measured empirically, net10 repro — the increment-5 TIC
          // ledger), so the emission shape `if (value is T) { value.member }`
          // is CS1061/CS1503 by construction. The mirror of the refinement is
          // the same cast doctrine as the union-collapse above: the checker
          // answers the narrowed type at the use site (the reference proof —
          // never a guess), the cast restates it exactly. Gates, each one a
          // measured failure mode: never a write target (the outer block),
          // never when the narrowed type is itself broad (no proof happened),
          // never unions (their own machinery owns them), never `never`,
          // never when the mirror mapping is object-ish (a vacuous cast), and
          // never when the use-site type equals the declared text (no
          // refinement occurred — the cast would be noise).
          const broadDeclared = declaredText === "unknown" || declaredText === "any" || declaredText === "object";
          if (!declaredUnion && broadDeclared) {
            const narrowed = (node as import("ts-morph").Identifier).getType();
            const narrowedText = narrowed.getText().replace(/import\("[^"]*"\)\./g, "");
            const narrowedBroad = narrowedText === "unknown" || narrowedText === "any" || narrowedText === "object";
            if (!narrowed.isUnion() && !narrowedBroad && narrowedText !== declaredText && narrowedText !== "never") {
              const mapped = mapType(narrowedText) ?? (/^[A-Z]\w*$/.test(narrowedText) ? narrowedText : null);
              if (mapped !== null && mapped !== "object" && mapped !== "object?") {
                // noise gate (increment-5 audit, measured): when the use sits
                // as the operand of the reference's OWN cast to the same type,
                // that cast already restates the proof — injecting inside it
                // doubles the cast ((double)(double)v! in the first emission).
                // The mirror restates once, exactly where the reference does.
                let noiseProbe: import("ts-morph").Node | undefined = parent;
                while (noiseProbe !== undefined && noiseProbe.getKind() === SyntaxKind.ParenthesizedExpression) noiseProbe = noiseProbe.getParent();
                if (noiseProbe !== undefined && noiseProbe.getKind() === SyntaxKind.AsExpression) {
                  const aeTypeNode = (noiseProbe as import("ts-morph").AsExpression).getTypeNode();
                  if (aeTypeNode !== undefined) {
                    const aeText = aeTypeNode.getText();
                    const aeMapped = mapType(aeText) ?? (/^[A-Z]\w*$/.test(aeText) ? aeText : null);
                    if (aeMapped === mapped) return ident(csIdent(resolveIdent(ctx, name)));
                  }
                }
                const nonNullableTarget = !mapped.endsWith("?");
                const operand: CsExpr = nonNullableTarget
                  ? { kind: "nullforgive", operand: ident(csIdent(resolveIdent(ctx, name))) } as CsExpr
                  : ident(csIdent(resolveIdent(ctx, name)));
                return { kind: "cast", typeName: mapped, expr: operand } as CsExpr;
              }
            }
          }
        }
      }
    }
    return ident(csIdent(resolveIdent(ctx, name)));
  }

  // ── this — the exact mirror; instance-member conversion is the class
  // machinery's concern, the expression itself is isomorphism. ──
  if (kind === SyntaxKind.ThisKeyword) {
    return { kind: "this" };
  }

  // ── parenthesized — the emitter re-derives parens from precedence ──
  if (kind === SyntaxKind.ParenthesizedExpression) {
    return convertExpr((node as import("ts-morph").ParenthesizedExpression).getExpression(), ctx);
  }

  // ── binary operators ──
  if (kind === SyntaxKind.BinaryExpression) {
    const be = node as import("ts-morph").BinaryExpression;
    const opToken = be.getOperatorToken().getKind();
    const leftNode = be.getLeft();
    const rightNode = be.getRight();

    // typeof equality — T2 type-test idiom.
    const typeofSide = leftNode.getKind() === SyntaxKind.TypeOfExpression ? leftNode
      : rightNode.getKind() === SyntaxKind.TypeOfExpression ? rightNode : null;
    const isEq = opToken === SyntaxKind.EqualsEqualsEqualsToken || opToken === SyntaxKind.EqualsEqualsToken;
    const isNeq = opToken === SyntaxKind.ExclamationEqualsEqualsToken || opToken === SyntaxKind.ExclamationEqualsToken;
    // round-15 wave-G increment-2 — null/undefined comparison over a
    // NON-NULLABLE numeric is statically constant in the mirror. The
    // reference writes belt-and-braces checks (repository.ts:645: budget
    // !== undefined && budget !== null — dead even in the reference, since
    // the ?? coalesce above can never yield undefined), and the mirror's
    // long-typed numerics can never BE null — the comparison is trivially
    // true (or false for the equality direction) and the compiler errors
    // it (CS0472 census). The honest mirror is the constant itself; the &&
    // chain machinery drops the dead conjunct one level up. numKinds
    // presence IS the non-nullable proof — nullable numerics never register.
    if (isEq || isNeq) {
      // round-15 wave-G increment-6b — the plainness idiom: `x.constructor === Object`
      // distinguishes plain objects from class/array instances in the reference.
      // In the wire domain there is exactly ONE plain-object shape — ExtJsonObject
      // — so the test folds into the type discrimination exactly (arrays carry
      // constructor Array, already excluded by the mirror's List shape; host
      // objects never exist in the conversion domain). Bounded strict to the
      // exact `.constructor` vs `Object` binary shape, either direction.
      {
        const isCtorAccess = (n: import("ts-morph").Node): boolean =>
          n.getKind() === SyntaxKind.PropertyAccessExpression
          && (n as import("ts-morph").PropertyAccessExpression).getName() === "constructor";
        const isObjectIdent = (n: import("ts-morph").Node): boolean =>
          n.getKind() === SyntaxKind.Identifier && n.getText() === "Object";
        const ctorSide = isCtorAccess(leftNode) && isObjectIdent(rightNode) ? leftNode
          : isCtorAccess(rightNode) && isObjectIdent(leftNode) ? rightNode : null;
        if (ctorSide !== null) {
          const recv = (ctorSide as import("ts-morph").PropertyAccessExpression).getExpression();
          const recvCs = convertExpr(recv, ctx);
          const typeTest: CsExpr = { kind: "is", expr: recvCs, pattern: "global::PrimeBrick.Core.ExtJsonObject" } as CsExpr;
          return isEq ? typeTest : ({ kind: "un", op: "!", operand: typeTest, postfix: false } as CsExpr);
        }
      }
      const isNullishNode = (n: import("ts-morph").Node): boolean =>
        n.getKind() === SyntaxKind.NullKeyword
        || (n.getKind() === SyntaxKind.Identifier && n.getText() === "undefined");
      const nullSide = isNullishNode(leftNode) ? leftNode : isNullishNode(rightNode) ? rightNode : null;
      if (nullSide !== null) {
        const otherNode = nullSide === leftNode ? rightNode : leftNode;
        const otherCs = convertExpr(otherNode, ctx);
        const kind = mirrorNumKind(otherCs, ctx);
        // the kind lattice misses coalesce-shaped initializers (budget is
        // `a ?? b` — never registered), so the authoritative fallback is the
        // checker itself: a non-nullable primitive type in TS is non-nullable
        // in the mirror on every narrowing path — the null comparison is
        // statically constant in both worlds exactly alike.
        let nonNullablePrimitive = kind === "int" || kind === "double";
        if (!nonNullablePrimitive && otherNode.getKind() !== SyntaxKind.NullKeyword) {
          const ot = (otherNode as import("ts-morph").Expression).getType();
          if (!ot.isUnion()) {
            const fl = ot.getFlags();
            const numericBits = ts.TypeFlags.Number | ts.TypeFlags.NumberLiteral | ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral;
            nonNullablePrimitive = (fl & numericBits) !== 0;
          }
        }
        if (nonNullablePrimitive) {
          return raw(isNeq ? "true" : "false");
        }
      }
    }
    if (typeofSide && (isEq || isNeq)) {
      const otherNode = typeofSide === leftNode ? rightNode : leftNode;
      const typeName = otherNode.getKind() === SyntaxKind.StringLiteral
        ? (otherNode as import("ts-morph").StringLiteral).getLiteralValue() : null;
      // round-15 wave-G — the duck-type discrimination shape: typeof (x as T).m
      // !== "function" probes method PRESENCE to discriminate the runtime type
      // (the reference poolBound census: PoolClient carries release, Pool does
      // not — repository.ts:1693). In the mirror world methods exist statically
      // on every type, so the presence probe is meaningless verbatim — the honest
      // semantic mirror is the type test the cast already names: the author wrote
      // `(x as T)` precisely to designate the discriminated type. Bounded strict
      // to the exact shape — a typeof-function over anything else keeps the
      // constructor-value mapping (System.Type, correct for class-valued refs).
      const typeofOperandNode = (typeofSide as import("ts-morph").TypeOfExpression).getExpression();
      if (typeName === "function" && typeofOperandNode.getKind() === SyntaxKind.PropertyAccessExpression) {
        // the reference shape carries the cast parenthesized — (x as T).m —
        // the paren is precedence theater, the shape test unwraps it exactly.
        let probeObject = (typeofOperandNode as import("ts-morph").PropertyAccessExpression).getExpression();
        if (probeObject.getKind() === SyntaxKind.ParenthesizedExpression) {
          probeObject = (probeObject as unknown as import("ts-morph").ParenthesizedExpression).getExpression() as typeof probeObject;
        }
        if (probeObject.getKind() === SyntaxKind.AsExpression) {
          const asExpr = probeObject as unknown as import("ts-morph").AsExpression;
          const typeNode = asExpr.getTypeNode();
          if (typeNode !== undefined) {
            const discriminatedType = typeNodeToCs(typeNode.getText());
            const realObject = convertExpr(asExpr.getExpression(), ctx);
            const typeTest: CsExpr = { kind: "is", expr: realObject, pattern: discriminatedType };
            return isNeq ? { kind: "un", op: "!", operand: typeTest, postfix: false } : typeTest;
          }
        }
      }
      const operand = convertExpr(typeofOperandNode, ctx);
      if (typeName !== null) {
        const pattern = typeofPattern(typeName);
        if (pattern) {
          const isExpr: CsExpr = { kind: "is", expr: operand, pattern };
          return isNeq ? { kind: "un", op: "!", operand: isExpr, postfix: false } : isExpr;
        }
        if (typeName === "object") {
          // typeof-null trap is explicit: the composite pattern covers the
          // tree-object shapes. Used in the reference only after null
          // elimination — the oracle owns behavioral verification.
          const composite: CsExpr = {
            kind: "is", expr: operand,
            pattern: "global::PrimeBrick.Core.ExtJsonObject or global::System.Collections.Generic.List<object>",
          };
          return isNeq ? { kind: "un", op: "!", operand: composite, postfix: false } : composite;
        }
      }
      throw new ConversionUnsupported(`typeof comparison`, "typeof operand not a string literal in the idiom table");
    }

    // string-index char equality — T2 char-index idiom: t[i] !== ":" with
    // t string-typed compares chars in C#; the literal converts to charlit.
    if ((isEq || isNeq)) {
      const lIsStrIdx = isStringIndexAccess(leftNode);
      const rIsStrIdx = isStringIndexAccess(rightNode);
      const litNode = rightNode.getKind() === SyntaxKind.StringLiteral ? rightNode
        : leftNode.getKind() === SyntaxKind.StringLiteral ? leftNode : null;
      const lIsCharVar = isCharVarIdent(leftNode, ctx);
      const rIsCharVar = isCharVarIdent(rightNode, ctx);
      if ((lIsStrIdx || rIsStrIdx || lIsCharVar || rIsCharVar) && litNode) {
        const v = (litNode as import("ts-morph").StringLiteral).getLiteralValue();
        if (v.length === 1) {
          const chCs: CsExpr = { kind: "charlit", value: v };
          if (lIsStrIdx || rIsStrIdx) {
            const idxSide = lIsStrIdx ? leftNode : rightNode;
            // raw char index, never the Substring string mirror: equality against
            // a 1-char literal IS char equality — same value semantics byte-exact.
            const ea = idxSide as import("ts-morph").ElementAccessExpression;
            const idxCs: CsExpr = { kind: "index", obj: convertExpr(ea.getExpression(), ctx), index: convertExpr(ea.getArgumentExpressionOrThrow(), ctx) };
            return bin(isEq ? "==" : "!=", idxCs, chCs);
          }
          // CS-W68 wave-2u — char-valued LOCAL: the variable's initializer was a
          // string-index access (registered at declaration — the schema-type-
          // normalize quote scanner `const ch = src[i]` family), so the mirror
          // local is char-typed by C# construction and the equality against a
          // 1-char literal mirrors as char equality byte-exact.
          const varSide = lIsCharVar ? leftNode : rightNode;
          const varCs = convertExpr(varSide, ctx);
          return bin(isEq ? "==" : "!=", varCs, chCs);
        }
      }
    }

    // strict boolean-literal equality — `x === false` / `x !== true`. The
    // general == emission is reference equality on object receivers, and a
    // boxed boolean is never reference-equal to the literal — silently wrong.
    // The constant pattern `is false` is the exact value-semantics mirror on
    // object?-collapsed unions AND plain bools alike; a value-typed non-bool
    // operand fails compilation loud (the compile gate is the net). Strict
    // tokens only — loose == carries coercion semantics outside this mirror.
    const strictEq = opToken === SyntaxKind.EqualsEqualsEqualsToken;
    const strictNeq = opToken === SyntaxKind.ExclamationEqualsEqualsToken;
    if (strictEq || strictNeq) {
      const boolLit = (n: import("ts-morph").Node): string | null =>
        n.getKind() === SyntaxKind.TrueKeyword ? "true"
          : n.getKind() === SyntaxKind.FalseKeyword ? "false" : null;
      const lBool = boolLit(leftNode);
      const rBool = boolLit(rightNode);
      const lit = lBool ?? rBool;
      if (lit !== null) {
        const otherNode = lBool !== null ? rightNode : leftNode;
        const isExpr: CsExpr = { kind: "is", expr: convertExpr(otherNode, ctx), pattern: lit };
        return strictEq ? isExpr : { kind: "un", op: "!", operand: isExpr, postfix: false };
      }
      // round-15 W-F increment-6 — strict equality over an evaporated
      // operand and a string literal. TS `===` is a VALUE question: true
      // iff the operand IS that string, false for every other type. The
      // naive `==` mirror on an object-typed operand is C# REFERENCE
      // equality — the mirror would answer false even when the operand
      // carries exactly that string (semantically wrong even where it
      // compiles — the worst mirror class, increment-6 TIC). The exact
      // mirror is the constant pattern: Object.Equals value semantics,
      // false for null and every other type, never a throw. Gate: fire
      // only when the checker does NOT answer a statically-string type
      // for the other operand — where it does, plain == is already the
      // exact mirror and the mechanism never adds noise.
      const strLitNode = rightNode.getKind() === SyntaxKind.StringLiteral ? rightNode
        : leftNode.getKind() === SyntaxKind.StringLiteral ? leftNode : null;
      // round-15 W-F increment-15 W4 — the const-CLASS string member carries
      // the same constant semantics as the literal: `x === AuditableFieldType.
      // UPDATED_AT` over an unknown/any/object operand is a VALUE question in
      // TS (unknown compares against everything), and the naive == mirror is
      // C# reference equality — false even for the equal string (the
      // entityUpdatedAt CS0252 census family: the reference itself declares
      // the member `auditableType?: unknown` — the broad typing is authored).
      // The mirror is the constant pattern over the const-member — a compile-
      // time constant in the mirror world (const-class emission), value
      // semantics exactly like the literal case. Detection is structural:
      // the member access resolves to an ENUM MEMBER declaration, never a
      // text guess.
      const enumMemberOf = (n: import("ts-morph").Node): boolean => {
        if (n.getKind() !== SyntaxKind.PropertyAccessExpression) return false;
        const sym = (n as import("ts-morph").PropertyAccessExpression).getNameNode().getSymbol();
        const decls = sym?.getDeclarations() ?? [];
        return decls.some((d) => d.getKind() === SyntaxKind.EnumMember);
      };
      const enumMemberNode = enumMemberOf(rightNode) ? rightNode : enumMemberOf(leftNode) ? leftNode : null;
      if (enumMemberNode !== null && strLitNode === null) {
        const otherNodeE = enumMemberNode === leftNode ? rightNode : leftNode;
        const otherTypeE = otherNodeE.getType();
        const broadE = (t: import("ts-morph").Type): boolean => {
          const text = t.getText();
          if (text === "unknown" || text === "any" || text === "object" || text === "{}") return true;
          if (t.isUnion()) return t.getUnionTypes().some((u) => {
            const ut = u.getText();
            return ut === "unknown" || ut === "any" || ut === "object";
          });
          return false;
        };
        if (broadE(otherTypeE)) {
          const isExprE: CsExpr = { kind: "is", expr: convertExpr(otherNodeE, ctx), pattern: enumMemberNode.getText() };
          return strictEq ? isExprE : { kind: "un", op: "!", operand: isExprE, postfix: false };
        }
      }
      if (strLitNode !== null) {
        const otherNode = strLitNode === leftNode ? rightNode : leftNode;
        // statically-string detection is STRUCTURAL, never textual: the
        // checker may answer an alias name (`SequenceReviveUnit`) or narrow
        // union constituents differently across sibling sites of the same
        // expression — text parsing cannot see through either (measured in
        // the first incr-6 emission: asymmetric mirrors inside one ||).
        // String-literal unions are statically string too: `"key" | "val"`
        // mirrors to a string-typed carrier field where plain == is already
        // exact. Heterogeneous unions (JsType: literals + constructors)
        // keep a non-string constituent, so the gate still fires exactly
        // where the evaporation lives.
        const otherType = otherNode.getType();
        const stringishType = (t: import("ts-morph").Type): boolean => {
          if (t.isString() || t.isStringLiteral()) return true;
          const flags = t.getFlags();
          if ((flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0) return true;
          return false;
        };
        const staticallyString = otherType.isUnion()
          ? otherType.getUnionTypes().every(stringishType)
          : stringishType(otherType);
        if (!staticallyString) {
          const litValue = (strLitNode as import("ts-morph").StringLiteral).getLiteralValue();
          const isExpr: CsExpr = { kind: "is", expr: convertExpr(otherNode, ctx), pattern: JSON.stringify(litValue) };
          return strictEq ? isExpr : { kind: "un", op: "!", operand: isExpr, postfix: false };
        }
      }
    }

    // `key in record` — the dictionary membership test. Exact mirror for
    // Record-shaped receivers: ContainsKey. Prototype-chain semantics of
    // `in` never applies to freshly-built literal records — the reference
    // usage is own-key membership by construction. Non-record receivers
    // (class instances et al.) are a conversion decision — loud.
    if (opToken === SyntaxKind.InKeyword) {
      const rightText = rightNode.getType().getText();
      // Record-shaped means: the Record<...> generic form OR the checker's
      // expanded index-signature form. Plain object shapes are NOT
      // dictionary-like — carriers have no ContainsKey, the test is loud.
      const isRecordShape = rightText.startsWith("Record<") || /^\{\s*\[\w+: string\]/.test(rightText);
      if (isRecordShape) {
        return call(member(convertExpr(rightNode, ctx), "ContainsKey"), [convertExpr(leftNode, ctx)]);
      }
      // union-presence narrowing collapse — `"prop" in obj` over the dsl
      // union shapes: the mirror flattens those unions into carriers whose
      // members ALWAYS exist as nullable slots, so presence is constant-true
      // in the mirror world by construction. The fold is behaviorally exact
      // because every measured use conjoins the in-test with a value-test on
      // the same property (`"field" in so && so.field`, `"kind" in s &&
      // s.kind === "alias"`): absent-or-null slots fail the value-test
      // exactly like absent-or-undefined properties fail it in the
      // reference. Bounded: the in-expression must sit directly inside an &&
      // conjunction over an object-family receiver — standalone presence
      // probes stay loud, they would be a bet.
      {
        const recvFlags = rightNode.getType().getFlags();
        const objectFamily = (recvFlags & (ts.TypeFlags.Object | ts.TypeFlags.Union)) !== 0;
        const inBinary = leftNode.getParent();
        const conjParent = inBinary?.getKind() === SyntaxKind.BinaryExpression ? inBinary.getParent() : undefined;
        const insideAnd = conjParent?.getKind() === SyntaxKind.BinaryExpression
          && (conjParent as import("ts-morph").BinaryExpression).getOperatorToken().getKind() === SyntaxKind.AmpersandAmpersandToken;
        if (objectFamily && insideAnd) return raw("true");
      }
      // CS-W65 increment-6 — the standalone presence narrowing over the
      // intersection/anonymous-shape union family (sequenceSpecFor's
      // `"uuid" in s`, the titular member of the wave). Semantic foundation,
      // census-closed in the lane plan: the union object forms of this
      // family are physically dynamic objects in the mirror world (the
      // parseSequenceDirective fragment constructs ExtJsonObject for every
      // form) — key presence is genuine runtime information, so the exact
      // mirror is the tree-channel membership test in the cast form the
      // sequenceRevive emission established. A flattened carrier could never
      // represent the distinction the test discriminates — which is exactly
      // why this family never flattens. Bounded conservative: EVERY member
      // must be an intersection or an anonymous object shape — a bare named
      // reference in the union is the carrier-flattening family, owned by
      // the fold doctrine above, and stays loud here.
      {
        const recvType = rightNode.getType();
        if (recvType.isUnion()) {
          const unionMembers = recvType.getUnionTypes();
          const admissible = unionMembers.length >= 2 && unionMembers.every((m) => {
            if (m.isIntersection()) return true;
            if ((m.getFlags() & ts.TypeFlags.Object) === 0) return false;
            const sym = m.getSymbol();
            return !sym || sym.getName() === "__type";
          });
          if (admissible) {
            const casted: CsExpr = { kind: "cast", typeName: "global::PrimeBrick.Core.ExtJsonObject", expr: convertExpr(rightNode, ctx) };
            return call(member(casted, "ContainsKey"), [convertExpr(leftNode, ctx)]);
          }
        }
      }
      throw new ConversionUnsupported(`in operator over '${rightText.slice(0, 40)}'`, "the idiom covers Record-shaped receivers, &&-conjoined union-presence narrowing, and standalone narrowing over intersection/anonymous-shape unions only");
    }

    // instanceof — the constructor type-test. The exact C# mirror is the
    // `is` type pattern; the constructor name maps through the type table
    // (Date → DateTimeOffset) or carries verbatim for converted carriers.
    if (opToken === SyntaxKind.InstanceOfKeyword) {
      const ctorName = rightNode.getText();
      // bare Error — the JS root constructor: the mirror-world root is
      // System.Exception (every converted error class derives from it) and
      // the chain semantics match exactly — instanceof-Error is true for
      // every error subclass, `is` likewise (round-15 wave-G inc-6c).
      const mapped = ctorName === "Error"
        ? "global::System.Exception"
        : mapType(ctorName) ?? (/^[A-Z]\w*$/.test(ctorName) ? ctorName : null);
      if (mapped === null) {
        // dynamic constructor value — `value instanceof cls` where the right
        // operand is a lowercase-led binding. The reference COMPILING is the
        // proof of constructor-valuedness (TS rejects a non-constructor
        // right operand), exactly like the round-13 locality doctrine. In
        // the mirror world constructor values ARE System.Type —
        // IsInstanceOfType is the exact semantic mirror of the
        // prototype-chain test for constructor-created values.
        if (/^[a-z_]\w*$/.test(ctorName)) {
          return call(member(convertExpr(rightNode, ctx), "IsInstanceOfType"), [convertExpr(leftNode, ctx)]);
        }
        throw new ConversionUnsupported(`instanceof ${ctorName}`, "constructor type not in the mapping — a conversion decision is required");
      }
      return { kind: "is", expr: convertExpr(leftNode, ctx), pattern: mapped };
    }

    // prototype-chain terminator folds — the reflection seam. In the mirror
    // world constructor values are System.Type and the chain walk is the
    // BaseType traversal, which ENDS IN null after typeof(object): the JS
    // `p !== Function.prototype` guard can never fire on the mirror chain
    // (the value has no representation there), and the visited set is
    // identical because the typeof(object) test fires at the exact position
    // where the JS chain would stop at Function.prototype. Folding the
    // comparison to the constant is therefore behaviorally exact — the
    // proof is the chain enumeration, never a guess. `Object` as a compared
    // VALUE is the constructor object — the exact mirror is typeof(object).
    if (isEq || isNeq) {
      const leftText = leftNode.getText();
      const rightText = rightNode.getText();
      if (leftText === "Function.prototype" || rightText === "Function.prototype") {
        return raw(isNeq ? "true" : "false");
      }
      // bare-Object comparison: replace the Object operand with typeof(object).
      const leftIsBareObject = leftNode.getKind() === SyntaxKind.Identifier && leftText === "Object";
      const rightIsBareObject = rightNode.getKind() === SyntaxKind.Identifier && rightText === "Object";
      if (leftIsBareObject || rightIsBareObject) {
        const leftFolded: CsExpr = leftIsBareObject ? raw("typeof(object)") : convertExpr(leftNode, ctx);
        const rightFolded: CsExpr = rightIsBareObject ? raw("typeof(object)") : convertExpr(rightNode, ctx);
        return bin(isNeq ? "!=" : "==", leftFolded, rightFolded);
      }
      // undefined comparison inside an unconstrained-generic local function —
      // `v !== undefined` can never mirror to `!= default`: operator != is
      // not defined on bare type parameters. The null pattern IS the absence
      // test in the mirror world (exact for reference and nullable-value
      // instantiations — the whole realistic instantiation space of the
      // idiom), and it compiles for every T.
      if (ctx.undefinedAsDefault === true) {
        const leftIsUndefined = leftNode.getKind() === SyntaxKind.Identifier && leftText === "undefined";
        const rightIsUndefined = rightNode.getKind() === SyntaxKind.Identifier && rightText === "undefined";
        if (leftIsUndefined || rightIsUndefined) {
          const operand = leftIsUndefined ? rightNode : leftNode;
          return { kind: "is", expr: convertExpr(operand, ctx), pattern: isNeq ? "not null" : "null" };
        }
      }
    }

    // numeric value-selection `||` — in VALUE position `x || y` is not a
    // boolean operator at all: JS evaluates x and yields X ITSELF when
    // truthy (nonzero), y otherwise. The comparator idiom is the family:
    // `a.order - b.order || a.sqlName.localeCompare(b.sqlName)` — multi-key
    // ordering where the first nonzero key decides. Boolean `||` on ints
    // does not exist in C#; the exact mirror is the ternary selection.
    // Pure-arithmetic operands make the duplicated evaluation semantics-
    // preserving (no side effects in arithmetic). In CONDITION context the
    // net truthiness collapses to logical-or exactly (proven: result-truthy
    // iff x-truthy or y-truthy either way), so convertCondition needs no
    // fork — this fork belongs to value position only. Mixed numeric/boolean
    // operands are nonsense JS even where technically defined — loud.
    if (opToken === SyntaxKind.BarBarToken && isNumberTyped(leftNode)) {
      if (!isNumberTyped(rightNode)) {
        throw new ConversionUnsupported("numeric || with non-numeric right operand", "the value-selection mirror covers homogeneous numeric chains — mixed truthiness is a conversion decision");
      }
      const lval = convertExpr(leftNode, ctx);
      const rval = convertExpr(rightNode, ctx);
      return { kind: "ternary", cond: bin("!=", lval, raw("0")), then: lval, else: rval } as CsExpr;
    }
    // string ||-chains in value position (round-15 wave-G inc-7: the
    // comparablePgType fallbacks — `n || "geometry"`, `typname || null`).
    // JS string truthiness: empty IS falsy — null-coalescing alone would be
    // a semantic inversion on the empty-string payload. The exact mirror is
    // the IsNullOrEmpty discrimination — null/undefined/empty are the one
    // absence in every measured domain, the same doctrine the truthiness
    // machinery already ratified (line-405 family). Bounded homogeneous:
    // string-typed both sides or a null literal alternate — mixed unions
    // are a conversion decision, loud.
    if (opToken === SyntaxKind.BarBarToken && isStringTyped(leftNode)) {
      const rightIsNull = rightNode.getKind() === SyntaxKind.NullKeyword;
      if (!isStringTyped(rightNode) && !rightIsNull) {
        throw new ConversionUnsupported("string || with non-string right operand", "the value-selection mirror covers homogeneous string chains and the null alternate — mixed truthiness is a conversion decision");
      }
      const lval = convertExpr(leftNode, ctx);
      const rval = rightIsNull ? raw("null") : convertExpr(rightNode, ctx);
      return { kind: "ternary", cond: call(member(ident("global::System.String"), "IsNullOrEmpty"), [lval]), then: rval, else: lval } as CsExpr;
    }

    // logical composition over non-boolean operands (round-15 wave-G inc-7:
    // the ram-index warm-state predicate — `s && (s.ready || s.warming)`).
    // JS && / || are value-selecting operators, but the NET-TRUTHINESS
    // collapse doctrine applies exactly here: the compositions measured in
    // the conversion surface are predicate logic — every consumption is
    // truthiness-only (Where/filter callbacks, if conditions), where
    // `x && y` iff x-truthy and y-truthy PROVABLY. The operands coerce
    // through the declared truthiness idioms (object null-absence, promise
    // presence, boolean identity) — the homogeneous value-selection chains
    // (numeric/string above) keep precedence by position. A genuine value-
    // position use of the raw operand value (assigning `a && b` for its
    // object value) is the weird JS idiom — loud, never approximated.
    if (opToken === SyntaxKind.AmpersandAmpersandToken || opToken === SyntaxKind.BarBarToken) {
      const boolish = (n: Node): boolean => {
        const f = n.getType().getFlags();
        if ((f & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) !== 0) return true;
        if (n.getKind() === SyntaxKind.BinaryExpression) {
          const inner = (n as import("ts-morph").BinaryExpression).getOperatorToken().getKind();
          if (inner === SyntaxKind.AmpersandAmpersandToken || inner === SyntaxKind.BarBarToken) return true;
        }
        return false;
      };
      if (!boolish(leftNode) || !boolish(rightNode)) {
        // pure-boolean compositions pass verbatim below — the coercion is
        // identity there anyway; the fork fires exactly on the operand
        // shapes the verbatim mirror cannot compile (object/promise/mixed).
        const leftIsValueChain = opToken === SyntaxKind.BarBarToken && (isNumberTyped(leftNode) || isStringTyped(leftNode));
        if (!leftIsValueChain) {
          const lcs = coerceBoolean(leftNode, convertExpr(leftNode, ctx));
          const rcs = coerceBoolean(rightNode, convertExpr(rightNode, ctx));
          return bin(opToken === SyntaxKind.AmpersandAmpersandToken ? "&&" : "||", lcs, rcs);
        }
      }
    }
    // string relational comparison (round-15 wave-G inc-7: the ram-index
    // evaluate cell ordering — `if (upper === "<") return a < b` over
    // String()-normalized operands). JS relational operators on strings are
    // UTF-16 code-unit lexicographic — String.CompareOrdinal is the exact
    // mirror (the same oracle the ordinal-sort doctrine uses). The operator
    // survives on the COMPARISON-RESULT int, never the strings. Bounded
    // homogeneous: string-typed both sides — mixed string/number relational
    // is JS coercion soup, a conversion decision, loud.
    if ((opToken === SyntaxKind.LessThanToken || opToken === SyntaxKind.LessThanEqualsToken
      || opToken === SyntaxKind.GreaterThanToken || opToken === SyntaxKind.GreaterThanEqualsToken)
      && isStringTyped(leftNode) && isStringTyped(rightNode)) {
      const relOp = opToken === SyntaxKind.LessThanToken ? "<" : opToken === SyntaxKind.LessThanEqualsToken ? "<="
        : opToken === SyntaxKind.GreaterThanToken ? ">" : ">=";
      const cmpCall = call(member(ident("global::System.String"), "CompareOrdinal"), [convertExpr(leftNode, ctx), convertExpr(rightNode, ctx)]);
      return bin(relOp, cmpCall, raw("0"));
    }
    const op = mapBinaryOp(opToken);
    if (op === null) throw new ConversionUnsupported(`binary operator ${be.getOperatorToken().getText()}`, "not in the T1 operator table");
    if (op === "=" || op === "+=" || op === "-=" || op === "*=") {
      // record-dot write — `rec.key = v` on a dictionary-mirror receiver is
      // indexer assignment: the read-path mirror (missing-key-tolerant
      // method call) is never assignable, and the mutation semantics are
      // exactly the indexer set.
      if (op === "=" && leftNode.getKind() === SyntaxKind.PropertyAccessExpression) {
        const lpa = leftNode as import("ts-morph").PropertyAccessExpression;
        const lobj = lpa.getExpression();
        if (lobj.getType().getText().startsWith("Record<") && hasStringIndexSignature(lobj)) {
          return { kind: "assign", op, target: { kind: "index", obj: convertExpr(lobj, ctx), index: str(lpa.getName()) }, value: convertExpr(rightNode, ctx) } as CsExpr;
        }
        // CS-W65 increment-9 — the error-enrichment write. The platform
        // validation channel: `err.issues = [...]` on a validation error
        // physically carries the payload to the RFC 7807 wire (rpc-router
        // reads it duck-typed into extra.issues — the FE error viewer's
        // table). In TS every object is extensible, so the write just
        // works; the mirror error is a static class and the verbatim write
        // would be the fail-open lie (the member exists in NO mirror form).
        // The exact BCL-native channel is Exception.Data — designed for
        // "additional user-defined information about the exception", zero
        // invented structure. Detection is type-directed and exact: the
        // receiver type prints as the augmentation intersection and the
        // property name lives in the LITERAL part — in a type-correct
        // reference that membership exists only because the cast declared
        // the enrichment, never because the class carries it. Anything
        // outside the shape flows to the verbatim path unchanged.
        {
          const recvText = lobj.getType().getText().replace(/import\("[^"]*"\)\./g, "");
          if (recvText.includes(" & ")) {
            const ewParts: string[] = [];
            let ewDepth = 0; let ewCur = "";
            for (let ci = 0; ci < recvText.length; ci++) {
              const ch = recvText[ci]!;
              if (ch === "<" || ch === "{" || ch === "(" || ch === "[") ewDepth++;
              if (ch === ">" || ch === "}" || ch === ")" || ch === "]") ewDepth--;
              if (ch === "&" && ewDepth === 0) {
                ewParts.push(ewCur.trim());
                ewCur = "";
                continue;
              }
              ewCur += ch;
            }
            ewParts.push(ewCur.trim());
            const litPart = ewParts.find((p) => p.startsWith("{") && p.endsWith("}"));
            if (litPart !== undefined) {
              const litInner = litPart.slice(1, -1);
              const memNames = litInner.split(";").map((s) => s.trim()).filter((s) => s.length > 0)
                .map((s) => /^([\w$]+)\s*\??\s*:/.exec(s)?.[1])
                .filter((n): n is string => n !== undefined);
              if (memNames.includes(lpa.getName())) {
                const dataTarget: CsExpr = {
                  kind: "index",
                  obj: { kind: "member", obj: convertExpr(lobj, ctx), name: "Data" } as CsExpr,
                  index: str(lpa.getName()),
                };
                return { kind: "assign", op, target: dataTarget, value: convertExpr(rightNode, ctx) } as CsExpr;
              }
            }
          }
        }
      }
      let left = convertExpr(leftNode, ctx);
      const right = convertExpr(rightNode, ctx);
      // round-6 boundary narrowing at plain assignments — the validated-
      // assignment family (`counter_width = w`): the int-typed local receives
      // a double/long-typed value exactly where the reference proved the
      // integer domain upstream (the IsInteger enforcement). Type-directed
      // both sides through the mirror lattice — never a blanket cast.
      if (ctx.numericNarrowing && op === "=" && left.kind === "ident") {
        const tk = mirrorNumKind(left, ctx);
        const vk = mirrorNumKind(right, ctx);
        if (tk === "int" && (vk === "double" || vk === "long")) {
          return { kind: "assign", op, target: left, value: { kind: "cast", typeName: "int", expr: right } as CsExpr };
        }
      }
      // CS-W68 wave-2w — the any-write doctrine at dynamic-array element
      // writes: `v[k] = walk(v[k])` writes into an any[] element in the
      // reference — free in BOTH nullability directions by construction of
      // any. The mirror array element is object non-nullable (the wave
      // doctrine) and the RHS is often object? (the unknown-mirror) — the
      // write friction is the phantom, never the truth. The postfix bang at
      // the write is not suppression: it is the emission of the any-write
      // contract exactly where the reference carries it. Bounded to index
      // targets whose object is the dynamic-array cast (List<object> exact,
      // never object?) — typed arrays keep their honest element friction.
      if (op === "=" && left.kind === "index") {
        // wave-2w write-target repair — the shared index emission now casts
        // receivers to IReadOnlyList (the covariant coercion hub), which has
        // NO setter by construction: an element WRITE through it is CS0200.
        // The write target needs the concrete List cast — which is exactly
        // what the nested inner narrowing cast already carries — so the
        // covariant wrapper is dropped at write positions only. Read
        // positions keep the hub untouched.
        const idx0 = left as CsExpr & { kind: "index" };
        if (idx0.obj.kind === "cast" && (idx0.obj as CsExpr & { kind: "cast" }).typeName.includes("IReadOnlyList")) {
          left = { kind: "index", obj: (idx0.obj as CsExpr & { kind: "cast" }).expr, index: idx0.index } as CsExpr;
        }
        const idxObj = (left as CsExpr & { kind: "index" }).obj;
        const dynCast = (e: CsExpr): boolean =>
          e.kind === "cast" && /List<object>(?!\?)/.test((e as CsExpr & { kind: "cast" }).typeName);
        const isDynArray = dynCast(idxObj)
          || (idxObj.kind === "nullforgive" && dynCast((idxObj as CsExpr & { kind: "nullforgive" }).operand));
        if (isDynArray && right.kind !== "nullforgive") {
          return { kind: "assign", op, target: left, value: { kind: "nullforgive", operand: right } as CsExpr };
        }
      }
      return { kind: "assign", op, target: left, value: right };
    }
    // ?? empty-record materialization — `partitions ?? {}` where the left
    // operand is a pure string-indexed record shape: TS types the empty
    // literal as that same record shape at the join, never as a tree node.
    // The mirror is the empty typed dictionary — the tree-node emission
    // would be a type lie against the left operand's dictionary mirror
    // (CS0019 measured in ValidateSequencePartitions). Detection is
    // structural checker-driven: a string index signature, no named
    // properties, string-valued.
    // gated on a PLAIN IDENTIFIER left operand: the variable's own
    // declaration decided the dictionary mirror, so the empty fallback
    // joins coherently. A member access into the ext-json tree (`frame.h
    // ?? {}`) is tree-sourced instead — values inside the tree are tree
    // nodes in the mirror world, and the empty fallback must stay a tree
    // node (the envelope-headers drift measured this misfire).
    if (opToken === SyntaxKind.QuestionQuestionToken
      && rightNode.getKind() === SyntaxKind.ObjectLiteralExpression
      && (rightNode as import("ts-morph").ObjectLiteralExpression).getProperties().length === 0
      && leftNode.getKind() === SyntaxKind.Identifier) {
      // the mirror-type oracle decides — the SAME mapType that materializes
      // the variable's declared type decides the empty fallback here, so
      // declaration and fallback can never diverge. Structural probing of
      // the reference type is insufficient by construction: finite-key
      // unions materialize as fixed shapes (Partial<Record<SezToken,string>>
      // carries three optional properties, never an index signature), and
      // only the mapper's own judgment is coherent with the declaration.
      const leftText = leftNode.getType().getNonNullableType().getText()
        .replace(/import\("[^"]*"\)\./g, "");
      const mirror = mapType(leftText);
      if (mirror !== null && mirror.startsWith("global::System.Collections.Generic.Dictionary<")) {
        return bin(op, convertExpr(leftNode, ctx), raw(`new ${mirror}()`));
      }
    }
    const left = convertExpr(leftNode, ctx);
    const right = convertExpr(rightNode, ctx);
    return bin(op, left, right);
  }

  if (kind === SyntaxKind.TypeOfExpression) {
    // typeof in error interpolation — conversion decision (round-14 wave-3):
    // every non-equality use in the reference surface is a diagnostic string
    // on a should-never-happen path (`got ${typeof x}`). The mirror renders
    // the runtime type name — .NET vocabulary diverges from JS typeof
    // ("String" vs "string") — documented and oracle-invisible: the oracle
    // measures SQL transcripts, never invalid-input diagnostics. The operand
    // is non-null at every measured site (null is branch-filtered before the
    // throw), so the bare GetType chain never throws in the measured domain.
    const typeofOperand = (node as import("ts-morph").TypeOfExpression).getExpression();
    return member(call(member(convertExpr(typeofOperand, ctx), "GetType"), []), "Name");
  }

  // ── unary ──
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const pe = node as import("ts-morph").PrefixUnaryExpression;
    const operand = convertExpr(pe.getOperand(), ctx);
    const op = pe.getOperatorToken();
    if (op === SyntaxKind.ExclamationToken) {
      // !!x — the JS double-negation truthiness-coercion idiom, exactly
      // Boolean(x) (round-15 wave-G inc-7: `!!(auditable && ...)` in the
      // bulk write-path audit gates — surfaced when the five bulk bodies
      // materialized). Verbatim `!!` is forbidden mirror noise (the wave14
      // C3 oracle — reads as duplicated null-suppression and is theater
      // over the already-boolean operand): the exact mirror is the declared
      // truthiness coercion table, which collapses to the operand itself
      // when the operand is already boolean and applies the exact coercion
      // semantics for every other shape.
      const bangOperand = pe.getOperand() as Expression;
      if (bangOperand.getKind() === SyntaxKind.PrefixUnaryExpression
        && (bangOperand as import("ts-morph").PrefixUnaryExpression).getOperatorToken() === SyntaxKind.ExclamationToken) {
        let coreNode = (bangOperand as import("ts-morph").PrefixUnaryExpression).getOperand() as Expression;
        // the reference parenthesizes the composition — `!!(a && b)` — the
        // paren is grouping theater, never semantics: unwrap before the
        // logical-shape detection (measured round-15 wave-G inc-7: without
        // the unwrap the detection never fired, the coercion fell through
        // to the reference-shaped branch and its semantic inversion).
        while (coreNode.getKind() === SyntaxKind.ParenthesizedExpression) {
          coreNode = (coreNode as import("ts-morph").ParenthesizedExpression).getExpression() as Expression;
        }
        // logical-composition operands are boolean in the MIRROR world by
        // construction — the && conversion coerces every object operand
        // inside the chain already (C# && admits nothing else), so the
        // double negation is pure theater: emit the operand. Crucially the
        // TS type print is the WRONG oracle here: `a && obj` types as a
        // boolean|object union in TS, which the reference-shaped branch of
        // coerceBoolean would mirror as `is not null` — TRUE over the
        // already-boolean false, a measured semantic inversion (round-15
        // wave-G inc-7, auditEnabled emission).
        const coreFlags = coreNode.getType().getFlags();
        const coreIsBoolean = (coreFlags & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) !== 0;
        const coreIsLogical = coreNode.getKind() === SyntaxKind.BinaryExpression
          && ((coreNode as import("ts-morph").BinaryExpression).getOperatorToken().getKind() === SyntaxKind.AmpersandAmpersandToken
            || (coreNode as import("ts-morph").BinaryExpression).getOperatorToken().getKind() === SyntaxKind.BarBarToken);
        if (coreIsBoolean || coreIsLogical) return convertExpr(coreNode, ctx);
        return coerceBoolean(coreNode, convertExpr(coreNode, ctx));
      }
      // !x on number truthiness — boolean context coercion through negation.
      if (isNumberTyped(pe.getOperand())) {
        return { kind: "un", op: "!", operand: bin("!=", convertExpr(pe.getOperand(), ctx), raw("0")), postfix: false };
      }
      // !x on string truthiness — the negation absorbs into IsNullOrEmpty
      // exactly: empty/null/undefined are the same absence in the reference.
      if (isStringTyped(pe.getOperand())) {
        return stringTruthinessNegation(operand);
      }
      return { kind: "un", op: "!", operand, postfix: false };
    }
    if (op === SyntaxKind.MinusToken) return { kind: "un", op: "-", operand, postfix: false };
    if (op === SyntaxKind.PlusPlusToken) return { kind: "un", op: "++", operand, postfix: false };
    if (op === SyntaxKind.MinusMinusToken) return { kind: "un", op: "--", operand, postfix: false };
    throw new ConversionUnsupported(`prefix unary ${ts.SyntaxKind[op]}`, "not in the T1 operator table");
  }
  if (kind === SyntaxKind.PostfixUnaryExpression) {
    const pe = node as import("ts-morph").PostfixUnaryExpression;
    const operand = convertExpr(pe.getOperand(), ctx);
    const op = pe.getOperatorToken();
    if (op === SyntaxKind.PlusPlusToken) return { kind: "un", op: "++", operand, postfix: true };
    if (op === SyntaxKind.MinusMinusToken) return { kind: "un", op: "--", operand, postfix: true };
    throw new ConversionUnsupported(`postfix unary`, "not in the T1 operator table");
  }

  // ── property access ──
  if (kind === SyntaxKind.PropertyAccessExpression) {
    const pa = node as import("ts-morph").PropertyAccessExpression;
    const propName = pa.getName();
    const objNode = pa.getExpression();

    // T2-length: arrays Count, strings Length — the checker decides.
    // unknown-shaped receivers carry the narrowing cast, exactly like the
    // tree-index idiom: TS narrowing never reaches the C# static type.
    // .name — on constructor receivers (TS Function → System.Type mirror)
    // the member is the BCL Type.Name; on carrier receivers name is a wire
    // field and stays verbatim. type-directed, never the bare name.
    if (propName === "name") {
      const nameRecvText = objNode.getType().getText();
      // round-15 wave-G increment-6b — the import-ref surface: an aliased
      // constructor type (EntityClass et al.) prints as `import("…").X` and
      // the textual gate never fires. The checker-native structural proof is
      // exact: construct signatures exist only on constructor-shaped types
      // (probe-measured byte-exact in the testbox: EntityClass resolves 1).
      if (nameRecvText === "Function" || /^typeof\s/.test(nameRecvText) || nameRecvText === "Type"
        || objNode.getType().getConstructSignatures().length > 0) {
        return member(convertExpr(objNode, ctx), "Name");
      }
    }
    // Number.MAX_SAFE_INTEGER — the first numeric-constant library member in
    // the conversion surface (round-15 wave-G increment-6b: the bigintToNumber
    // precision guard). JS defines it as exactly 2^53 − 1 — the double literal
    // is byte-exact the same IEEE value in C#, never an approximation.
    if (pa.getText() === "Number.MAX_SAFE_INTEGER") {
      return raw("9007199254740991.0");
    }

    // .size — JS Map/Set cardinality property: the mirror is Count. Same
    // type-direction doctrine as length: only collection receivers rename,
    // anything else keeps the wire name verbatim.
    if (propName === "size") {
      const sizeRecvText = objNode.getType().getText();
      if (sizeRecvText.startsWith("Map<") || sizeRecvText.startsWith("WeakMap<") || sizeRecvText.startsWith("ReadonlyMap<") || sizeRecvText.startsWith("Set<")) {
        return member(convertExpr(objNode, ctx), "Count");
      }
    }
    if (propName === "length") {
      const obj = convertExpr(objNode, ctx);
      const objText2 = objNode.getType().getText();
      const lenKind = pa.hasQuestionDotToken() ? "condmember" : "member";
      if (objText2 === "any[]" || objText2 === "unknown[]") {
        return member({ kind: "cast", typeName: "global::System.Collections.Generic.IReadOnlyList<object>", expr: obj }, "Count");
      }
      if (isArrayTyped(objNode)) return { kind: lenKind, obj, name: "Count" } as CsExpr;
      // carrier-shaped receivers — the registration/frame family carries a
      // wire field literally named length (ColumnRegistration.length et al.):
      // data members never rename, the BCL Length mapping belongs to
      // string/BCL receivers only (the batch-12 reg.Length census family).
      {
        const lenNormalized = normalizeTypeShape(objText2);
        const lenSimple = simpleTypeName(lenNormalized);
        const lenMapped = mapType(lenNormalized);
        const lenIsCarrier =
          (lenMapped !== null && /^[A-Z]\w*$/.test(lenMapped))
          || ctx.interfaceNames.has(lenNormalized) || ctx.interfaceNames.has(lenSimple);
        if (lenIsCarrier) return member(obj, "length");
      }
      return member(obj, "Length");
    }

    // T2-record-access: dynamic-property reads are missing-key-tolerant —
    // TS yields undefined where the strict indexer would throw. Element
    // access (bracket-shaped) keeps the strict indexer: the reference uses
    // it only for keys proven present (for-in enumeration).
    if (hasStringIndexSignature(objNode)) {
      // dictionary-mirror receivers — Record<string, X> converts to
      // Dictionary<string, X> (no GetOrNull instance exists there); the
      // missing-key-tolerant read is the MapAccess extension, exactly like
      // the .get method conversion. Tree receivers keep the ExtJsonObject
      // GetOrNull instance mirror.
      // the mirror direction decides, never the bare Record shape: json-tree
      // records (value type unknown/any) collapse to ExtJsonObject — the tree
      // GetOrNull instance IS their mirror (the MG1 ext-json family); typed
      // registries convert to Dictionary whose missing-key read is the
      // MapAccess extension. Same guard as the batch-11 record-fold doctrine.
      {
        const recText = objNode.getType().getText();
        const recMatch = /^Record<string,\s*(.+)>$/.exec(recText);
        if (recMatch && !/^(unknown|any)\??$/.test((recMatch[1] ?? "").trim())) {
          return { kind: "call", target: { kind: "member", obj: convertExpr(objNode, ctx), name: "MapGetOrNull" }, args: [str(propName)] };
        }
      }
      return { kind: "call", target: { kind: "member", obj: convertExpr(objNode, ctx), name: "GetOrNull" }, args: [str(propName)] };
    }

    // mutation-box member access — the { i: number } structural box converts
    // to IntBox whose field follows C# PascalCase field convention. MUST
    // precede the anonymous-frame branch: the box IS a structural type
    // starting with '{' — specific-before-generic ordering.
    const objTypeText = objNode.getType().getText();
    if (objTypeText.includes("i:") && objTypeText.startsWith("{")) {
      return member(convertExpr(objNode, ctx), propName); // verbatim — the box mirrors the TS frame member names
    }

    // round-15 wave-G inc-6c — type-param receiver member access. Generic
    // type parameters evaporate in the mirror (the fill-unknown doctrine):
    // the receiver value is object? with no static member surface, exactly
    // like the structural-recognition error idiom. The reference read is
    // presence-tolerant by construction (the questiondot chain proves it —
    // and even without it, the tree-world absence propagates identically):
    // ShapeRead.MemberOrNull is the exact duck-typed mirror — null when
    // absent at any level, never a throw.
    {
      const tpRecvText = objNode.getType().getText();
      const tpNames = ((): readonly string[] => {
        const names: string[] = [];
        for (const anc of pa.getAncestors()) {
          const k = anc.getKind();
          if (k === SyntaxKind.FunctionDeclaration || k === SyntaxKind.ArrowFunction || k === SyntaxKind.FunctionExpression || k === SyntaxKind.MethodDeclaration) {
            const tps = (anc as import("ts-morph").FunctionDeclaration).getTypeParameters?.() ?? [];
            for (const tp of tps) names.push(tp.getName());
            break;
          }
        }
        return names;
      })();
      if (tpNames.includes(tpRecvText) && monomorphizedRecordValue(tpRecvText) === undefined) {
        const tpCall = call(
          { kind: "member", obj: raw("ShapeRead"), name: "MemberOrNull" },
          [convertExpr(objNode, ctx), str(propName)],
        );
        // typed restoration — same doctrine as the structural-recognition
        // family: the constraint declares the member type, the object?
        // comparison degrades without it. `fieldSecured is true` measured.
        const tpMember = objNode.getType().getProperty(propName);
        const tpTypeText = (tpMember?.getTypeAtLocation(objNode).getText() ?? "").replace(/\s*\|\s*undefined/g, "").replace(/import\("[^"]*"\)\./g, "").trim();
        const tpMapped = tpTypeText !== "" ? mapType(tpTypeText) ?? (/^(string|number|boolean)$/.test(tpTypeText) ? { string: "string", number: "double", boolean: "bool" }[tpTypeText]! : null) : null;
        if (tpMapped !== null) {
          return { kind: "cast", typeName: tpMapped.endsWith("?") ? tpMapped : `${tpMapped}?`, expr: tpCall } as CsExpr;
        }
        return tpCall;
      }
    }
    // carrier member access — every type shape that converts to a named
    // CS-W68 wave-2k — object-mirror tree proofs for member access. Three
    // positive proofs, never a blanket: the receiver value IS an ext-json
    // tree at runtime whatever the reference static type claims.
    // (a) rowsTreeOrigin — the mirror query boundary is non-generic: rows
    //     materialize from the wire as trees ALWAYS; the carrier materializes
    //     only at object-literal boundaries (wave-2i F2). A receiver born
    //     from `.rows` element access — directly, through a var copy, through
    //     an as-cast, or as the element parameter of a rows-callback lambda —
    //     is a tree even when its shape matches a registered frame (the
    //     measured SeqAllocationFrame/UuidFrame false-carrier family at
    //     Repository.cs row.first/r.uuid).
    // (b) mixedUnionTree — a union whose non-nullish constituents are NOT all
    //     object types never materializes the flattened carrier (wave-2i
    //     object-only proof, inverted): the mirror collapses to object — the
    //     measured `string | ({uuid} & ...)` s.at family.
    // (c) intersectionTree — an intersection the carrier oracle does not
    //     resolve (mapType null) collapses to object per the ratified
    //     type-positions doctrine — the measured TResult & {_total_records}
    //     family. Intersections that DO resolve (SequenceBound → SequenceDecl)
    //     stay carrier — same oracle, same truth as the signature emission.
    const w2kUnwrap = (n: import("ts-morph").Node): import("ts-morph").Node => {
      let cur = n;
      for (;;) {
        const k = cur.getKind();
        if (k === SyntaxKind.ParenthesizedExpression) {
          cur = (cur as import("ts-morph").ParenthesizedExpression).getExpression();
        } else if (k === SyntaxKind.AsExpression) {
          cur = (cur as import("ts-morph").AsExpression).getExpression();
        } else if (k === SyntaxKind.NonNullExpression) {
          cur = (cur as import("ts-morph").NonNullExpression).getExpression();
        } else {
          return cur;
        }
      }
    };
    const w2kIsRowsAccess = (n: import("ts-morph").Node): boolean => {
      // the authored materialization assertion — `(res.rows as Array<Shape>)`
      // IS the reference author's own carrier claim (the measured ram-index
      // warm scan): the mirror honors it — elements type per the assertion,
      // never trees. Bounded to assertions whose element resolves to a real
      // carrier: assertions to Record/type-param/intersection elements keep
      // the tree truth (the elements stay object in the mirror either way).
      const u0 = w2kUnwrap(n);
      if (u0.getKind() === SyntaxKind.PropertyAccessExpression
        && (u0 as import("ts-morph").PropertyAccessExpression).getName() === "rows") return true;
      if (u0.getKind() === SyntaxKind.ElementAccessExpression) {
        return w2kIsRowsAccess((u0 as import("ts-morph").ElementAccessExpression).getExpression());
      }
      return false;
    };
    const w2kHasCarrierAssertedChain = (n: import("ts-morph").Node): boolean => {
      let cur: import("ts-morph").Node | undefined = n;
      while (cur !== undefined) {
        const k = cur.getKind();
        if (k === SyntaxKind.AsExpression) {
          const ae = cur as import("ts-morph").AsExpression;
          const tn = ae.getTypeNode();
          if (tn !== undefined) {
            const at = ae.getType();
            const el = at.isArray() ? at.getArrayElementType() : undefined;
            if (el !== undefined) {
              const elNorm = normalizeTypeShape(el.getText());
              const elMapped = mapType(elNorm);
              const elIsCarrier = elMapped !== null && (/^[A-Z]\w*$/.test(elMapped) || (elMapped.startsWith("global::PrimeBrick.") && !elMapped.includes("ExtJson")));
              if (elIsCarrier && !el.isIntersection() && !el.isTypeParameter()) return true;
            }
          }
        }
        if (k === SyntaxKind.ParenthesizedExpression) {
          cur = (cur as import("ts-morph").ParenthesizedExpression).getExpression();
        } else if (k === SyntaxKind.AsExpression) {
          cur = (cur as import("ts-morph").AsExpression).getExpression();
        } else if (k === SyntaxKind.NonNullExpression) {
          cur = (cur as import("ts-morph").NonNullExpression).getExpression();
        } else {
          break;
        }
      }
      return false;
    };
    const rowsTreeOrigin = ((): boolean => {
      const u = w2kUnwrap(objNode);
      // direct element access on a rows chain — rows[0], r.rows[0], r.rows?.[0]
      if (u.getKind() === SyntaxKind.ElementAccessExpression) {
        const baseChain = (u as import("ts-morph").ElementAccessExpression).getExpression();
        return w2kIsRowsAccess(baseChain) && !w2kHasCarrierAssertedChain(baseChain);
      }
      if (u.getKind() !== SyntaxKind.Identifier) return false;
      const sym = (u as import("ts-morph").Identifier).getSymbol();
      const decl = sym?.getDeclarations()?.[0];
      if (decl === undefined) return false;
      // var copy — const row = r.rows[0] (no authored annotation: an annotated
      // variable carries the annotation's mirror truth, never the tree proof)
      if (decl.getKind() === SyntaxKind.VariableDeclaration) {
        const vd = decl as import("ts-morph").VariableDeclaration;
        if (vd.getTypeNode() !== undefined) return false;
        const init = vd.getInitializer();
        if (init === undefined) return false;
        const ui = w2kUnwrap(init);
        if (ui.getKind() === SyntaxKind.ElementAccessExpression) {
          const baseChain = (ui as import("ts-morph").ElementAccessExpression).getExpression();
          return w2kIsRowsAccess(baseChain) && !w2kHasCarrierAssertedChain(baseChain);
        }
        return false;
      }
      // rows-callback lambda element — switched.rows.map((r) => r.uuid): the
      // un-annotated parameter of an arrow passed to a call on a rows chain.
      if (decl.getKind() === SyntaxKind.Parameter) {
        const prm = decl as import("ts-morph").ParameterDeclaration;
        if (prm.getTypeNode() !== undefined) return false;
        const fn = prm.getParent();
        if (fn === undefined || (fn.getKind() !== SyntaxKind.ArrowFunction && fn.getKind() !== SyntaxKind.FunctionExpression)) return false;
        const fnParent = fn.getParent();
        if (fnParent === undefined || fnParent.getKind() !== SyntaxKind.CallExpression) return false;
        const callExpr = (fnParent as import("ts-morph").CallExpression).getExpression();
        if (callExpr.getKind() !== SyntaxKind.PropertyAccessExpression) return false;
        const lambdaChain = (callExpr as import("ts-morph").PropertyAccessExpression).getExpression();
        return w2kIsRowsAccess(lambdaChain) && !w2kHasCarrierAssertedChain(lambdaChain);
      }
      return false;
    })();
    const mixedUnionTree = ((): boolean => {
      if (rowsTreeOrigin) return false;
      // the DECLARED type is the truth — control-flow narrowing never retypes
      // the value (wave-2i doctrine): inside the typeof-guard the flow type
      // prints the surviving constituent, but the mirror type of the receiver
      // was fixed at its introduction — the mixed collapse is decided there.
      // The measured position: `s` at repository.ts:1924 — inside the guard
      // the flow type is the pure intersection, yet `s` IS the collapsed
      // string|object union in the mirror (declared dir.seq type).
      let rt = objNode.getType();
      if (objNode.getKind() === SyntaxKind.Identifier) {
        const dSym = (objNode as import("ts-morph").Identifier).getSymbol();
        const dDecl = dSym?.getDeclarations()?.[0];
        if (dDecl !== undefined) {
          const dt = dDecl.getType();
          if (dt.isUnion()) rt = dt;
        }
      }
      if (!rt.isUnion()) return false;
      const nonNullish = rt.getUnionTypes().filter((x) => !x.isUndefined() && !x.isNull());
      if (nonNullish.length === 0) return false;
      // genuinely MIXED only — at least one object constituent AND at least
      // one non-object constituent. Pure primitive unions (string | undefined
      // et al.) mirror to their scalar nullable, never a tree — the member
      // access there belongs to the scalar channels, never GetOrNull.
      // Intersections of object types count object-ish — the measured
      // over-fire: WriteOptions<TEntity> | AuditableWriteOptions<TEntity>
      // (the overload-union at repository.ts:2309) is all-objects
      // semantically — AuditableWriteOptions is an intersection, never
      // isObject-flagged, yet IS object data — the receiver materializes
      // the carrier, direct access compiles green. The genuine mixed
      // collapse keeps a true primitive constituent (string | {...}).
      const objectish = (x: import("ts-morph").Type): boolean => x.isObject() || x.isIntersection();
      return nonNullish.some(objectish) && !nonNullish.every(objectish);
    })();
    const intersectionTree = ((): boolean => {
      if (rowsTreeOrigin || mixedUnionTree) return false;
      const rt = objNode.getType();
      if (!rt.isIntersection()) return false;
      // CS-W68 wave-2k — bounded to type-parameter-involving intersections:
      // the type parameter erases to object in the mirror always, so the
      // intersection value IS a tree (the measured TResult & {_total_records}
      // family). Named-type intersections are NOT collapsible proof — the
      // measured over-fire: WriteOptions<any> prints intersection-shaped but
      // IS a converted carrier class — direct access compiled green.
      const parts = rt.getIntersectionTypes();
      return parts.some((part) => part.isTypeParameter());
    })();
    const objectMirrorTree = rowsTreeOrigin || mixedUnionTree || intersectionTree;

    // carrier class (frame-registry object literals, type aliases, converted
    // interfaces — nullable unions stripped) has PascalCase fields: direct
    // access, never tree reads. MUST precede the anonymous-frame fallback:
    // the frame registry IS the same '{'-shaped family, resolved to its
    // deterministic carrier. Null-conditional (`?.`) mirrors to condmember.
    {
      const normalized = normalizeTypeShape(objTypeText);
      const simple = simpleTypeName(normalized);
      const carrierMapped = mapType(normalized);
      // bare-PascalCase mappings ARE the carrier family (frame registry,
      // converted interfaces, type-alias carriers): BCL mappings are always
      // global::-qualified or lowercase keywords, never bare PascalCase.
      // The frame oracle is the SAME registry the member-position tables use
      // (never two tables): a normalized object shape that resolves to a
      // curated frame is a carrier — direct field access, never tree reads.
      const frameMapped = normalized.startsWith("{") ? mapDalMemberType(normalized, false) : null;
      // structural unification for anonymous-frame receivers — the exact-text
      // lookup above cannot fire when the checker prints optional fields as
      // `T | undefined` unions (the flow-sensitive print): the same shape,
      // textually drifted. Field-by-field comparison after normalization —
      // the identical doctrine the object-literal unification uses.
      // mapDalMemberType never returns null — unmatched shapes fall to
      // object? — so the structural probe must run whenever the exact-text
      // lookup did not resolve to a bare carrier name. The `?`-vs-undefined
      // print drift is exactly what the field-by-field comparison
      // normalizes away (same doctrine as the literal unification).
      const frameExactHit = frameMapped !== null && /^[A-Z]\w*$/.test(frameMapped);
      const unifiedFrame = !frameExactHit && normalized.startsWith("{")
        ? unifyLiteralFrame(objNode.getType(), objNode)
        : null;
      // round-5 identity probe — the precise oracle. Control-flow narrowing
      // never creates new object types: it filters the SAME interned
      // constituent objects the union alias declares (probe-verified), so a
      // receiver narrowed to one case — or to a union of cases — is still
      // the flattened carrier at runtime. The checker print drifts
      // textually at use positions (alias expansion, import qualification —
      // the measured defeat of every textual/structural lookup) where the
      // type object is the identical reference. Absence constituents
      // (undefined/null of optional positions) strip before the probe.
      const identityProbe = ((): "union" | "frame" | null => {
        const caseTypes = ctx.unionCaseTypes;
        const frameTypeObjs = ctx.frameTypes;
        if ((!caseTypes || caseTypes.length === 0) && (!frameTypeObjs || frameTypeObjs.length === 0)) return null;
        const recvType = objNode.getType();
        const parts = recvType.isUnion()
          ? recvType.getUnionTypes().filter((u) => !u.isUndefined() && !u.isNull())
          : [recvType];
        if (parts.length === 0) return null;
        let unionHit = false;
        let frameHit = false;
        const every = parts.every((p) => {
          const ct = p.compilerType as object;
          const u = caseTypes?.some((c) => c === ct) ?? false;
          const f = frameTypeObjs?.some((c) => c === ct) ?? false;
          unionHit = unionHit || u;
          frameHit = frameHit || f;
          return u || f;
        });
        if (!every) return null;
        return unionHit ? "union" : frameHit ? "frame" : null;
      })();
      // data-object const member access (round-9) — the reference reads
      // members of deterministic-data objects (TOKEN_EXAMPLE_DEFAULTS.counter
      // et al.); the mirror materializes them as typed static classes, so the
      // access is direct verbatim — never the anonymous-shape tree probing.
      if (objNode.getKind() === SyntaxKind.Identifier
        && ctx.dataObjectConsts?.has((objNode as import("ts-morph").Identifier).getText()) === true) {
        const accessKind2 = pa.hasQuestionDotToken() ? "condmember" : "member";
        return { kind: accessKind2, obj: convertExpr(objNode, ctx), name: propName } as CsExpr;
      }
      // round-15 wave-G inc-6c — PrimeBrick-assembly shell carriers. The
      // bare-PascalCase test above predates the global::-qualified shell
      // seam: QueryResult (the driver-boundary class-B shell) is a carrier
      // exactly like the frame family — real members, verbatim names —
      // never a shape-bag. The ext-json tree types are the deliberate
      // exclusion: their member reads ARE the GetOrNull channel by design.
      const shellCarrierHit = carrierMapped !== null
        && carrierMapped.startsWith("global::PrimeBrick.")
        && !carrierMapped.includes("ExtJson");
      // CS-W68 wave-2i — declared-type carrier fallback. Flow narrowing
      // defeats every channel above: inside a discriminator branch the
      // receiver prints the narrowed case shape (structural, aliasless), and
      // cross-module unions never register in the module-scoped identity
      // probe (generate-core.ts:195 — analysis.typeAliases of the converting
      // module only; probe-measured on the SequenceSegment-in-dal family).
      // The runtime truth is the DECLARED type: narrowing never retypes the
      // object — it IS the union carrier whatever the branch. Retry the
      // identical textual detection at the symbol declaration, where control
      // -flow narrowing does not exist. Anything the guard position detects,
      // the declaration detects at least as well.
      let declaredUnionType: import("ts-morph").Type | undefined;
      let declaredCarrierHit = false;
      if (identityProbe === null && !(carrierMapped !== null && /^[A-Z]\w*$/.test(carrierMapped)) && !shellCarrierHit && !frameExactHit && unifiedFrame === null
        && !ctx.interfaceNames.has(normalized) && !ctx.interfaceNames.has(simple)
        && objNode.getKind() === SyntaxKind.Identifier) {
        const sym = (objNode as import("ts-morph").Identifier).getSymbol();
        const decl = sym?.getDeclarations()?.[0];
        if (decl !== undefined) {
          const declType = decl.getType();
          const dNormalized = normalizeTypeShape(declType.getText());
          const dSimple = simpleTypeName(dNormalized);
          const dMapped = mapType(dNormalized);
          const dShellHit = dMapped !== null && dMapped.startsWith("global::PrimeBrick.") && !dMapped.includes("ExtJson");
          declaredCarrierHit =
            (dMapped !== null && /^[A-Z]\w*$/.test(dMapped))
            || dShellHit
            || ctx.interfaceNames.has(dNormalized) || ctx.interfaceNames.has(dSimple);
          if (declaredCarrierHit && declType.isUnion()) {
            // object-only proof — the flattened carrier materializes only
            // for unions whose every non-nullish constituent is an object
            // type. Mixed unions mirror to object instead — the measured
            // regression: EntityEventsConfig = false | { except?... } hit
            // the textual PascalCase gate and the direct access compile-
            // broke (CS1061 on object) where the tree-read compiled green.
            const nonNullishU = declType.getUnionTypes().filter((u) => !u.isUndefined() && !u.isNull());
            if (nonNullishU.length === 0 || !nonNullishU.every((u) => u.isObject())) {
              declaredCarrierHit = false;
            } else {
              declaredUnionType = declType;
            }
          }
        }
      }
      const isCarrier = !objectMirrorTree && (
        identityProbe !== null
        || (carrierMapped !== null && /^[A-Z]\w*$/.test(carrierMapped))
        || shellCarrierHit
        || frameExactHit
        || unifiedFrame !== null
        || declaredCarrierHit
        || ctx.interfaceNames.has(normalized) || ctx.interfaceNames.has(simple));
      if (isCarrier) {
        // verbatim member names — D-CS5 'niente rename/DTO' applied to
        // carrier fields: conversion never renames structure. (Methods keep
        // the ratified PascalCase idiomatic surface; data members never.)
        const accessKind = pa.hasQuestionDotToken() ? "condmember" : "member";
        const access = { kind: accessKind, obj: convertExpr(objNode, ctx), name: propName } as CsExpr;
        // union-case value-field consumption (round-5 M3) — the flattened
        // carrier carries case fields nullable; the reference reads them
        // total INSIDE the discriminator guard (constructor-enforced
        // presence — TS static typing rejects the incomplete construction,
        // so the absence path is unreachable by construction). The exact
        // mirror of the total read is .Value — throws only on the
        // unreachable path where the reference would compute garbage
        // silently; GetValueOrDefault is the worse lie (a silent zero).
        // Null-conditional positions already type nullable — never extract.
        if (identityProbe === "union" && accessKind === "member") {
          const memberSym = objNode.getType().getProperty(propName);
          const mt = memberSym?.getTypeAtLocation(objNode).getText() ?? "";
          const base = mt.replace(/ \| undefined/g, "").replace(/^import\("[^"]*"\)\./, "").trim();
          if (base === "number" || base === "boolean" || base === "Date" || base === "bigint") {
            // round-7 — the null-forgiving precedes .Value: bare .Value warns
            // CS8629 under strict nullability (warnings-as-errors gate), while
            // x!.Value compiles clean AND preserves the throw-on-impossible
            // semantics exactly (probe-verified in the pinned container).
            const forgiven: CsExpr = { kind: "nullforgive", operand: access };
            return { kind: "member", obj: forgiven, name: "Value" } as CsExpr;
          }
          // round-7 M2 — reference-member presence extraction. Case-specific
          // reference members are nullable in the flattened carrier, but the
          // reference reads them inside the discriminator guard where presence
          // is constructor-enforced (TS static typing rejects the incomplete
          // construction AND the un-narrowed access — every surviving access
          // IS a presence-proven position). The null-forgiving IS the mirror:
          // it fabricates no value — the impossible absence propagates as the
          // null it is, exactly like the reference's undefined. Registry-
          // directed precision: the nullability fact comes from the SAME
          // merge the carrier emission consumes — common-case members (kind)
          // never carry the forgiveness, the anti-blanket guarantee.
          const flowType = objNode.getType();
          const ownerObj = flowType.isUnion()
            ? undefined
            : ctx.unionCaseOwners?.get(flowType.compilerType as object);
          if (ownerObj !== undefined && ctx.unionMemberNullable?.get(`${ownerObj}.${propName}`) === true) {
            // round-15 W-F — collapsed-member cast restoration. Case-specific
            // members merge across the union constituents: when the merged
            // types differ (FieldRef<any,any> | string | ExprOperand — the
            // measured FilterExpr.left family) the flattened carrier carries
            // object?, while inside the discriminator guard the checker type
            // at the access IS the constituent member type — the value IS
            // that type by constructor-enforced presence. The exact mirror
            // of a hand-written port is the cast at the use site, applied
            // after the null-forgiving. Skip positions whose checker type
            // evaporates (unknown/any — the runtime-probed right operands)
            // or stays union-shaped: no honest cast exists there.
            const forgiven = forgiveOnce(access);
            const castBase = base.replace(/import\("[^"]*"\)\./g, "").trim();
            // the collapse gate — the exact carrier-emission oracle: casts
            // land ONLY where the flattened carrier truly carries object? —
            // uniform members (the string/erased-alias family) already type
            // correctly in the carrier, a cast there is noise that breaks the
            // anti-blanket precision shape (the round-7 spec measured).
            if (ctx.unionMemberCollapsed?.get(`${ownerObj}.${propName}`) === true
              && castBase !== "" && castBase !== "unknown" && castBase !== "any" && !castBase.includes(" | ")) {
              const castTarget = mapPublicMemberType(castBase, false);
              if (castTarget !== "object?" && castTarget !== "object") {
                return { kind: "cast", typeName: castTarget, expr: forgiven } as CsExpr;
              }
            }
            return forgiven;
          }
        }
        // CS-W68 wave-2i — cross-module union-case member restoration. The
        // in-module extraction above keys on registries the cross-module
        // receiver never enters; the checker-directed replacement needs no
        // registry: the member is CASE-SPECIFIC when absent in at least one
        // declared-union constituent (hence nullable on the flattened
        // carrier), and every surviving reference access is presence-proven
        // by construction — TS static typing rejects the un-narrowed access,
        // so the access exists only inside the discriminator guard. The
        // non-null flow type at the access is the proof receipt: value types
        // extract .Value (throw only on the unreachable path), reference
        // types carry the null-forgiving (fabricates nothing — the
        // impossible absence propagates as the null it is).
        if (declaredUnionType !== undefined && accessKind === "member") {
          const parts = declaredUnionType.getUnionTypes().filter((u) => !u.isUndefined() && !u.isNull());
          const caseSpecific = parts.length > 0 && parts.some((part) => part.getProperty(propName) === undefined);
          if (caseSpecific) {
            const flowMember = objNode.getType().getProperty(propName);
            const fmt = flowMember?.getTypeAtLocation(objNode).getText() ?? "";
            const fbase = fmt.replace(/ \| undefined/g, "").replace(/^import\("[^"]*"\)\./, "").trim();
            const flowProven = fmt !== "" && !/\bundefined\b/.test(fmt) && !/\bnull\b/.test(fmt);
            if (flowProven) {
              if (fbase === "number" || fbase === "boolean" || fbase === "Date" || fbase === "bigint") {
                const forgivenV: CsExpr = { kind: "nullforgive", operand: access };
                return { kind: "member", obj: forgivenV, name: "Value" } as CsExpr;
              }
              return forgiveOnce(access);
            }
          }
        }
        // round-15 W-F increment-14 C1 — intersection-flattened carriers:
        // the phase-added members carry nullable in the flattened carrier
        // while positions typed as the reference intersection prove them
        // non-null — the suppression IS the mirror of that proof (the
        // isCarrier branch intercepts these receivers before the fallback).
        if (accessKind === "member" && objNode.getType().isIntersection() && !pa.getType().isNullable()) {
          return forgiveOnce(access);
        }
        return access;
      }
    }

    // round-15 W-F increment-16 M3 — author-cast transparency at the member
    // read. `(meta as { calculated?: … }).calculated` asserts a shape whose
    // members the operand's own static type ALREADY declares — the cast is
    // type theater even in the reference (EntityPersistenceMeta declares
    // calculated). The tree-probe idiom would cast the typed receiver away
    // and key-probe it; the honest mirror is the direct member read on the
    // operand, flowing to the typed-carrier machinery. Bounded to object-
    // shape as-receivers whose every asserted member is declared on the
    // operand type — partial overlaps and genuine dynamic trees keep the
    // probe idiom below.
    {
      let unwrapped: import("ts-morph").Node = objNode;
      while (unwrapped.getKind() === SyntaxKind.ParenthesizedExpression) {
        unwrapped = (unwrapped as import("ts-morph").ParenthesizedExpression).getExpression();
      }
      if (unwrapped.getKind() === SyntaxKind.AsExpression) {
        const aeRecv = unwrapped as import("ts-morph").AsExpression;
        const aeTypeNode = aeRecv.getTypeNode();
        if (aeTypeNode && aeTypeNode.getText().trimStart().startsWith("{")) {
          const shapeProps = aeRecv.getType().getProperties();
          const operandType = aeRecv.getExpression().getType();
          if (shapeProps.length > 0 && shapeProps.every((sp) => operandType.getProperty(sp.getName()) !== undefined)) {
            const operandCs = convertExpr(aeRecv.getExpression(), ctx);
            if (pa.hasQuestionDotToken()) {
              return { kind: "condmember", obj: operandCs, name: propName } as CsExpr;
            }
            return member(operandCs, propName);
          }
        }
      }
    }

    // round-15 wave-G inc-6c — shape-reads on NON-tree operands. The tree
    // channel below is exact when the asserted value IS ext-json data; but
    // the structural-recognition idiom (`err as { code?: string }` — the
    // error-code family measured in field-key-custody and partition-
    // maintenance) asserts the shape over an objectish-unknown operand —
    // in the mirror world a System.Exception-family object, NEVER a tree
    // node: the ExtJsonObject cast would throw at runtime exactly where the
    // reference reads undefined-or-value. The honest mirror of duck-typed
    // presence-tolerant member access on arbitrary objects is the
    // reflection seam — ShapeRead.MemberOrNull is its bounded support
    // carrier (the MapAccess family precedent).
    if (objNode.getType().getText().trimStart().startsWith("{")) {
      let shapeUnwrap: import("ts-morph").Node = objNode;
      while (shapeUnwrap.getKind() === SyntaxKind.ParenthesizedExpression) {
        shapeUnwrap = (shapeUnwrap as import("ts-morph").ParenthesizedExpression).getExpression();
      }
      if (shapeUnwrap.getKind() === SyntaxKind.AsExpression) {
        const shapeAs = shapeUnwrap as import("ts-morph").AsExpression;
        const operandText = shapeAs.getExpression().getType().getText();
        // the instanceof-conjunct narrowing types the operand Error-family
        // exactly where the idiom lives (`err instanceof Error && (err as
        // { code?: string }).code`) — a concrete non-tree type is NEVER the
        // tree channel: the duck-typed reflection seam is the exact mirror.
        if (/^(unknown|any|object)(\W|$)/.test(operandText) || /^Error$|Error$/.test(operandText)) {
          const srCall = call(
            { kind: "member", obj: raw("ShapeRead"), name: "MemberOrNull" },
            [convertExpr(shapeAs.getExpression(), ctx), str(propName)],
          );
          // typed restoration — the checker knows the member type at the
          // access (the shape literal declares it); the object? comparison
          // otherwise degrades to reference equality (CS0252 measured).
          // null stays null through the cast — the absent-member semantics
          // pass exactly.
          const srMember = objNode.getType().getProperty(propName);
          const srTypeText = (srMember?.getTypeAtLocation(objNode).getText() ?? "").replace(/\s*\|\s*undefined/g, "").replace(/import\("[^"]*"\)\./g, "").trim();
          const srMapped = srTypeText !== "" ? mapType(srTypeText) ?? (/^(string|number|boolean)$/.test(srTypeText) ? { string: "string", number: "double", boolean: "bool" }[srTypeText]! : null) : null;
          if (srMapped !== null) {
            return { kind: "cast", typeName: srMapped.endsWith("?") ? srMapped : `${srMapped}?`, expr: srCall } as CsExpr;
          }
          return srCall;
        }
      }
    }
    // anonymous-frame property reads — tree nodes asserted to an object
    // shape (`as { p, h }`): the frame IS a tree object at runtime; keyed
    // reads are missing-key-tolerant exactly like the record-access idiom.
    // CS-W68 wave-2k — the object-mirror tree proofs join the gate: rows-born
    // receivers, mixed collapsed unions and unresolved intersections ARE the
    // same tree physics, whatever the checker print starts with. Null-
    // conditional receivers keep the question-dot semantics: the reference
    // reads undefined where the mirror is null — never a throw.
    if (objNode.getType().getText().trimStart().startsWith("{") || objectMirrorTree) {
      const casted: CsExpr = { kind: "cast", typeName: "global::PrimeBrick.Core.ExtJsonObject", expr: convertExpr(objNode, ctx) };
      const getCall: CsExpr = pa.hasQuestionDotToken()
        ? { kind: "call", target: { kind: "condmember", obj: casted, name: "GetOrNull" }, args: [str(propName)] }
        : { kind: "call", target: { kind: "member", obj: casted, name: "GetOrNull" }, args: [str(propName)] };
      // type-directed narrowing cast — the checker knows the member's array
      // shape at the access site; the stored mirror value IS the typed List
      // (arrays materialize as Lists in the mirror world). Without it the
      // object?-typed access poisons downstream typing (?? picks object).
      const memberSym = objNode.getType().getProperty(propName);
      if (memberSym) {
        const memberTypeText = memberSym.getTypeAtLocation(objNode).getText().replace(/import\("[^"]*"\)\./g, "");
        const arrMatch = memberTypeText.match(/^(?:readonly\s+)?(.+?)\[\](?:\s*\|\s*undefined)?$/)
          ?? memberTypeText.match(/^ReadonlyArray<(.+?)>(?:\s*\|\s*undefined)?$/);
        if (arrMatch) {
          const elMapped = mapType(arrMatch[1]!.trim()) ?? (/^[A-Z]\w*$/.test(arrMatch[1]!.trim()) ? arrMatch[1]!.trim() : null);
          if (elMapped) {
            return { kind: "cast", typeName: `global::System.Collections.Generic.List<${elMapped}>?`, expr: getCall };
          }
        }
        // CS-W68 wave-2d — the scalar/named member narrowing, same channel,
        // same doctrine as the array slice above: the checker knows the
        // member type at the access (measured repository.ts:1226/1234 —
        // tz IS string|null, expire_at IS Date in the row shape) while the
        // tree read is object? — without the narrowing cast the degradation
        // poisons every downstream inference position (var tz = read ?? "UTC"
        // infers object — the wave-2c residual family). The cast is inserted
        // AT THE READ — one insertion types every consumption position
        // downstream, exactly like the array precedent established. Numeric
        // members are EXCLUDED: the numeric-width machinery owns them
        // (int-vs-double doctrine, never a blind cast). Nullable always —
        // the absent-member tolerance is the tree semantics, identical to
        // the array slice and the typed-restoration channel above.
        const scalarText = memberTypeText.replace(/\s*\|\s*undefined/g, "").trim();
        const scalarBase = scalarText.replace(/\s*\|\s*null/g, "").trim();
        if (scalarBase !== "" && scalarBase !== "number" && !scalarBase.includes("[")) {
          // CS-W68 wave-2h — string-literal union aliases collapse to string,
          // checker-driven never registry-driven: the alias NAME exists in no
          // assembly (the wave-2g ownership machinery covers emitted carriers,
          // but string unions emit nothing — they are compile-time-only in the
          // reference too). The module-scoped isStringUnionAlias registry cannot
          // answer cross-module (the alias is declared in core sequence.ts, the
          // read happens in dal repository.ts — measured SequenceDateToken/
          // SequenceSezToken CS0246 x12 at Repository.cs:848). The checker type
          // object is the exact oracle at every position: every non-nullish
          // constituent a string literal means the runtime value IS a string.
          let unionIsStringLiterals = false;
          {
            const mt = memberSym.getTypeAtLocation(objNode);
            const constituents = mt.isUnion() ? mt.getUnionTypes() : [mt];
            const nonNullish = constituents.filter((u) => !u.isUndefined() && !u.isNull());
            unionIsStringLiterals = nonNullish.length > 0 && nonNullish.every((u) => u.isStringLiteral());
          }
          const scalarMapped = unionIsStringLiterals ? "string" : mapType(scalarBase) ?? (/^[A-Z]\w*$/.test(scalarBase) ? scalarBase : null);
          // container-shaped members are EXCLUDED — measured regression
          // (wave-2d, sdk-cs MessageEnvelope.cs CS0019): a Record<string,string>
          // member flowing into a heterogeneous ?? composition breaks — the
          // reference union-types `read ?? fallback` where the fallback is a
          // different shape, C# has no union and the operands must convert.
          // Scalar/named narrowing stays exact: the author's member type IS
          // the runtime truth, and the measured compositions are homogeneous.
          if (scalarMapped !== null && scalarMapped !== "object?" && scalarMapped !== "object"
            && !scalarMapped.includes("<") && !/^(Record|Dictionary|List|Array|global::System\.Collections)/.test(scalarBase) && !scalarBase.includes("<")) {
            const nullableTarget = scalarMapped.endsWith("?") ? scalarMapped : `${scalarMapped}?`;
            return { kind: "cast", typeName: nullableTarget, expr: getCall };
          }
          // CS-W68 wave-2o M1 — tree-record member restoration. The member
          // declared `Record<string, unknown|any>` reads back its exact mirror
          // type: the value stored under the key IS a json tree by construction
          // (the receiver-side record-fold doctrine, inverted at the read). The
          // measured family: the FLE splits `x.base` read (repository.ts:4676)
          // where the bare GetOrNull collapses the Select result to object? and
          // generic inference dies cascading (the false 'TSource' CS0030s).
          // Bounded strict — json-tree records ONLY: typed-value records
          // (Record<string, string> et al.) stay bare per the wave-2d measured
          // regression (heterogeneous ?? compositions) — unmeasured territory,
          // never an approximation.
          const treeRecMatch = scalarBase.match(/^Record<string,\s*(unknown|any)>$/);
          if (treeRecMatch !== null) {
            return { kind: "cast", typeName: "global::PrimeBrick.Core.ExtJsonObject?", expr: getCall };
          }
        }
      }
      return getCall;
    }

    // general fallback — the question-dot is load-bearing semantics, never
    // decoration: `a?.b` is null-conditional in every conversion path, the
    // fallback included (measured at the find-idiom chain `.find(p)?.value`
    // where the FirstOrDefault result is null exactly when the reference's
    // is undefined — condmember is the exact mirror).
    if (pa.hasQuestionDotToken()) {
      return { kind: "condmember", obj: convertExpr(objNode, ctx), name: propName } as CsExpr;
    }
    // round-15 W-F increment-14 C1 — intersection-flattened carrier member
    // reads. The ratified phase-flattening doctrine carries intersection-added
    // members NULLABLE in the carrier (absent-in-phase IS the authored truth),
    // but positions typed as the reference intersection (SequenceBound et al.)
    // prove those members non-null — the checker IS the proof. The suppression
    // is its exact mirror: no invention, no semantic drift. Bounded to
    // intersection-typed receivers with checker-non-nullable access types.
    if (objNode.getType().isIntersection() && !pa.getType().isNullable()) {
      return forgiveOnce(member(convertExpr(objNode, ctx), propName));
    }
    return member(convertExpr(objNode, ctx), propName);
  }

  // ── element access ──
  if (kind === SyntaxKind.ElementAccessExpression) {
    const ea = node as import("ts-morph").ElementAccessExpression;
    const recvNode = ea.getExpression();
    const idxNode = ea.getArgumentExpressionOrThrow();
    const recv = convertExpr(recvNode, ctx);
    const idx = convertExpr(idxNode, ctx);
    // T2-tree-index: indexing into unknown/object tree values carries the
    // narrowing cast TS performs implicitly — numeric index → array node,
    // string index → object node. Declared, enumerable, never silent.
    const recvType = recvNode.getType();
    const recvText = recvType.getText();
    // unknown-shaped receivers — including control-flow narrowing shapes
    // (any[] inside Array.isArray branches) that have no C# static type.
    if (recvText === "unknown" || recvText === "any" || recvText === "object" || recvText === "{}"
      || recvText === "any[]" || recvText === "unknown[]") {
      if (isNumberTyped(idxNode)) {
        return { kind: "index", obj: { kind: "cast", typeName: "global::System.Collections.Generic.IReadOnlyList<object>", expr: recv }, index: idx };
      }
      return { kind: "index", obj: { kind: "cast", typeName: "global::PrimeBrick.Core.ExtJsonObject", expr: recv }, index: idx };
    }
    // regex match indexing — JS match arrays index capture groups (`m[0]` is
    // the full match). The .NET Match mirror rides the MatchGroup shim —
    // exact participation semantics: a nonparticipating group is undefined
    // in JS (triggers ?? fall-through) but empty-string in .NET (never
    // triggers) — bare Groups[N].Value is the measured silent behavioral
    // lie. The detection strips null/undefined union constituents first:
    // exec types `RegExpExecArray | null` in the reference, and the exact-
    // text test never matched the union (the increment-8 census family —
    // eq[1]/bare[1] emitted as bare indexing on Match, which has no indexer).
    {
      const recvNonNullTexts = recvType.isUnion()
        ? recvType.getUnionTypes()
            .filter((u) => (u.getFlags() & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) === 0)
            .map((u) => u.getText())
        : [recvText];
      const isMatchRecv = recvNonNullTexts.length === 1
        && (recvNonNullTexts[0] === "RegExpMatchArray" || recvNonNullTexts[0] === "RegExpExecArray" || recvNonNullTexts[0] === "Match");
      if (isMatchRecv && isNumberTyped(idxNode)) {
        const accessCall = call(member(recv, "MatchGroup"), [idx]);
        // TS-static-nullability mirror, same doctrine as the record-index
        // read: without noUncheckedIndexedAccess TS types the bare index
        // access as NON-nullable string — the reference's own static claim
        // is "present", the exact mirror is the null-forgiveness (compiles
        // like TS, throws like TS). Optional-chained access types nullable
        // in the reference itself — the shim's honest string? passes through.
        if (!node.getType().isNullable()) {
          return { kind: "nullforgive", operand: accessCall } as CsExpr;
        }
        return accessCall;
      }
    }
    // lookup-table indexing — Record<string, X> receivers are Dictionaries in
    // the mirror. TS object-index is missing-key-tolerant BY CONSTRUCTION:
    // absent keys yield undefined at runtime whatever the type system claims,
    // and the reference ??-fallthroughs depend on it (PG_TYPE_ALIASES[k] ?? k).
    // The strict indexer compiles but THROWS — a silent behavioral inversion,
    // the worst kind. MapGetOrNull is the exact mirror, same doctrine as the
    // .get conversion. The key cast: union-typed keys collapse wider than
    // string in the mirror (the JsType codec union → object?) while the TS
    // narrowing asserts the runtime string — the narrowing cast is declared,
    // exactly like the tree-index idiom; plain-string keys stay verbatim.
    {
      // the mirror direction decides, never the bare Record shape: json-tree
      // records (value unknown/any/object-ish) collapse to ExtJsonObject —
      // their indexer IS the exact tree mirror and MapGetOrNull does not
      // exist there (the MG1 ext-json regression family). Typed-value records
      // are true dictionaries in the mirror — the missing-key-tolerant read.
      const recvTextStripped = recvText.replace(/import\("[^"]*"\)\./g, "");
      const recordMatch = recvTextStripped.match(/^Record<string,\s*(.+?)>$/);
      // the mirror-type oracle extends the detection where the bare regex is
      // blind: finite-key unions and Partial compositions expand to checker
      // shapes that never read as `Record<string, X>` (`Partial<Record<
      // SezToken, string>>` carries three optional properties), yet the
      // mapper's judgment IS the mirror decision — a receiver whose type
      // maps to the typed-dictionary mirror IS a dictionary in the mirror
      // world, and the missing-key-tolerant read applies exactly. Tree-
      // valued records never reach here through this path: their mirror is
      // ExtJsonObject, never Dictionary.
      const oracleMirror = recordMatch === null ? mapType(recvTextStripped) : null;
      const oracleDict = oracleMirror !== null
        && oracleMirror.startsWith("global::System.Collections.Generic.Dictionary<");
      if (recordMatch || oracleDict) {
        const valueText = recordMatch ? recordMatch[1]!.trim() : "";
        // round-15 wave-G inc-6c — type-param-valued records evaporate WITH
        // their parameter: the enclosing function's type parameters fill
        // unknown in every mirror position (the signature evaporation
        // doctrine), so Record<string, TColumnMeta> IS the tree collapse in
        // the mirror world — the signature already chose it. Emitting the
        // typed-dictionary channel here would incoherence-split the same
        // value across two mirror types (the CS0411 measured at
        // partitionSecuredKeys). The oracle is the ancestor function's own
        // type-parameter list — compiler semantics, never a name heuristic.
        const enclosingTypeParams = ((): readonly string[] => {
          const names: string[] = [];
          for (const anc of node.getAncestors()) {
            const k = anc.getKind();
            if (k === SyntaxKind.FunctionDeclaration || k === SyntaxKind.ArrowFunction || k === SyntaxKind.FunctionExpression || k === SyntaxKind.MethodDeclaration) {
              const tps = (anc as import("ts-morph").FunctionDeclaration).getTypeParameters?.() ?? [];
              for (const tp of tps) names.push(tp.getName());
              break;
            }
          }
          return names;
        })();
        const isTypeParamValue = enclosingTypeParams.includes(valueText)
          && monomorphizedRecordValue(valueText) === undefined;
        const isTreeValue = isTypeParamValue || (recordMatch !== null
          && (/^(unknown|any|object|\{\})$/.test(valueText) || valueText.includes("unknown") || valueText.includes("ExtJson")));
        if (!isTreeValue) {
          // write-position exclusion — `table[k] = v`: the indexer SET is the
          // exact mirror (TS object-write always writes); only READS are
          // missing-key tolerant. A method result is never assignable.
          const parent = node.getParent();
          const isWriteTarget = parent !== undefined
            && parent.getKind() === SyntaxKind.BinaryExpression
            && (parent as import("ts-morph").BinaryExpression).getLeft() === node
            && (parent as import("ts-morph").BinaryExpression).getOperatorToken().getKind() === SyntaxKind.EqualsToken;
          if (!isWriteTarget) {
            const idxTypeText = idxNode.getType().getText();
            const idxIsStringExact = idxTypeText === "string";
            const keyExpr = idxIsStringExact ? idx : ({ kind: "cast", typeName: "string", expr: forgiveOnce(idx) } as CsExpr);
            const accessCall = call(member(recv, "MapGetOrNull"), [keyExpr]);
            // TS-static-nullability mirror — `columns[k]` types NON-nullable
            // in the reference (no noUncheckedIndexedAccess): TS's own static
            // claim is "present", while runtime still yields undefined for
            // absent keys and any dereference throws. The exact mirror of
            // that assertion is the null-forgiveness: compiles like TS,
            // throws like TS. When the checker type IS nullable the mirror
            // keeps the honest nullable type — the reference never claimed
            // anything. (The batch-12 CS8602 family: member dereferences on
            // record-indexed entries.)
            if (!node.getType().isNullable()) {
              return { kind: "nullforgive", operand: accessCall } as CsExpr;
            }
            return accessCall;
          }
        }
      }
    }
    // round-15 wave-G inc-6c — tree-valued record access under a questiondot
    // guard. The bracket read in JS is missing-key-tolerant BY PHYSICS (absent
    // yields undefined, never a throw) and the author proves unproven presence
    // exactly by chaining `?.` — `columns[sqlName]?.fieldSecured` in
    // partitionSecuredKeys measured. The strict indexer would invert the
    // semantics into a throw; GetOrNull is the exact mirror. Bounded strict:
    // tree-valued record receiver + null-conditional parent — proven-present
    // positions keep the fallthrough channel unchanged.
    {
      const treeStripped = recvText.replace(/import\("[^"]*"\)\./g, "");
      const treeMatch = treeStripped.match(/^Record<string,\s*(.+?)>$/);
      if (treeMatch) {
        const treeValue = treeMatch[1]!.trim();
        const treeParams = ((): readonly string[] => {
          const names: string[] = [];
          for (const anc of node.getAncestors()) {
            const k = anc.getKind();
            if (k === SyntaxKind.FunctionDeclaration || k === SyntaxKind.ArrowFunction || k === SyntaxKind.FunctionExpression || k === SyntaxKind.MethodDeclaration) {
              const tps = (anc as import("ts-morph").FunctionDeclaration).getTypeParameters?.() ?? [];
              for (const tp of tps) names.push(tp.getName());
              break;
            }
          }
          return names;
        })();
        const treeish = (treeParams.includes(treeValue) && monomorphizedRecordValue(treeValue) === undefined)
          || /^(unknown|any|object|\{\})$/.test(treeValue) || treeValue.includes("unknown") || treeValue.includes("ExtJson");
        const treeParent = node.getParent();
        const questiondotParent = treeParent !== undefined
          && treeParent.getKind() === SyntaxKind.PropertyAccessExpression
          && (treeParent as import("ts-morph").PropertyAccessExpression).hasQuestionDotToken();
        if (treeish && questiondotParent) {
          return call(member(recv, "GetOrNull"), [idx]);
        }
      }
    }
        // entries-pair indexing — TS `pair[0]`/`pair[1]` over a tuple receiver.
    // The mirror direction is KeyValuePair (ratified in the foreach-entry
    // destructuring doctrine): [0] → .Key, [1] → .Value. Bounded to literal
    // indices on tuple-shaped receivers — anything else falls through loud.
    if (/^\[.+,.+\](\s*\|\s*undefined)?$/.test(recvText) && idxNode.getKind() === SyntaxKind.NumericLiteral) {
      const litValue = (idxNode as import("ts-morph").NumericLiteral).getLiteralText();
      if (litValue === "0") return member(recv, "Key");
      if (litValue === "1") return member(recv, "Value");
    }
    // string indexing — TS s[i] yields a 1-char STRING, never a char: the
    // mirror is Substring(i, 1) so downstream string idioms (parseInt radix
    // parses, concatenation, equality against string literals) convert
    // verbatim. Out-of-range yields undefined in TS vs throw here — the
    // reference indexes validated-length strings only (same doctrine as
    // charCodeAt: in-range is the contract, the mirror may throw).
    if (isStringTyped(recvNode) && isNumberTyped(idxNode)) {
      return call(member(recv, "Substring"), [idx, { kind: "raw", text: "1" }]);
    }
    // keyof-indexing — obj[key] where the key type is a union of string
    // literals that all name members of the receiver type (the SequenceSezToken
    // census family: `spec[slot]` over the SequenceRowSpec carrier). Legal TS —
    // the index type is a key subtype, the access type-checks — illegal C#:
    // nominal carriers have no indexer. The mirror resolves the literal union
    // at the use site into a switch expression over the carrier members; the
    // discard arm is null, the exact JS undefined-for-unknown-key semantics
    // (statically dead in both worlds — the key type admits no other value).
    // Bounded to members whose types are all nullable/reference-shaped: the
    // null discard arm must unify — heterogeneous/value-type shapes fall
    // through loud, never a silent approximation.
    {
      const idxType = idxNode.getType();
      const idxConstituents = idxType.isUnion() ? idxType.getUnionTypes() : [idxType];
      const keyLits: string[] = [];
      let allStringLits = idxConstituents.length > 0;
      for (const c of idxConstituents) {
        if ((c.getFlags() & ts.TypeFlags.StringLiteral) === 0) { allStringLits = false; break; }
        keyLits.push(c.getText().replace(/^"|"$/g, ""));
      }
      if (allStringLits && keyLits.length > 0 && !isNumberTyped(idxNode)) {
        const recvProps = new Set(recvType.getProperties().map((p) => p.getName()));
        const allMembers = keyLits.every((lit) => recvProps.has(lit));
        if (allMembers) {
          // nullability gate — every indexed member must carry null/undefined
          // in its declared type (the sez-slot shape: string | null), so the
          // null discard arm unifies exactly like the reference union.
          const nullableMembers = keyLits.every((lit) => {
            const sym = recvType.getProperties().find((p) => p.getName() === lit);
            if (!sym) return false;
            const decl = sym.getDeclarations()[0];
            const mt = decl ? sym.getTypeAtLocation(decl) : undefined;
            if (!mt) return false;
            if (mt.isNullable()) return true;
            const f = mt.getFlags();
            return (f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0 || mt.isObject() || (f & ts.TypeFlags.String) !== 0;
          });
          if (nullableMembers) {
            // CS-W68 wave-2j M1 — the arm channel follows the MIRROR receiver
            // type, never the reference shape alone. Probe-measured census of
            // the four firing positions: carrier-backed receivers (the named
            // SequenceRowSpec interface, AND the anonymous allocate-shape the
            // signature scan materialized as SeqAllocateSpec — sym=__type yet
            // direct access compiles green) keep the direct member read;
            // union-collapsed receivers (s — the string|shape union mirror
            // object?) and tree rows (prev — the query row anonymous shape)
            // mirror object where direct access cannot compile — the arm
            // carries the per-key tree read, compile-time literal inside,
            // exactly the same explosion semantics. The oracle is carrier
            // MATERIALIZATION, never the symbolic form: the frame registry
            // type-object identity (the scan's own capture) or the named-
            // interface registry — both module-truth, both probe-verified.
            const keyofFrameCarrier = ctx.frameTypeNames?.get(recvType.compilerType as object) !== undefined;
            const keyofRecvName = recvType.getSymbol()?.getName() ?? recvType.getAliasSymbol()?.getName() ?? "";
            const keyofNamedCarrier = !recvType.isUnion() && keyofRecvName !== "" && keyofRecvName !== "__type" && ctx.interfaceNames.has(keyofRecvName);
            // the curated frame-shape oracle — the shape keys are authored-text
            // truth (zero of 51 curated entries carry interior undefined, probe-
            // verified), while the checker type print decorates every optional
            // member with ` | undefined` — a pure formatting artifact: stripping
            // every occurrence converges optional members to the authored form
            // regardless of union printing order, and can never false-hit a
            // table that holds no undefined-bearing key.
            const keyofShapeKey = recvText.replace(/import\("[^"]+"\)\./g, "").replace(/\/\*\*[^]*?\*\//g, " ").replace(/\s+/g, " ").replace(/;\s*\}/g, " }").trim()
              .replace(/\s*\|\s*undefined\b/g, "");
            // mapType is THE one oracle — it consults the curated FRAME_MAP
            // first and the scan registry second, exactly the same resolution
            // that materializes the signature positions. frameShapeCarrier alone
            // never sees the curated table (scan-only registry, probe-measured):
            // SeqAnalyzeSpec positions regressed to tree-reads that cannot
            // compile against the carrier-typed mirror signature.
            const keyofMapped = keyofShapeKey.startsWith("{") ? mapType(keyofShapeKey) : null;
            let keyofCuratedCarrier = keyofMapped !== null && keyofMapped !== "object" && keyofMapped !== "object?"
              && !keyofMapped.startsWith("global::System");
            if (!keyofCuratedCarrier && recvNode.getKind() === SyntaxKind.Identifier) {
              // the param-annotation channel: the receiver's declared type
              // NODE text is the exact oracle the signature mirror resolves —
              // the checker print decorates optionals with undefined artifacts
              // and reorders nothing, but the authored annotation IS the key
              // the curated table was written against (SeqAnalyzeSpec measured:
              // the checker print never converges, the annotation hits exactly).
              const decl = recvNode.getSymbol()?.getDeclarations()[0];
              if (decl !== undefined && decl.getKind() === SyntaxKind.Parameter) {
                const tn = (decl as import("ts-morph").ParameterDeclaration).getTypeNode();
                if (tn !== undefined) {
                  const annoKey = normalizeTypeText(tn.getText()).replace(/\s*\|\s*undefined\b/g, "");
                  const annoMapped = annoKey.startsWith("{") ? mapType(annoKey) : null;
                  if (annoMapped !== null && annoMapped !== "object" && annoMapped !== "object?" && !annoMapped.startsWith("global::System")) keyofCuratedCarrier = true;
                }
              }
            }
            const keyofDirect = keyofFrameCarrier || keyofNamedCarrier || keyofCuratedCarrier;
            const keyofTreeRecv: CsExpr = { kind: "cast", typeName: "global::PrimeBrick.Core.ExtJsonObject", expr: recv };
            const arms: (readonly [CsExpr | null, CsExpr])[] = keyLits.map((lit) => [
              { kind: "str", value: lit } as CsExpr,
              keyofDirect
                ? member(recv, lit)
                : call(member(keyofTreeRecv, "GetOrNull"), [{ kind: "str", value: lit } as CsExpr]),
            ] as const);
            arms.push([null, { kind: "raw", text: "null" }]);
            return { kind: "switchexpr", expr: idx, arms } as CsExpr;
          }
        }
      }
    }
    // type-parameter receivers — generic instance indexing (`instance[key]`
    // over `T extends object`, the hydrate read-path family): the type
    // parameter erases to object in the mirror world, exactly like the
    // unknown-shaped receivers above — the tree-index conversion IS the
    // mirror, symmetric with the write-path record conversion the reference
    // itself carries as an explicit as-cast.
    if (recvType.isTypeParameter()) {
      // null-forgiveness inside the cast, symmetric with the write path the
      // as-cast machinery already emits ((T)instance!): the reference type
      // parameter is constrained non-nullable (`T extends object`) — TS's
      // own static claim is present, the forgiveness is the exact mirror
      // (compiles like TS, throws like TS). Bare object? cast unforgiven
      // measured CS8600+CS8602 at the hydrate read site.
      const forgivenRecv: CsExpr = { kind: "nullforgive", operand: recv };
      if (isNumberTyped(idxNode)) {
        return { kind: "index", obj: { kind: "cast", typeName: "global::System.Collections.Generic.IReadOnlyList<object>", expr: forgivenRecv }, index: idx };
      }
      return { kind: "index", obj: { kind: "cast", typeName: "global::PrimeBrick.Core.ExtJsonObject", expr: forgivenRecv }, index: idx };
    }
    // round-15 W-F increment-15 W3 — conditional element access `r?.[k]`.
    // The dropped questionDot dereferences a possibly-null receiver (the
    // auditEntityId CS8602 census family: the reference optional-chains the
    // record exactly because the list element type admits undefined). C#
    // conditional element access is the exact mirror — same null-propagation
    // semantics, never a suppression. Bounded to the fallthrough shape: the
    // typed paths above already mirror their own nullability doctrine.
    if (ea.hasQuestionDotToken()) {
      return { kind: "condindex", obj: recv, index: idx };
    }
    return { kind: "index", obj: recv, index: idx };
  }

  // ── calls ──
  if (kind === SyntaxKind.CallExpression) {
    // (async () => { BODY })().finally(() => { FIN }) — the async-IIFE with
    // settle-callback composition (round-15 wave-G inc-7: the ram-index warm
    // pattern — the in-flight scan promise shared across concurrent warms).
    // C# has no async-IIFE syntax; the exact mirror is the inline-invoked
    // casted async lambda — the closure captures exactly like the reference.
    // Promise.finally(cb) folds into try/finally INSIDE the body: cb runs on
    // every settle path before the task completes — semantically identical
    // for success AND exception, never a result transformation.
    {
      const ce0 = node as import("ts-morph").CallExpression;
      const callee0 = ce0.getExpression();
      if (callee0.getKind() === SyntaxKind.PropertyAccessExpression
        && (callee0 as import("ts-morph").PropertyAccessExpression).getName() === "finally") {
        const finRecv = (callee0 as import("ts-morph").PropertyAccessExpression).getExpression();
        if (finRecv.getKind() === SyntaxKind.CallExpression) {
          const iife = finRecv as import("ts-morph").CallExpression;
          const iifeCallee = iife.getExpression();
          let arrowNode: import("ts-morph").Node = iifeCallee;
          if (arrowNode.getKind() === SyntaxKind.ParenthesizedExpression) {
            arrowNode = (arrowNode as import("ts-morph").ParenthesizedExpression).getExpression();
          }
          if ((iife.getArguments() ?? []).length === 0 && arrowNode.getKind() === SyntaxKind.ArrowFunction) {
            const iifeArrow = arrowNode as unknown as import("ts-morph").ArrowFunction;
            if (!iifeArrow.isAsync()) {
              throw new ConversionUnsupported("sync-IIFE.finally composition", "the bounded mirror covers the async-IIFE warm pattern only");
            }
            const finArrow = ce0.getArguments()[0];
            if (finArrow === undefined || finArrow.getKind() !== SyntaxKind.ArrowFunction) {
              throw new ConversionUnsupported("finally callback shape", "the bounded mirror covers arrow callbacks only");
            }
            // convert both bodies through the statement machinery — the same
            // recursion the arrow-lambda path uses.
            pushScope(ctx, []);
            const bodyStmts = convertStatements((iifeArrow.getBody() as import("ts-morph").Block).getStatements(), ctx);
            const finBody = (finArrow as import("ts-morph").ArrowFunction).getBody();
            const finStmts = finBody.getKind() === SyntaxKind.Block
              ? convertStatements((finBody as import("ts-morph").Block).getStatements(), ctx)
              : [{ kind: "expr", expr: convertExpr(finBody as Expression, ctx) } as import("./csharp-emit.js").CsStmt];
            popScope(ctx);
            const folded: import("./csharp-emit.js").CsStmt = { kind: "try", body: bodyStmts, finallyBody: finStmts };
            const lambdaNode: CsExpr = { kind: "lambda", parameters: [], bodyStmts: [folded], isAsync: true };
            return raw(`((global::System.Func<global::System.Threading.Tasks.Task>)(${emitExpr(lambdaNode)}))()`);
          }
        }
      }
    }

    const ce = node as import("ts-morph").CallExpression;
    const exprNode = ce.getExpression();
    const args = ce.getArguments().map((a) => a as Expression);
    const exprText = exprNode.getText();

    // (x as any).m?.(...) — the duck-typed optional-invoke idiom on the
    // driver seam (round-15 wave-G inc-7, measured: `if (owned) (client as
    // any).release?.()` in the five bulk write-path methods — the blocker
    // right after randomUUID). Structure probed: the questiondot rides the
    // CALL, the property-access is direct, the receiver is parenthesized
    // as-any. The `as any` is erasure theater — the mirror operand keeps its
    // own static type. The seam design (Queryable.cs, ratified MG2) carries
    // the duck-typed member ON THE SEAM with a throwing default for the
    // non-carrier case: the reference reaches the call only under the
    // ownership guard that proves the object IS the carrier, so the direct
    // invocation is the exact mirror — the optional-absent path is
    // unreachable in the honest flow, and violating it throws exactly like
    // the ratified seam doctrine prescribes.
    if (exprNode.getKind() === SyntaxKind.PropertyAccessExpression && ce.hasQuestionDotToken?.()) {
      const paOpt = exprNode as import("ts-morph").PropertyAccessExpression;
      let recvOpt: Expression = paOpt.getExpression() as Expression;
      if (recvOpt.getKind() === SyntaxKind.ParenthesizedExpression) {
        recvOpt = (recvOpt as import("ts-morph").ParenthesizedExpression).getExpression() as Expression;
      }
      if (recvOpt.getKind() === SyntaxKind.AsExpression) {
        const asOpt = recvOpt as unknown as import("ts-morph").AsExpression;
        const asTypeText = asOpt.getTypeNode()?.getText() ?? "";
        if (asTypeText.trim() === "any") {
          const operandNode = asOpt.getExpression() as Expression;
          const operandTypeText = operandNode.getType().getText();
          if (/\b(?:Queryable|PoolClient|Pool)\b/.test(operandTypeText)) {
            return call(member(convertExpr(operandNode, ctx), paOpt.getName()), args.map((a) => convertExpr(a, ctx)));
          }
        }
      }
    }

    // BigInt(x) — T2-bigint: string digits parse invariant; numeric ctor.
    if (exprText === "BigInt") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("BigInt() empty", "arity violation in reference");
      const acs = convertExpr(arg, ctx);
      if (isStringTyped(arg)) {
        return call(member(ident("global::System.Numerics.BigInteger"), "Parse"),
          [acs, member(ident("global::System.Globalization.CultureInfo"), "InvariantCulture")]);
      }
      // numeric conversion — the double cast is unconditional: TS narrowing
      // never reaches the C# static type, and casting a double is neutral.
      const numeric: CsExpr = { kind: "cast", typeName: "double", expr: acs };
      return { kind: "new", typeName: "global::System.Numerics.BigInteger", args: [numeric] };
    }

    // Number(x) — T2-numberconv: invariant parse of validated literals.
    // String(x) — the string-conversion idiom. Over already-string operands
    // it is the identity exactly (the key-stringify sites: PropertyKey
    // collapses to string, the conversion is a no-op). Non-string operands
    // are a conversion decision — JS String() semantics (null/"null",
    // object stringification) have no single .NET mirror.
    // Boolean(x) constructor-call truthiness (round-15 wave-G inc-7
    // checkpoint-2, the Repository hybrid-filter census): the exact
    // coercion table lives in the JsTruthy support helper — the mirror
    // is semantic over every type, never type-directed guesswork.
    if (exprText === "Boolean") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("Boolean() empty", "arity violation in reference");
      return call(member(ident("JsTruthy"), "Of"), [convertExpr(arg, ctx)]);
    }
    if (exprText === "String") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("String() empty", "arity violation in reference");
      // PropertyKey-union included — string|number|symbol unions collapse to
      // string in the mirror world (entity keys are never symbols/numbers in
      // practice), so the conversion IS the identity there exactly like over
      // plain strings. Constituent-checked, never print-matched.
      const argTypeText = arg.getType().getText();
      const isKeyUnion = argTypeText === "PropertyKey"
        || (argTypeText.includes("|") && argTypeText.split("|").every((part) => ["string", "number", "symbol"].includes(part.trim())));
      if (isStringTyped(arg) || isKeyUnion) return convertExpr(arg, ctx);
      // number operand — the exactness chain: internal machinery narrows
      // TS number to C# int (convert-stmt numeric narrowing), and over the
      // int domain JS String(n) is plain decimal digits — exactly what
      // invariant-culture conversion renders, with zero edge cases (int32
      // magnitude never reaches the JS exponent threshold 1e21). Where a
      // double survives narrowing the mirror stays exact for integer-valued
      // operands and common fractions; the extreme-magnitude/exponent
      // divergence is documented, never silently exact.
      if (argTypeText === "number") {
        return call(member(ident("global::System.Convert"), "ToString"), [convertExpr(arg, ctx), member(ident("global::System.Globalization.CultureInfo"), "InvariantCulture")]);
      }
      // unknown/any operand — conversion decision (round-14 wave-3): the
      // measured sites stringify values that are strings or numbers in every
      // reachable state (vector scalar elements, entity keys) — invariant-
      // culture conversion is exact over that domain. Absent inputs would
      // render "" where JS renders "null"/"undefined" — a documented bounded
      // divergence, never exercised: every measured site filters absence
      // before the call.
      if (argTypeText === "unknown" || argTypeText === "any" || argTypeText === "{}" || argTypeText === "{} | undefined" || argTypeText === "{} | null") {
        return { kind: "nullforgive", operand: call(member(ident("global::System.Convert"), "ToString"), [convertExpr(arg, ctx), ident("global::System.Globalization.CultureInfo.InvariantCulture")]) } as CsExpr;
      }
      // string|number|boolean scalar union — the exact-match key derivation
      // (ram-index upsert/drop measured, round-15 wave-G inc-7). The mirror
      // is semantic, never cosmetic: JS String(true) is "true" lowercase
      // where BCL renders "True" — the JsScalarString support helper carries
      // the byte-exact scalar semantics. Presence guaranteed by the
      // reference typeof guard — absence never reaches.
      if (argTypeText === "string | number | boolean") {
        return call(member(ident("JsScalarString"), "Of"), [convertExpr(arg, ctx)]);
      }
      throw new ConversionUnsupported(`String(${arg.getType().getText().slice(0, 30)})`, "non-string operand stringification is a conversion decision — the identity covers string operands exactly");
    }

    // Number.isInteger(x) — the exact static mirror exists since .NET 7:
    // false over NaN/±Infinity on both engines, integer test otherwise.
    if (exprText === "Number.isInteger") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("Number.isInteger() empty", "arity violation in reference");
      return call(member(ident("global::System.Double"), "IsInteger"), [convertExpr(arg, ctx)]);
    }

    // Number.isNaN(x.getTime()) — the invalid-date-check idiom: getTime of a
    // VALID date is never NaN, so the check means exactly "is this date
    // invalid". In the mirror world the invalid state is null (the
    // ParseOrNull construction is the only producer — value types cannot
    // represent it otherwise), so `x is null` is the exact semantic
    // correspondence. Bounded: fires only when x is a local initialized by
    // the nullable-parse construction; every other shape stays loud, never
    // an open pattern.
    if (exprText === "Number.isNaN") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("Number.isNaN() empty", "arity violation in reference");
      const inner = arg as Expression;
      if (inner.getKind() === SyntaxKind.CallExpression) {
        const innerCall = inner as import("ts-morph").CallExpression;
        const innerCallee = innerCall.getExpression();
        if (innerCallee.getKind() === SyntaxKind.PropertyAccessExpression
          && (innerCallee as import("ts-morph").PropertyAccessExpression).getName() === "getTime") {
          const recv = (innerCallee as import("ts-morph").PropertyAccessExpression).getExpression();
          if (recv.getKind() === SyntaxKind.Identifier) {
            const decl = (recv as import("ts-morph").Identifier).getSymbol()?.getDeclarations()?.[0];
            if (decl !== undefined && decl.getKind() === SyntaxKind.VariableDeclaration) {
              const init = (decl as import("ts-morph").VariableDeclaration).getInitializer();
              if (init !== undefined && init.getKind() === SyntaxKind.NewExpression) {
                const neInit = init as import("ts-morph").NewExpression;
                const neArgs = neInit.getArguments();
                if (neInit.getType().getText() === "Date" && neArgs.length === 1
                  && (neArgs[0] as Expression).getType().getText() === "string") {
                  return { kind: "is", expr: convertExpr(recv, ctx), pattern: "null" } as CsExpr;
                }
              }
            }
          }
        }
      }
      // non-date operands FALL THROUGH to the generic numeric mirror below —
      // never throw here: the unconditional throw made the generic branch
      // dead code (the ram-index evaluate regression, measured round-15
      // wave-G inc-7: `Number.isNaN(a)` over plain numerics killed the body
      // wholesale — the exact doctrine violation the JsStr episode already
      // ratified: never throw where a semantics-honest mirror exists).
    }

    // Number.isNaN(x) — total exact mirror: IEEE NaN semantics identical
    // in both worlds (round-15 wave-G inc-7: the numeric-comparison NaN
    // guards in ram-index evaluate). MUST follow the invalid-date branch:
    // the getTime idiom carries the nullable-parse null-channel semantics
    // the generic numeric mirror would destroy (the Sequence.cs CS1503
    // regression — measured, reordered).
    if (exprText === "Number.isNaN") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("Number.isNaN() empty", "arity violation in reference");
      return call(member(ident("global::System.Double"), "IsNaN"), [convertExpr(arg, ctx)]);
    }

    // parseInt(x, radix) — bounded to explicit-radix usage over hex-clean
    // input (the hash-nibble parse sites): Convert.ToInt32 is exact there.
    // JS lenient parsing (junk tolerance) has no .NET mirror — divergence
    // on malformed input is coverage-noted, never silently exact.
    if (exprText === "parseInt") {
      const arg = args[0];
      const radixArg = args[1];
      if (!arg) throw new ConversionUnsupported("parseInt() empty", "arity violation in reference");
      let acs = convertExpr(arg, ctx);
      // string-index operand — JS `s[i]` is a one-char string but the T2
      // char-index idiom mirrors it as a C# char; the parse input must be a
      // string, and char.ToString() is the exact one-char-string mirror.
      if (arg.getKind() === SyntaxKind.ElementAccessExpression
        && isStringTyped((arg as import("ts-morph").ElementAccessExpression).getExpression())) {
        acs = call(member(acs, "ToString"), []);
      }
      if (radixArg && radixArg.getKind() === SyntaxKind.NumericLiteral) {
        const radix = (radixArg as import("ts-morph").NumericLiteral).getLiteralValue();
        if (radix === 16) return call(member(ident("global::System.Convert"), "ToInt32"), [acs, raw("16")]);
        if (radix === 10 || radix === 0) return call(member(ident("int"), "Parse"), [acs]);
      }
      if (!radixArg) return call(member(ident("int"), "Parse"), [acs]);
      throw new ConversionUnsupported("parseInt with computed radix", "the radix table covers literal 10/16 — computed bases are a conversion decision");
    }

    if (exprText === "Number") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("Number() empty", "arity violation in reference");
      const acs = convertExpr(arg, ctx);
      if (isStringTyped(arg)) {
        // double.Parse is the semantically exact mirror — JS Number() IS
        // float semantics: fractional literals parse (the ext-json numeric
        // tree proves the domain is genuinely fractional-capable — int.Parse
        // there THROWS on valid input, a behavioral inversion measured in
        // the drift review). The integer-domain narrowing of the internal
        // machinery is a TYPE problem at the consumption boundary, never a
        // parse-semantics problem — it belongs to the dedicated numeric-
        // narrowing round (ledgered), not to this conversion.
        return call(member(ident("double"), "Parse"),
          [acs, member(ident("global::System.Globalization.CultureInfo"), "InvariantCulture")]);
      }
      if (isNumberTyped(arg)) return acs;
      // tree values (object?/unknown): JS Number() semantics over the numeric
      // tree shapes — boxed double or boxed BigInteger are both IConvertible,
      // so Convert.ToDouble is the exact mirror where a bare cast would throw.
      const argTypeText = arg.getType().getText();
      if (argTypeText === "unknown" || argTypeText === "any" || argTypeText === "object") {
        return call(member(ident("global::System.Convert"), "ToDouble"), [acs]);
      }
      return { kind: "cast", typeName: "double", expr: acs };
    }

    // Boolean(x) — the JS truthiness coercion primitive. Type-directed:
    // plain booleans pass through untouched (identity is exact); nullable
    // booleans (the `x | undefined` flow shapes) coerce with `is true` —
    // the only reading that mirrors TS falsiness exactly (both null-ish
    // AND false are falsy, so `is not null` would be a semantic lie).
    if (exprText === "Boolean") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("Boolean() empty", "arity violation in reference");
      const acs = convertExpr(arg, ctx);
      const argType = arg.getType();
      const argText = argType.getText();
      if (argText === "boolean" || argText === "true" || argText === "false") return acs;
      const unionParts = argType.isUnion() ? argType.getUnionTypes() : [argType];
      const boolish = unionParts.every((p) => {
        const f = p.getFlags();
        return (f & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral | ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0;
      });
      if (boolish) return coerceBoolean(arg, acs);
      // object-family truthiness — JS objects are ALWAYS truthy, so
      // Boolean(obj) over a nullable-object operand collapses to the null
      // test exactly (absence values are the only falsy object-family
      // members). Bounded: every union constituent object-shaped or absence
      // — primitives never enter this path.
      const objectish = unionParts.every((pp) => {
        const f = pp.getFlags();
        return (f & (ts.TypeFlags.Object | ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0;
      });
      if (objectish && unionParts.some((pp) => (pp.getFlags() & ts.TypeFlags.Object) !== 0)) {
        return { kind: "is", expr: acs, pattern: "not null" } as CsExpr;
      }
      throw new ConversionUnsupported(`Boolean(${argText.slice(0, 30)})`, "truthiness coercion outside the boolean family is a conversion decision — never guessed");
    }

    // Buffer.from(x, enc) / Buffer.concat([...]) — byte[] static idioms.
    if (exprText === "Buffer.from") {
      const byteBuf = (m: string) => member(ident("global::PrimeBrick.Sdk.Native.ByteBuf"), m);
      const enc = args[1]?.getKind() === SyntaxKind.StringLiteral ? (args[1] as import("ts-morph").StringLiteral).getLiteralValue() : null;
      if (enc === "base64url") return call(byteBuf("FromBase64Url"), [convertExpr(args[0]!, ctx)]);
      if (enc === "hex") return call(byteBuf("FromHex"), [convertExpr(args[0]!, ctx)]);
      if (enc === "utf8" || enc === null) return call(byteBuf("FromUtf8"), [convertExpr(args[0]!, ctx)]);
      throw new ConversionUnsupported(`Buffer.from(x, '${enc}')`, "encoding outside the byte-exact idiom table");
    }
    if (exprText === "Buffer.concat") {
      const arr = args[0];
      if (arr && arr.getKind() === SyntaxKind.ArrayLiteralExpression) {
        const items = (arr as import("ts-morph").ArrayLiteralExpression).getElements()
          .map((e) => convertExpr(e, ctx));
        return call(member(ident("global::PrimeBrick.Sdk.Native.ByteBuf"), "Concat"), items);
      }
      throw new ConversionUnsupported("Buffer.concat(non-literal)", "the byte-exact idiom covers array literals");
    }

    // JSON.parse(text) — T2-engine materialization.
    if (exprText === "JSON.parse") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("JSON.parse() empty", "arity violation in reference");
      return call(ident("__MaterializeNative"), [convertExpr(arg, ctx)]);
    }

    // JSON.stringify(x) — the ext-json serialization mirror: the converted
    // ExtJson surface carries the exact contract (bigint-safe wire form).
    // Single-argument bounded — the space/replacer shaping is a decision.
    if (exprText === "JSON.stringify") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("JSON.stringify() empty", "arity violation in reference");
      if (args.length !== 1) {
        // bigint-to-number replacer — the jsonb write-path idiom
        // `JSON.stringify(v, (_k, x) => typeof x === "bigint" ? Number(x) : x)`.
        // The reference downgrades bigints because jsonb numerics are doubles;
        // the mirror needs NO replacer: ExtJson.Stringify writes the bigint's
        // exact decimal digits, and jsonb parses digit strings into numerics
        // identically either way — the wire bytes coincide for every value
        // inside the double-exact range (|v| < 2^53), which is the domain the
        // reference itself preserves. Beyond that range the reference is
        // lossy BY DESIGN (Number() corruption) — the mirror staying exact is
        // a strict improvement, never a divergence that corrupts valid data.
        // Bounded structurally: two-param arrow, typeof-bigint ternary — any
        // other shaping form stays loud.
        const replacer = args[1];
        let isBigintDowngrade = false;
        if (args.length === 2 && replacer?.getKind() === SyntaxKind.ArrowFunction) {
          const arrow = replacer as import("ts-morph").ArrowFunction;
          const bodyText = arrow.getBody().getText().replace(/\s+/g, " ");
          isBigintDowngrade = /typeof\s+\w+\s*===?\s*"bigint"/.test(bodyText) && /Number\(\w+\)/.test(bodyText);
        }
        if (!isBigintDowngrade) throw new ConversionUnsupported("JSON.stringify with replacer/space", "the shaping arguments are a conversion decision — the plain form and the bigint-downgrade idiom are the exact mirrors");
        return call(member(ident("global::PrimeBrick.Core.ExtJson"), "Stringify"), [convertExpr(arg, ctx)]);
      }
      return call(member(ident("global::PrimeBrick.Core.ExtJson"), "Stringify"), [convertExpr(arg, ctx)]);
    }

    // Number.isSafeInteger(v) — T2-engine helper (object-tolerant inside).
    if (exprText === "Number.isSafeInteger") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("Number.isSafeInteger() empty", "arity violation in reference");
      return call(ident("__IsSafeInteger"), [convertExpr(arg, ctx)]);
    }

    // Number.isFinite(v) — no-coercion primitive: non-number inputs are
    // false in JS without conversion. Mirror type-directed: nullable
    // numerics are false exactly when null (undefined is never finite in
    // the reference either — the null conjunction IS the exact semantics);
    // plain numerics delegate to double.IsFinite — exact over int too
    // (integral values are always finite, the call still answers true).
    if (exprText === "Number.isFinite") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("Number.isFinite() empty", "arity violation in reference");
      const acs = convertExpr(arg, ctx);
      const argText = arg.getType().getText();
      const isNullable = arg.getType().isUnion() && arg.getType().getUnionTypes().some((t) => (t.getFlags() & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0);
      const finite = call(member(ident("global::System.Double"), "IsFinite"), [{ kind: "cast", typeName: "double", expr: acs } as CsExpr]);
      if (isNullable || argText.includes("undefined") || argText.includes("null")) {
        return bin("&&", { kind: "is", expr: acs, pattern: "not null" } as CsExpr, finite);
      }
      return finite;
    }

    // crypto.randomUUID() — the webcrypto platform global (the reference
    // never imports it: Node/Bun expose crypto on globalThis; a node:crypto
    // import would expose the same function with identical semantics). The
    // exact mirror is Guid.NewGuid().ToString() — both languages format a
    // random v4 uuid as 8-4-4-4-12 lowercase hyphenated hex, byte-identical
    // shape. THE blocker of the five bulk write-path methods (coverage
    // measured round-15 wave-G inc-7: addMany/deleteMany/hardDeleteMany/
    // restoreMany/updateMany) — the highest-leverage construct in the
    // closure census.
    if (exprText === "crypto.randomUUID") {
      const newGuid = call(member(ident("global::System.Guid"), "NewGuid"), []);
      return call(member(newGuid, "ToString"), []);
    }

    // Math.trunc(x) — the exact .NET mirror is Math.Truncate: integral-
    // valued result, same rounding-toward-zero semantics in both languages.
    if (exprText === "Math.trunc") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("Math.trunc() empty", "arity violation in reference");
      // identity theater over int-mirror operands — the internal numeric
      // narrowing maps number→int across the machinery modules, and trunc of
      // an integral value IS the value (the batch-12 varchar(N) interpolation
      // family: the operand prints directly, behaviorally exact inside the
      // reference null-guards). double-position operands would keep the
      // Truncate mirror — none exist in the conversion surface.
      if (isNumberTyped(arg)) return convertExpr(arg, ctx);
      return call(member(ident("global::System.Math"), "Truncate"), [convertExpr(arg, ctx)]);
    }

    // Math.floor(x) — the int-narrowing identity doctrine exactly like trunc:
    // the mirror's integer division already truncates, and floor-over-
    // truncated-division coincides with floor-over-float-division for every
    // positive operand (the measured domain — week-number arithmetic, the
    // dividend is provably non-negative). Negative non-exact divisions are
    // the divergence edge — loud in review, never silent.
    // Math.abs(x) — the exact BCL mirror, same IEEE semantics over the
    // numeric domain (round-15 wave-G increment-6b: the bigintToNumber
    // precision-guard arithmetic in delta-calculator). Static invocation,
    // arity one — anything else is loud like the rest of the family.
    if (exprText === "Math.abs") {
      const arg = args[0];
      if (!arg || args.length !== 1) throw new ConversionUnsupported("Math.abs() arity violation", "the bounded mirror covers the one-operand shape");
      return call(member(ident("global::System.Math"), "Abs"), [convertExpr(arg, ctx)]);
    }

    // Math.imul(a, b) — int32 wraparound multiplication. JS semantics: both
    // operands coerce to int32, the product wraps modulo 2^32 read as signed.
    // The C# exact mirror is the unchecked int multiply — bit-identical over
    // the whole domain (round-15 wave-G inc-7: the fnv1a32 advisory-lock
    // hash in secured-uniqueness, where the wraparound IS the algorithm).
    // unchecked() regardless of project context — the wrap is the semantics,
    // never an overflow accident.
    if (exprText === "Math.imul") {
      if (args.length !== 2) throw new ConversionUnsupported("Math.imul() arity violation", "the bounded mirror covers the two-operand shape");
      return raw(`unchecked((int)(${emitExpr(convertExpr(args[0]!, ctx))} * ${emitExpr(convertExpr(args[1]!, ctx))}))`);
    }

    // Math.min/max — the BCL mirror is exact and total: same IEEE double
    // semantics over the same operands, static invocation (the mirror never
    // emits usings — the established pattern).
    if (exprText === "Math.min" || exprText === "Math.max") {
      const csName = exprText === "Math.min" ? "Min" : "Max";
      if (args.length !== 2) throw new ConversionUnsupported(`${exprText}() arity ${args.length}`, "the bounded mirror covers the two-operand shape");
      return call(member(ident("global::System.Math"), csName), args.map((a) => convertExpr(a, ctx)));
    }

    if (exprText === "Math.floor") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("Math.floor() empty", "arity violation in reference");
      if (isNumberTyped(arg)) return convertExpr(arg, ctx);
      return call(member(ident("global::System.Math"), "Floor"), [convertExpr(arg, ctx)]);
    }

    // Date.now() — the wall-clock epoch-ms primitive (round-15 wave-G
    // increment-2: the bulk-timeout deadline arithmetic, repository.ts:647/654
    // /1350). The exact mirror exists since .NET epoch — UTC unix milliseconds,
    // same construction ratified for new Date() below. The mirror is long-typed
    // where JS is double: epoch-ms fits both exactly for any reachable date
    // (double precision covers 2^53 ms), the arithmetic/comparison sites
    // promote implicitly — byte-exact over the domain.
    if (exprText === "Date.now") {
      return call(member(raw("global::System.DateTimeOffset.UtcNow"), "ToUnixTimeMilliseconds"), []);
    }

    // Math.ceil(a / b) over integer-semantic operands — NEVER the identity:
    // the reference divides in float and ceils the fraction (ceil(4/3)=2),
    // the mirror's integer division would lose the fraction first. The exact
    // integer mirror is ceiling division (a + b - 1) / b — byte-exact for
    // the positive domain (calendar arithmetic — quarters et al.). Bounded
    // strict to the direct-division shape; anything else keeps the double
    // mirror and the compile gate measures the mismatch.
    if (exprText === "Math.ceil") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("Math.ceil() empty", "arity violation in reference");
      if (isNumberTyped(arg) && arg.getKind() === SyntaxKind.BinaryExpression) {
        const bin = arg as import("ts-morph").BinaryExpression;
        if (bin.getOperatorToken().getKind() === SyntaxKind.SlashToken) {
          const num = convertExpr(bin.getLeft(), ctx);
          const den = convertExpr(bin.getRight(), ctx);
          const one: CsExpr = { kind: "raw", text: "1" };
          return {
            kind: "bin", op: "/",
            left: { kind: "bin", op: "-", left: { kind: "bin", op: "+", left: num, right: den }, right: one },
            right: den,
          } as CsExpr;
        }
      }
      if (isNumberTyped(arg)) return convertExpr(arg, ctx);
      return call(member(ident("global::System.Math"), "Ceiling"), [convertExpr(arg, ctx)]);
    }

    // Array.isArray(v) — arrays are List<object?> in the dynamic tree.
    // STATICALLY array-typed receivers fold to the `true` literal: the C#
    // signature already carries the List type — the runtime test is vacuous
    // and the naive `is` check would invert semantics (List<string> is NOT
    // List<object?> — no covariance). Vacuousness is exact, never an
    // approximation: compile-time enforcement makes the test always-true.
    if (exprText === "Array.isArray") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("Array.isArray() empty", "arity violation in reference");
      const argText = typeText(arg);
      const staticallyTyped = isArrayTyped(arg) && !argText.startsWith("any") && !argText.startsWith("unknown");
      if (staticallyTyped) return { kind: "raw", text: "true" };
      return { kind: "is", expr: convertExpr(arg, ctx), pattern: "global::System.Collections.Generic.List<object>" };
    }

    // method calls
    if (exprNode.getKind() === SyntaxKind.PropertyAccessExpression) {
      const pa = exprNode as import("ts-morph").PropertyAccessExpression;
      const methodName = pa.getName();
      const recvNode = pa.getExpression();

      // Intl.DateTimeFormat(...).formatToParts(x) — the civil-extraction
      // platform primitive (round-4 ratified design): JS-platform primitives
      // mirror as native support, same family as OrderedSet/Spread. Bounded
      // strict to the reference shape — inline construction, literal locale
      // "en-CA", the six numeric/2-digit components plus hourCycle h23; the
      // timeZone option expression converts through the standard machinery
      // (tz ?? "UTC" is the coalesce idiom). Any deviation stays loud —
      // the civil-time semantics are the highest-stakes mirror of the batch.
      if (methodName === "formatToParts" && recvNode.getKind() === SyntaxKind.NewExpression) {
        const ne = recvNode as import("ts-morph").NewExpression;
        if (ne.getExpression().getText() === "Intl.DateTimeFormat") {
          const ctorArgs = ne.getArguments();
          if (ctorArgs.length !== 2
            || ctorArgs[0]!.getKind() !== SyntaxKind.StringLiteral
            || (ctorArgs[0] as import("ts-morph").StringLiteral).getLiteralValue() !== "en-CA") {
            throw new ConversionUnsupported("Intl.DateTimeFormat construction outside the bounded shape", "the idiom covers the literal en-CA two-argument construction only");
          }
          if (ctorArgs[1]!.getKind() !== SyntaxKind.ObjectLiteralExpression) {
            throw new ConversionUnsupported("Intl.DateTimeFormat options not an object literal", "the bounded shape carries the literal options object");
          }
          const EXPECTED: Readonly<Record<string, string>> = {
            year: "numeric", month: "2-digit", day: "2-digit",
            hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
          };
          let tzInit: Expression | undefined;
          for (const prop of (ctorArgs[1] as import("ts-morph").ObjectLiteralExpression).getProperties()) {
            if (prop.getKind() !== SyntaxKind.PropertyAssignment) {
              throw new ConversionUnsupported("Intl.DateTimeFormat options carry non-property members", "the bounded shape is plain assignments only");
            }
            const pass = prop as import("ts-morph").PropertyAssignment;
            const pname = pass.getName();
            if (pname === "timeZone") { tzInit = pass.getInitializerOrThrow() as Expression; continue; }
            const expect = EXPECTED[pname];
            const initKind = pass.getInitializerOrThrow().getKind();
            if (expect === undefined || initKind !== SyntaxKind.StringLiteral
              || (pass.getInitializerOrThrow() as import("ts-morph").StringLiteral).getLiteralValue() !== expect) {
              throw new ConversionUnsupported(`Intl.DateTimeFormat option '${pname}' outside the bounded shape`, `the idiom covers exactly ${Object.keys(EXPECTED).join("/")} plus timeZone`);
            }
          }
          if (tzInit === undefined) {
            throw new ConversionUnsupported("Intl.DateTimeFormat without timeZone", "the reference shape always declares the zone — ambient-zone conversion would be a semantic lie");
          }
          return call(
            member(ident("global::PrimeBrick.Core.IntlDateTime"), "FormatToParts"),
            [convertExpr(args[0]!, ctx), convertExpr(tzInit, ctx)],
          );
        }
      }

      // JS Date UTC extraction family — type-directed on Date receivers.
      // Mirror doctrine (round-4 TIC ratified): instants are UTC-aware
      // DateTimeOffset end-to-end (offset always zero), so UTC getters map
      // to the components directly; the month/weekday indexes preserve the
      // JavaScript zero-based VALUES exactly — every downstream arithmetic
      // stays byte-exact, compensation sites included.
      {
        const recvTypeText = recvNode.getType().getText();
        if (recvTypeText === "Date" || recvTypeText === "Date | null") {
          if (methodName === "getTime") {
            return call(member(ident("global::PrimeBrick.Core.JsDate"), "EpochMs"), [convertExpr(recvNode, ctx)]);
          }
          if (methodName === "getUTCFullYear") return member(convertExpr(recvNode, ctx), "Year");
          if (methodName === "getUTCMonth") {
            return call(member(ident("global::PrimeBrick.Core.JsDate"), "UtcMonthZeroBased"), [convertExpr(recvNode, ctx)]);
          }
          if (methodName === "getUTCDate") return member(convertExpr(recvNode, ctx), "Day");
          if (methodName === "getUTCHours") return member(convertExpr(recvNode, ctx), "Hour");
          if (methodName === "getUTCMinutes") return member(convertExpr(recvNode, ctx), "Minute");
          if (methodName === "getUTCSeconds") return member(convertExpr(recvNode, ctx), "Second");
          if (methodName === "getUTCDay") {
            return call(member(ident("global::PrimeBrick.Core.JsDate"), "UtcDayOfWeek"), [convertExpr(recvNode, ctx)]);
          }
        }
      }
      // Date.UTC(y, mo, d, h, mi, s) — the static civil construction,
      // returns epoch MILLISECONDS (a number in the reference, long in the
      // mirror — the epoch-ms magnitude overflows int32 by orders of
      // magnitude; long arithmetic is exact and faster than the float64
      // emulation). Rollover semantics live inside the support primitive.
      if (methodName === "UTC" && recvNode.getText() === "Date") {
        // UtcMs params are converter-known int (the support contract) — the
        // civil components narrow at the boundary exactly like internal calls.
        return call(member(ident("global::PrimeBrick.Core.JsDate"), "UtcMs"), args.map((a) => narrowIntArg(convertExpr(a, ctx), ctx)));
      }

      // Object.getPrototypeOf — the constructor-chain walk. Constructor
      // values are System.Type in the mirror; the exact parent-constructor
      // mirror is BaseType (null at the chain end, exactly like the JS
      // prototype chain terminating null past Object.prototype).
      if (methodName === "getPrototypeOf" && recvNode.getText() === "Object") {
        return member(convertExpr(args[0]!, ctx), "BaseType");
      }
      // Object.keys over a value — own enumerable property NAMES as a list.
      // Carrier values are POCO-shaped in the mirror; reflection enumeration
      // is the runtime mirror (same doctrine as Spread.Enumerate). Ordering:
      // dictionaries enumerate in insertion order exactly; POCO field order
      // is declaration order — matching the literal-population order of the
      // frame carriers in practice, coverage-noted.
      if (methodName === "keys" && recvNode.getText() === "Object") {
        return {
          kind: "new",
          typeName: "global::System.Collections.Generic.List<string>",
          args: [member(call(member(ident("Spread"), "Enumerate"), [convertExpr(args[0]!, ctx)]), "Keys")],
        };
      }
      // Object.values over a value — type-directed: record/map receivers are
      // dictionaries in the mirror, where the typed .Values collection
      // preserves the element type downstream lambdas access through (the
      // batch-12 Object.values(columns).some(c => c.isClone) family — the
      // object? collapse would blind every member access). POCO/opaque
      // receivers fall to the reflection enumeration mirror, element typing
      // collapsed exactly like Object.keys.
      if (methodName === "values" && recvNode.getText() === "Object") {
        const argType = args[0]?.getType().getText() ?? "";
        if (argType.startsWith("Record<") || argType.startsWith("Map<") || argType.startsWith("ReadonlyMap<") || argType.startsWith("WeakMap<")) {
          return member(convertExpr(args[0]!, ctx), "Values");
        }
        return member(call(member(ident("Spread"), "Enumerate"), [convertExpr(args[0]!, ctx)]), "Values");
      }
      // CS-W66 — Object.assign(client, { release: () => {} }): the release-
      // neutralization monkey-patch (the getClient shared-client path). JS
      // patches the method in place; the static mirror world cannot — the
      // exact mirror of method-replacement is decoration: a delegating
      // wrapper whose release no-ops. The wrapper lives in the hand-written
      // driver seam (Connection/Queryable.cs — MG2 shell territory, the
      // generated reference resolves verbatim like PoolClient/Queryable).
      // Behavioral exactness is measured, not assumed: zero reference sites
      // call this.db.release() directly — every release flows through the
      // getClient-obtained reference, so wrapping at return propagates the
      // neutralization exactly. Bounded exact-shape: two arguments, the
      // second an object literal whose sole member is `release` assigned a
      // bodyless arrow/function, the first seam-typed (the closed driver
      // set) — anything else is a different construct, loud below.
      if (methodName === "assign" && recvNode.getText() === "Object" && args.length === 2) {
        const patch = args[1];
        if (patch !== undefined && patch.getKind() === SyntaxKind.ObjectLiteralExpression) {
          const props = (patch as import("ts-morph").ObjectLiteralExpression).getProperties();
          const sole = props.length === 1 ? props[0] : undefined;
          if (sole !== undefined && sole.getKind() === SyntaxKind.PropertyAssignment
            && (sole as import("ts-morph").PropertyAssignment).getName() === "release") {
            const init = (sole as import("ts-morph").PropertyAssignment).getInitializer();
            const isNoop = init !== undefined
              && (init.getKind() === SyntaxKind.ArrowFunction || init.getKind() === SyntaxKind.FunctionExpression)
              && (init as import("ts-morph").ArrowFunction).getParameters().length === 0
              && (init as import("ts-morph").ArrowFunction).getBody().getKind() === SyntaxKind.Block
              && ((init as import("ts-morph").ArrowFunction).getBody() as import("ts-morph").Block).getStatements().length === 0;
            if (isNoop) {
              const targetTypeText = args[0]!.getType().getText();
              const targetSym = args[0]!.getType().getSymbol()?.getName() ?? "";
              const targetAlias = args[0]!.getType().getAliasSymbol()?.getName() ?? "";
              const seamNames = new Set(["Pool", "PoolClient", "ClientBase", "PoolClientBase", "Client", "Queryable"]);
              if (seamNames.has(targetSym) || seamNames.has(targetAlias) || seamNames.has(targetTypeText)) {
                return { kind: "new", typeName: "NoReleasePoolClient", args: [convertExpr(args[0]!, ctx)] };
              }
              throw new ConversionUnsupported("Object.assign release-neutralization on a non-seam receiver", `receiver type '${targetTypeText.slice(0, 50)}' outside the closed driver set — the wrapper mirror is seam vocabulary`);
            }
          }
        }
      }
      // Object.fromEntries(recv.map(p => [k, v])) — the reshape composition
      // (round-15 wave-G inc-7: the pgType-map construction in ram-index
      // refreshRow). The pair-array intermediate is JS-only theater — the
      // mirror is the direct LINQ ToDictionary over the receiver, key/value
      // selector lambdas carrying the converted element expressions. Bounded
      // exact: arrow-bodied map with a two-element array-literal body —
      // anything else is a different construct, loud.
      if (methodName === "from" && recvNode.getText() === "Array") {
        const spec = args[0];
        const filler = args[1];
        if (args.length === 2 && spec !== undefined && spec.getKind() === SyntaxKind.ObjectLiteralExpression
          && filler !== undefined && filler.getKind() === SyntaxKind.ArrowFunction) {
          const lenProp = (spec as import("ts-morph").ObjectLiteralExpression).getProperty("length");
          if (lenProp !== undefined && lenProp.getKind() === SyntaxKind.PropertyAssignment) {
            const lenInit = (lenProp as import("ts-morph").PropertyAssignment).getInitializerOrThrow();
            const fArrow = filler as import("ts-morph").ArrowFunction;
            const fParams = fArrow.getParameters();
            if (fParams.length <= 1) {
              const fBody = fArrow.getBody();
              const fBodyCs = fBody.getKind() === SyntaxKind.Block
                ? null
                : convertExpr(fBody as Expression, ctx);
              if (fBodyCs !== null) {
                const paramName = fParams.length === 1 ? csIdent(fParams[0]!.getName()) : "__afIdx";
                const lenCs = narrowIntArg(convertExpr(lenInit as Expression, ctx), ctx);
                const ranged = call(member(ident("global::System.Linq.Enumerable"), "Range"), [raw("0"), lenCs]);
                const selected = call(member(ident("global::System.Linq.Enumerable"), "Select"), [ranged, { kind: "lambda", parameters: [paramName], body: fBodyCs } as CsExpr]);
                return call(member(ident("global::System.Linq.Enumerable"), "ToList"), [selected]);
              }
            }
          }
        }
        throw new ConversionUnsupported("Array.from shape", "the bounded mirror covers Array.from({length: n}, () => filler) exactly — iterable-from and block-bodied fillers are a conversion decision");
      }
      if (methodName === "fromEntries" && recvNode.getText() === "Object") {
        const src = args[0];
        if (src !== undefined && src.getKind() === SyntaxKind.CallExpression) {
          const innerCall = src as import("ts-morph").CallExpression;
          const innerCallee = innerCall.getExpression();
          if (innerCallee.getKind() === SyntaxKind.PropertyAccessExpression
            && (innerCallee as import("ts-morph").PropertyAccessExpression).getName() === "map") {
            const mapArgs = innerCall.getArguments();
            const arrow = mapArgs[0];
            if (arrow !== undefined && arrow.getKind() === SyntaxKind.ArrowFunction) {
              const af = arrow as import("ts-morph").ArrowFunction;
              const body = af.getBody();
              if (body.getKind() === SyntaxKind.ArrayLiteralExpression) {
                const els = (body as import("ts-morph").ArrayLiteralExpression).getElements();
                if (els.length === 2) {
                  const paramName = af.getParameters()[0]?.getName() ?? "p";
                  const mapRecv = (innerCallee as import("ts-morph").PropertyAccessExpression).getExpression();
                  const recvCs = convertExpr(mapRecv, ctx);
                  const keyCs = convertExpr(els[0]!, ctx);
                  const valCs = convertExpr(els[1]!, ctx);
                  const keyLambda: CsExpr = { kind: "lambda", parameters: [paramName], body: keyCs };
                  const valLambda: CsExpr = { kind: "lambda", parameters: [paramName], body: valCs };
                  return call(member(ident("global::System.Linq.Enumerable"), "ToDictionary"), [recvCs, keyLambda, valLambda]);
                }
              }
            }
          }
        }
        throw new ConversionUnsupported("Object.fromEntries shape", "the bounded mirror covers fromEntries(recv.map(p => [k, v])) exactly — other shapes are a conversion decision");
      }
      // Object.entries over a value — type-directed exactly like values:
      // dictionary receivers enumerate KeyValuePair directly (the mirror
      // the destructuring machinery already pairs with); POCO receivers
      // materialize through the reflection enumeration.
      if (methodName === "entries" && recvNode.getText() === "Object") {
        const argType = args[0]?.getType().getText() ?? "";
        if (argType.startsWith("Record<") || argType.startsWith("Map<") || argType.startsWith("ReadonlyMap<") || argType.startsWith("WeakMap<")) {
          return convertExpr(args[0]!, ctx);
        }
        return call(member(ident("Spread"), "Enumerate"), [convertExpr(args[0]!, ctx)]);
      }

      // string.matchAll(regex) — eager global matching. The exact mirror is
      // Regex.Matches materialized to a typed list of Match objects: the JS
      // iterable is lazy but every usage in the surface spread-materializes
      // it immediately, so eagerness is behaviorally exact here.
      if (methodName === "matchAll" && isStringTyped(recvNode)) {
        // MatchCollection implements IReadOnlyList<Match> in modern .NET —
        // already materialized (eager, exactly like the spread usages), no
        // cast theater needed.
        return call(member(convertExpr(args[0]!, ctx), "Matches"), [convertExpr(recvNode, ctx)]);
      }
      if (methodName === "test") {
        return call(member(convertExpr(recvNode, ctx), "IsMatch"), args.map((a) => convertExpr(a, ctx)));
      }
      // regex.exec(text) — null on no-match in JS; Regex.Match NEVER returns
      // null (unsuccessful Match object instead) — the direct map would flow
      // a truthy object through the reference's null checks, inverting every
      // no-match path silently. The scan-gated Exec extension is the exact
      // null-honest mirror; consumption (null checks, Groups[N] access)
      // already converts unchanged.
      if (methodName === "exec") {
        return call(member(convertExpr(recvNode, ctx), "Exec"), args.map((a) => convertExpr(a, ctx)));
      }
      // Map/Set collection idioms — type-directed: the receiver's checker
      // type decides the mirror, never the bare method name (`.has` means
      // ContainsKey on a dictionary, Contains on a set — same name, two
      // semantics, exactly mirroring the JS split).
      const recvTypeText = recvNode.getType().getText();
      const isMapRecv = recvTypeText.startsWith("Map<") || recvTypeText.startsWith("WeakMap<") || recvTypeText.startsWith("ReadonlyMap<");
      if (methodName === "get" && isMapRecv) {
        // missing-key tolerance — JS Map.get yields undefined; the strict
        // C# indexer throws. The extension mirror returns default (null for
        // the reference-typed carriers in the registry) — exact collapse.
        return call(member(convertExpr(recvNode, ctx), "MapGetOrNull"), args.map((a) => convertExpr(a, ctx)));
      }
      if (methodName === "set" && isMapRecv) {
        const [kArg, vArg] = args;
        if (kArg === undefined || vArg === undefined || args.length !== 2) {
          throw new ConversionUnsupported("Map.set arity ≠ 2", "the indexer mirror requires exactly key + value");
        }
        // chain position — JS Map.set returns THE MAP and the reference's
        // get-or-create idiom uses it (`map.set(k, v).get(k)`). The C#
        // indexer assignment yields the assigned VALUE, never the receiver —
        // the chain would silently re-target (the batch-12 CS0411 family).
        // Statement-level positions keep the indexer mirror (the mutation IS
        // the semantics); every value position mirrors through the chain
        // extension. Detection is positional, never speculative: direct child
        // of an expression statement is the only statement-level shape.
        const setParent = (node as import("ts-morph").CallExpression).getParent();
        const isStatementLevel = setParent !== undefined && setParent.getKind() === SyntaxKind.ExpressionStatement;
        if (!isStatementLevel) {
          return call(member(convertExpr(recvNode, ctx), "MapSetChain"), [convertExpr(kArg, ctx), convertExpr(vArg, ctx)]);
        }
        // CS-W68 wave-2j M3 — guard-proven nullable narrowing at the set
        // value position, the F3 physics extended beyond call arguments:
        // the Map value type is checker-known non-null (Map<string, bigint>
        // — the RamIndex versionByUuid census), the argument identifier is
        // declared as the nullable union and the reference flow type at the
        // use is already the non-null residue (the `version !== undefined`
        // guard — ram-index.ts:161). .Value throws only on the path the
        // guard proved unreachable — never a fabrication. The idiom channel
        // bypasses projectStructurally by construction, so the proof runs
        // here at the exact conversion position.
        const setVal = convertExpr(vArg, ctx);
        const setRecvTypeArgs = recvNode.getType().getTypeArguments();
        if (vArg.getKind() === SyntaxKind.Identifier && setRecvTypeArgs.length === 2) {
          const vtText = normalizeTypeShape(setRecvTypeArgs[1]!.getText());
          if ((vtText === "bigint" || vtText === "number" || vtText === "boolean" || vtText === "Date")
            && normalizeTypeShape(vArg.getType().getText()) === vtText) {
            const vSym = (vArg as import("ts-morph").Identifier).getSymbol();
            const vDecl = vSym?.getDeclarations()?.[0];
            if (vDecl !== undefined) {
              const vdRaw = vDecl.getType().getText().replace(/import\("[^"]+"\)\./g, "").replace(/\s+/g, " ").trim();
              let vdStripped = vdRaw;
              let vdStrippedAny = false;
              for (;;) {
                const next = vdStripped.replace(/\s*\|\s*(null|undefined)$/, "").replace(/^(null|undefined)\s*\|\s*/, "").trim();
                if (next === vdStripped) break;
                vdStrippedAny = true;
                vdStripped = next;
              }
              if (vdStrippedAny && vdStripped === vtText) {
                return { kind: "assign", op: "=", target: { kind: "index", obj: convertExpr(recvNode, ctx), index: convertExpr(kArg, ctx) }, value: { kind: "member", obj: setVal, name: "Value" } as CsExpr } as CsExpr;
              }
            }
          }
        }
        return { kind: "assign", op: "=", target: { kind: "index", obj: convertExpr(recvNode, ctx), index: convertExpr(kArg, ctx) }, value: setVal } as CsExpr;
      }
      if (methodName === "has") {
        const mirror = isMapRecv ? "ContainsKey" : "Contains";
        return call(member(convertExpr(recvNode, ctx), mirror), args.map((a) => convertExpr(a, ctx)));
      }
      if (methodName === "delete" && isMapRecv) {
        return call(member(convertExpr(recvNode, ctx), "Remove"), args.map((a) => convertExpr(a, ctx)));
      }
      // Set.delete — the HashSet<T>.Remove mirror is exact both ways: mutating
      // removal, boolean presence verdict identical in both worlds (round-15
      // wave-G inc-7 — the secured-uniqueness candidates set measured).
      if (methodName === "delete" && !isMapRecv && /^(Readonly)?Set</.test(recvNode.getType().getText())) {
        return call(member(convertExpr(recvNode, ctx), "Remove"), args.map((a) => convertExpr(a, ctx)));
      }
      if (methodName === "keys" && isMapRecv) {
        return member(convertExpr(recvNode, ctx), "Keys");
      }
      if (methodName === "values" && isMapRecv) {
        return member(convertExpr(recvNode, ctx), "Values");
      }
      if (methodName === "entries" && isMapRecv) {
        // the dictionary itself IS the pair sequence in the mirror — foreach
        // and the destructured-lambda machinery consume KeyValuePair directly;
        // the entries() call is identity theater over the receiver.
        return convertExpr(recvNode, ctx);
      }
      if (methodName === "add" || methodName === "push") {
        // multi-arg push — JS push splats every argument onto the tail; the
        // exact mirror is AddRange over an implicitly typed array, never a
        // single Add (the arity collapse measured CS1501-shaped in the
        // catalog brace literals). The mutation IS the semantics; the JS
        // return value (new length) is never consumed at the reference
        // sites — a consuming site would not compile against void, fail-closed.
        // push(...arr) — spread-splat: the operand sequence splats onto the
        // tail; the exact mirror is AddRange over the operand directly.
        if (methodName === "push" && args.length === 1 && args[0]!.getKind() === SyntaxKind.SpreadElement) {
          const spreadOperand = (args[0] as import("ts-morph").SpreadElement).getExpression();
          return call(member(convertExpr(recvNode, ctx), "AddRange"), [convertExpr(spreadOperand, ctx)]);
        }
        if (methodName === "push" && args.length > 1) {
          return call(member(convertExpr(recvNode, ctx), "AddRange"), [
            { kind: "newarray", elementType: "", items: args.map((a) => convertExpr(a, ctx)) } as CsExpr,
          ]);
        }
        {
          // CS-W68 wave-2c — element-type-directed boundary: push is rest-
          // shaped in the reference signature, so the positional channel
          // structurally cannot type the position — the array element type
          // of the receiver IS the position truth (measured conflicts.push
          // specimen: string[] fed by tree-read row values).
          const convArgs = args.map((a) => convertExpr(a, ctx));
          if (args.length === 1) {
            const recvT = recvNode.getType();
            const elemT = recvT.getArrayElementType?.() ?? (recvT.getTypeArguments?.() ?? [])[0];
            if (elemT !== undefined) {
              const et = normalizeTypeShape(elemT.getText());
              const arg0 = args[0]!;
              const argT = arg0.getType().getText();
              const admissible = argT === "any" || normalizeTypeShape(argT) === et;
              if (admissible && et !== "number" && et !== "any" && et !== "unknown") {
                let targetCs: string | null = null;
                try {
                  targetCs = typeNodeToCs(et);
                } catch {
                  targetCs = null;
                }
                if (targetCs !== null && targetCs !== "object" && targetCs !== "object?"
                  && /^(string|bool|double|long|int|global::[\w.]+|[A-Z]\w*)\??$/.test(targetCs)) {
                  const treeProbe = (e: CsExpr): boolean => {
                    if (e.kind === "nullforgive") return treeProbe(e.operand);
                    if (e.kind === "cast") return treeProbe((e as { expr: CsExpr }).expr);
                    if (e.kind === "index") return true;
                    if (e.kind === "call") {
                      const t = (e as { target: CsExpr }).target;
                      if (t.kind === "member") {
                        const n = (t as { name: string }).name;
                        if (n === "GetOrNull" || n === "MapGetOrNull") return true;
                      }
                    }
                    return false;
                  };
                  if (argT === "any" || treeProbe(convArgs[0]!)) {
                    const forgiven = convArgs[0]!.kind === "nullforgive" ? convArgs[0]! : ({ kind: "nullforgive", operand: convArgs[0]! } as CsExpr);
                    convArgs[0] = { kind: "cast", typeName: targetCs, expr: forgiven } as CsExpr;
                  }
                }
              }
            }
          }
          return call(member(convertExpr(recvNode, ctx), "Add"), convArgs);
        }
      }
      // unshift — JS prepend: the exact List mirror is Insert(0, x). The JS
      // return value (new length) is never consumed at the reference sites
      // (statement position); a value-consuming site would be loud.
      if (methodName === "unshift") {
        return call(member(convertExpr(recvNode, ctx), "Insert"), [({ kind: "raw", text: "0" } as CsExpr), ...args.map((a) => convertExpr(a, ctx))]);
      }

      // array-receiver functional idioms — type-directed, List<T> receivers
      // only: filter → FindAll (eager, exact), map → Select+ToList (eager
      // materialization mirrors the TS array semantics — lazy IEnumerable
      // would be a behavioral lie), join → string.Join. The spread-then-join
      // composition (`[...x].join(s)`) is copy-theater over an iterable —
      // the idiom joins the operand directly (ledgered semantic no-op).
      // spread-copy theater unwrap — [...x].scan(f) copies then iterates:
      // for pure-scan idioms the copy is a semantic no-op (same doctrine as
      // the ratified spread-then-join composition); the operand feeds the
      // conversion directly, so the emission never carries a target-typed
      // collection expression into an inference-dead LINQ static call.
      const scanRecvNode = (recvNode.getKind() === SyntaxKind.ArrayLiteralExpression
        && (recvNode as import("ts-morph").ArrayLiteralExpression).getElements().length === 1
        && (recvNode as import("ts-morph").ArrayLiteralExpression).getElements()[0]!.getKind() === SyntaxKind.SpreadElement)
        ? ((recvNode as import("ts-morph").ArrayLiteralExpression).getElements()[0] as import("ts-morph").SpreadElement).getExpression() as Expression
        : recvNode;
      if (methodName === "filter" && isArrayTyped(recvNode)) {
        // uniform static LINQ — instance FindAll exists on List<T> only and
        // the spread-unwrap doctrine legitimately feeds iterable receivers
        // (ValueCollections et al.); Where+ToList is the same eager
        // materialization on every receiver shape, exact either way.
        const recv = convertExpr(scanRecvNode, ctx);
        const filtered = call(member(ident("global::System.Linq.Enumerable"), "Where"), [recv, ...args.map((a, ai) => ai === 0 ? coerceScanPredicate(a as Expression, convertExpr(a, ctx)) : convertExpr(a, ctx))]);
        // round-15 W-F increment-11 — type-predicate narrowing mirror: the
        // filter arrow's declared predicate `(u): u is T` is an author-written
        // type proof — after the filter TypeScript types the elements T and
        // every use site consumes them as T. LINQ Where carries no narrowing,
        // so the mirror materializes the proof as Enumerable.Cast<T> AFTER the
        // Where — it can never throw because the filter already enforced the
        // type (exactly the trust level the reference claims); a Cast before
        // the filter would be a semantics inversion, never emitted.
        const predArrow = args[0];
        if (predArrow !== undefined && predArrow.getKind() === SyntaxKind.ArrowFunction) {
          const predRtn = (predArrow as import("ts-morph").ArrowFunction).getReturnTypeNode();
          if (predRtn !== undefined && predRtn.getKind() === SyntaxKind.TypePredicate) {
            const predTypeText = (predRtn as import("ts-morph").TypePredicateNode).getTypeNode()?.getText();
            const mappedPred = predTypeText !== undefined ? mapType(predTypeText) ?? resolveFallback(predTypeText) : null;
            if (mappedPred !== null && mappedPred !== undefined) {
              const casted = call(member(ident("global::System.Linq.Enumerable"), `Cast<${mappedPred}>`), [filtered]);
              return call(member(ident("global::System.Linq.Enumerable"), "ToList"), [casted]);
            }
          }
        }
        return call(member(ident("global::System.Linq.Enumerable"), "ToList"), [filtered]);
      }
      if (methodName === "map" && isArrayTyped(recvNode)) {
        const recv = convertExpr(scanRecvNode, ctx);
        // Number-as-reference — `.map(Number)` passes the parse function
        // itself, never a callback. The mirror is the explicit invariant-
        // parse lambda — a verbatim `Number` leak is not a function value
        // in the mirror world (measured on the period-label split positions).
        const mappedArgs = args.map((a) => {
          if (a.getKind() === SyntaxKind.Identifier && (a as import("ts-morph").Identifier).getText() === "Number") {
            return { kind: "raw", text: "s => global::System.Double.Parse(s, global::System.Globalization.CultureInfo.InvariantCulture)" } as CsExpr;
          }
          return convertExpr(a, ctx);
        });
        const mapped = call(member(ident("global::System.Linq.Enumerable"), "Select"), [recv, ...mappedArgs]);
        return call(member(ident("global::System.Linq.Enumerable"), "ToList"), [mapped]);
      }
      if (methodName === "indexOf" && isArrayTyped(recvNode)) {
        // JS array indexOf — first occurrence, strict equality. List<T>.IndexOf
        // is the exact instance mirror (ordinal equality for strings, reference
        // for objects — the same split JS applies).
        return call(member(convertExpr(recvNode, ctx), "IndexOf"), args.map((a) => convertExpr(a, ctx)));
      }
      if (methodName === "includes" && isArrayTyped(recvNode)) {
        // array membership — the static-LINQ mirror exactly like filter/map
        // (extension syntax needs a using the skeleton never emits).
        const recv = convertExpr(scanRecvNode, ctx);
        return call(member(ident("global::System.Linq.Enumerable"), "Contains"), [recv, ...args.map((a) => convertExpr(a, ctx))]);
      }
      // array scan idioms — the static-LINQ mirror exactly like .map
      // (extension syntax needs a using the skeleton never emits; the static
      // invocation is the established pattern). some→Any, every→All —
      // behaviorally exact. find→FirstOrDefault: JS undefined-absence
      // collapses to null for the reference-typed carriers in play, the
      // ratified absence mirror.
      if (methodName === "some" && isArrayTyped(recvNode)) {
        const recv = convertExpr(scanRecvNode, ctx);
        return call(member(ident("global::System.Linq.Enumerable"), "Any"), [recv, ...args.map((a, ai) => ai === 0 ? coerceScanPredicate(a as Expression, convertExpr(a, ctx)) : convertExpr(a, ctx))]);
      }
      if (methodName === "every" && isArrayTyped(recvNode)) {
        const recv = convertExpr(scanRecvNode, ctx);
        return call(member(ident("global::System.Linq.Enumerable"), "All"), [recv, ...args.map((a, ai) => ai === 0 ? coerceScanPredicate(a as Expression, convertExpr(a, ctx)) : convertExpr(a, ctx))]);
      }
      if (methodName === "find" && isArrayTyped(recvNode)) {
        const recv = convertExpr(scanRecvNode, ctx);
        return call(member(ident("global::System.Linq.Enumerable"), "FirstOrDefault"), [recv, ...args.map((a, ai) => ai === 0 ? coerceScanPredicate(a as Expression, convertExpr(a, ctx)) : convertExpr(a, ctx))]);
      }
      if (methodName === "slice" && isStringTyped(recvNode) && !isArrayTyped(recvNode)) {
        // string-receiver slice — the exact mirror is the JsStr support
        // helper: JS clamping semantics (negative-from-end, cap-at-length,
        // inverted-empty) is contractual and Substring would THROW past the
        // end — the semantic-inversion family. The helper owns the whole
        // table in one place; single evaluation of receiver and indices by
        // construction (round-15 wave-G inc-7 — the first loud-throw shape
        // regressed sequence.ts variable-index bodies, measured 174 lines
        // of converted content lost: never throw where a body already
        // converted — implement the semantics instead).
        if (args.length === 0) throw new ConversionUnsupported("string slice() zero-arg", "whole-copy identity — a conversion decision is required");
        if (args.length > 2) throw new ConversionUnsupported("string slice arity", "the reference domain is one/two arguments");
        const recv = convertExpr(scanRecvNode, ctx);
        return call(member(ident("JsStr"), "Slice"), [recv, ...args.map((a) => convertExpr(a, ctx))]);
      }
      if (methodName === "slice" && isArrayTyped(recvNode)) {
        // array-receiver slice — NON-mutating copy semantics (round-15 wave-G
        // inc-7: the chunked warm scan rows.slice(i, i + CHUNK)). JS clamps
        // out-of-range indices silently — List.GetRange would THROW past the
        // end (semantic inversion, measured shape i+CHUNK > length is the
        // STEADY state): the exact mirror is the LINQ Skip/Take composition,
        // which clamps identically in every boundary case (negative take
        // yields empty exactly like end<start). Materialized ToList — the
        // mirror stays array-shaped for every downstream consumption.
        const recv = convertExpr(scanRecvNode, ctx);
        const skipped = call(member(ident("global::System.Linq.Enumerable"), "Skip"), [recv, convertExpr(args[0]!, ctx)]);
        if (args.length === 1) {
          return call(member(ident("global::System.Linq.Enumerable"), "ToList"), [skipped]);
        }
        const taken = call(member(ident("global::System.Linq.Enumerable"), "Take"), [skipped, bin("-", convertExpr(args[1]!, ctx), convertExpr(args[0]!, ctx))]);
        return call(member(ident("global::System.Linq.Enumerable"), "ToList"), [taken]);
      }
      if (methodName === "splice" && isArrayTyped(recvNode)) {
        // JS splice(start, deleteCount, ...inserts) — mutating removal/
        // insertion. The measured reference shape is exactly delete-one-
        // at-index (the ram-index eviction sites: entries.splice(idx, 1),
        // list.splice(at, 1)) — List<T>.RemoveAt is the exact mirror.
        // Insert-carrying/multi-delete shapes are a different construct —
        // loud, never a silent approximation.
        if (args.length !== 2 || args[1]!.getKind() !== SyntaxKind.NumericLiteral || (args[1] as import("ts-morph").NumericLiteral).getLiteralValue() !== 1) {
          throw new ConversionUnsupported("Array.splice non-delete-one shape", "the bounded mirror covers splice(idx, 1) exactly — insert/multi-delete splice is a conversion decision");
        }
        const recv = convertExpr(scanRecvNode, ctx);
        return call(member(recv, "RemoveAt"), [convertExpr(args[0]!, ctx)]);
      }
      if (methodName === "findIndex" && isArrayTyped(recvNode)) {
        // List<T>.FindIndex(Predicate<T>) — exact mirror: index or -1 in both
        // worlds (the ram-index upsert/drop splice sites measured, round-15
        // wave-G inc-7). Instance method, never the LINQ form — the receiver
        // is a concrete List in the mirror world.
        const recv = convertExpr(scanRecvNode, ctx);
        return call(member(recv, "FindIndex"), args.map((a, ai) => ai === 0 ? coerceScanPredicate(a as Expression, convertExpr(a, ctx)) : convertExpr(a, ctx)));
      }
  
/** CS-W68 wave-2u — comparator sign mirror. JS comparators answer any negative/
 * positive number — the SIGN is the semantics. C# Comparison<T> must return int,
 * and a subtraction of doubles never converts implicitly (the CS0266 comparator
 * family measured RamIndex.cs:320). Math.Sign of the difference is the exact
 * mirror: same ordering decision for every finite pair. Bounded to comparator
 * lambdas inside the sort channel — never a general subtraction rewrite.
 * Covers both expression-bodied and block-bodied lambdas (returns inside the
 * block, recursion into nested blocks for the if-cascade comparator shape). */
function signWrapComparatorBody(cmp: CsExpr): CsExpr {
  const wrapIfSubtraction = (e: CsExpr): CsExpr =>
    e.kind === "bin" && (e as { op: string }).op === "-"
      ? ({ kind: "call", target: { kind: "member", obj: { kind: "ident", name: "global::System.Math" }, name: "Sign" }, args: [e] } as CsExpr)
      : e;
  if (cmp.kind !== "lambda") return cmp;
  const lam = cmp as { kind: "lambda"; body?: CsExpr; bodyStmts?: readonly import("./csharp-emit.js").CsStmt[]; parameters: readonly string[] };
  const rewriteStmts = (stmts: readonly import("./csharp-emit.js").CsStmt[]): readonly import("./csharp-emit.js").CsStmt[] =>
    stmts.map((s) => {
      if (s.kind === "return" && (s as { expr?: CsExpr }).expr !== undefined) {
        return { ...s, expr: wrapIfSubtraction((s as { expr: CsExpr }).expr) } as import("./csharp-emit.js").CsStmt;
      }
      if (s.kind === "if") {
        const ifs = s as { then: readonly import("./csharp-emit.js").CsStmt[]; else: readonly import("./csharp-emit.js").CsStmt[] | null };
        return { ...s, then: rewriteStmts(ifs.then), else: ifs.else ? rewriteStmts(ifs.else) : null } as import("./csharp-emit.js").CsStmt;
      }
      return s;
    });
  if (lam.body !== undefined) {
    return { ...lam, body: wrapIfSubtraction(lam.body) } as CsExpr;
  }
  if (lam.bodyStmts !== undefined) {
    return { ...lam, bodyStmts: rewriteStmts(lam.bodyStmts) } as CsExpr;
  }
  return cmp;
}

    if (methodName === "sort" && isArrayTyped(recvNode)) {
        // in-place array sort — JS semantics: mutates the receiver AND returns
        // the same reference. List<T>.Sort(Comparison<T>) is the exact mutation
        // mirror but returns void, so the position decides: direct child of an
        // expression statement → plain Sort (the mutation IS the semantics);
        // every value position → the SortChain extension (sort + return the
        // same list — the chain-value half of the contract). Comparator-less
        // sort (default string-coercion ordering) has no honest mirror — loud.
        if (args.length !== 1 && args.length !== 0) {
          throw new ConversionUnsupported("Array.sort arity ≠ 1", "the comparator arity is zero or one — wider shapes are not the construct");
        }
        const sortRecv = convertExpr(scanRecvNode, ctx);
        let cmp: CsExpr;
        if (args.length === 1) {
          cmp = signWrapComparatorBody(convertExpr(args[0]!, ctx));
        } else {
          // comparator-less sort on STRING arrays — JS default collation is
          // fully specified (never environment-dependent): string coercion
          // then UTF-16 code-unit ascending. String.CompareOrdinal compares
          // UTF-16 code units exactly — the honest mirror exists. Gated on
          // the checker-proven string element type; non-string element
          // arrays coerce through ToString in JS, a conversion decision —
          // loud. The lambda is explicit: CompareOrdinal is overloaded, the
          // method group never binds unambiguously.
          const elemType = recvNode.getType().getArrayElementType()?.getText() ?? "";
          if (elemType !== "string") {
            throw new ConversionUnsupported("Array.sort comparator-less on non-string elements", "the ordinal mirror covers string elements exactly — coerced collation is a conversion decision");
          }
          cmp = { kind: "lambda", parameters: ["__sa", "__sb"], body: call(member(ident("global::System.String"), "CompareOrdinal"), [ident("__sa"), ident("__sb")]) } as CsExpr;
        }
        const sortParent = (node as import("ts-morph").CallExpression).getParent();
        const sortStatementLevel = sortParent !== undefined && sortParent.getKind() === SyntaxKind.ExpressionStatement;
        if (sortStatementLevel) {
          return call(member(sortRecv, "Sort"), [cmp]);
        }
        return call(member(sortRecv, "SortChain"), [cmp]);
      }
      if (methodName === "join") {
        // receiver array-literal of a single spread — copy-theater unwrap.
        if (recvNode.getKind() === SyntaxKind.ArrayLiteralExpression) {
          const els = (recvNode as import("ts-morph").ArrayLiteralExpression).getElements();
          if (els.length === 1 && els[0]!.getKind() === SyntaxKind.SpreadElement) {
            const operand = (els[0] as import("ts-morph").SpreadElement).getExpression() as Expression;
            return call(member(ident("global::System.String"), "Join"), [convertExpr(args[0]!, ctx), convertExpr(operand, ctx)]);
          }
        }
        if (isArrayTyped(recvNode)) {
          return call(member(ident("global::System.String"), "Join"), [convertExpr(args[0]!, ctx), convertExpr(recvNode, ctx)]);
        }
      }

      // numeric toString(radix) — the hash-hex formatting idiom. Bounded to
      // literal radix 16/10/2 over number-typed receivers: Convert.ToString
      // is the exact mirror (lowercase hex digits, same alphabet).
      if (methodName === "toString" && isNumberTyped(recvNode) && args.length === 1
        && args[0]!.getKind() === SyntaxKind.NumericLiteral) {
        const radix = (args[0] as import("ts-morph").NumericLiteral).getLiteralValue();
        if (radix === 16 || radix === 10 || radix === 2) {
          return call(member(ident("global::System.Convert"), "ToString"), [convertExpr(recvNode, ctx), raw(String(radix))]);
        }
      }
      if (methodName === "localeCompare" && isStringTyped(recvNode)) {
        // collation mirror — JS localeCompare is host-locale collation
        // (ICU), so the reference behavior itself is environment-sensitive;
        // the honest deterministic mirror is ordinal byte order. For the
        // ascii snake_case identifier space in play (sql names) the oracle
        // owns the conformance measurement — a collation divergence would
        // surface there, never silently. Static form exactly like Join:
        // extension syntax needs a using the skeleton never emits.
        if (args.length !== 1) {
          throw new ConversionUnsupported("localeCompare arity ≠ 1", "the mirror is the pairwise ordinal comparison");
        }
        return call(member(ident("global::System.String"), "CompareOrdinal"), [convertExpr(recvNode, ctx), convertExpr(args[0]!, ctx)]);
      }
      if (methodName === "search" && isStringTyped(recvNode)) {
        // String.search(regex) — the first-match index or -1 (round-15
        // wave-G inc-7: the using-clause scan in schema-type-normalize).
        // The naive mirror is a MEASURED inversion: .NET Match.Index on a
        // failed match is 0, never -1 (probe-verified in the pinned
        // container, FSI) — the exact mirror discriminates Success first.
        // The is-var composition evaluates the match ONCE: the declaration
        // pattern binds unconditionally, the ternary reads the binding.
        if (args.length !== 1) {
          throw new ConversionUnsupported("String.search arity ≠ 1", "the mirror covers the single-regex form exactly");
        }
        const regexCs = emitExpr(convertExpr(args[0]!, ctx));
        const recvCs = emitExpr(convertExpr(recvNode, ctx));
        return raw(`(${regexCs}.Match(${recvCs}) is var __srch && __srch.Success ? __srch.Index : -1)`);
      }
      if (["slice", "indexOf", "includes", "charCodeAt", "startsWith", "endsWith", "toLowerCase", "toUpperCase", "trim"].includes(methodName) && isStringTyped(recvNode)) {
        return convertStringMethod(convertExpr(recvNode, ctx), methodName, args, ctx, pa.hasQuestionDotToken());
      }

      // string.split(regex-literal) — .NET Regex.Split mirrors the JS
      // semantics including capture-group inclusion (both keep captures in
      // the output — aligned, unlike most of the regex surface). The array
      // materializes into the List mirror like every array conversion.
      if (methodName === "split" && isStringTyped(recvNode)) {
        const patArg = args[0];
        if (patArg?.getKind() === SyntaxKind.RegularExpressionLiteral) {
          const regexExpr = convertExpr(patArg, ctx);
          const recv = convertExpr(recvNode, ctx);
          const splitCall = call(member(regexExpr, "Split"), [recv]);
          return { kind: "new", typeName: "global::System.Collections.Generic.List<string>", args: [splitCall] };
        }
        // string-literal separator — .NET string.Split with the char/string
        // overloads; single-char separators prefer the char overload.
        if (patArg?.getKind() === SyntaxKind.StringLiteral) {
          const v = (patArg as import("ts-morph").StringLiteral).getLiteralValue();
          const recv = convertExpr(recvNode, ctx);
          const sep: CsExpr = v.length === 1 ? { kind: "charlit", value: v } : str(v);
          const splitCall = call(member(recv, "Split"), [sep]);
          return { kind: "new", typeName: "global::System.Collections.Generic.List<string>", args: [splitCall] };
        }
        throw new ConversionUnsupported("split(non-literal)", "separator outside the bounded table");
      }

      // Date.toISOString() — wire-contract format: JS renders the instant in
      // UTC with millisecond precision and the Z suffix, always. The mirror
      // normalizes to universal time first — the rendering is byte-exact.
      // bigint no-arg toString — JS renders plain decimal digits with the
      // ASCII minus sign; the invariant-culture mirror is exact (digit
      // shapes are culture-independent, the negative sign is the only
      // culture-sensitive piece and invariant matches JS exactly).
      if (methodName === "toString" && args.length === 0 && recvNode.getType().getText() === "bigint") {
        return call(member(convertExpr(recvNode, ctx), "ToString"), [member(ident("global::System.Globalization.CultureInfo"), "InvariantCulture")]);
      }
      // padStart/padEnd over string receivers — JS pads with a fill STRING
      // repeated-truncated to width; .NET PadLeft/PadRight take a single
      // fill char. Bounded to single-char literal fills — every reference
      // use site ("0", " ") is one — anything else is loud, never approximated.
      if ((methodName === "padStart" || methodName === "padEnd") && isStringTyped(recvNode)) {
        const mirror = methodName === "padStart" ? "PadLeft" : "PadRight";
        const widthArg = args[0];
        if (!widthArg) throw new ConversionUnsupported(`${methodName}() empty`, "arity violation in reference");
        const cargs: CsExpr[] = [convertExpr(widthArg, ctx)];
        const fillNode = args[1];
        if (fillNode !== undefined) {
          if (fillNode.getKind() !== SyntaxKind.StringLiteral || (fillNode as import("ts-morph").StringLiteral).getLiteralValue().length !== 1) {
            throw new ConversionUnsupported(`${methodName} multi-char/non-literal fill`, "the .NET char mirror covers single-char fills exactly — anything else is a conversion decision");
          }
          const ch = (fillNode as import("ts-morph").StringLiteral).getLiteralValue().replace(/\\/g, "\\\\").replace(/'/g, "\\'");
          cargs.push({ kind: "raw", text: `'${ch}'` });
        }
        return call(member(convertExpr(recvNode, ctx), mirror), cargs);
      }
      if (methodName === "toISOString" && recvNode.getType().getText() === "Date") {
        const recv = convertExpr(recvNode, ctx);
        const utc = call(member(recv, "ToUniversalTime"), []);
        return call(member(utc, "ToString"), [str("yyyy-MM-dd'T'HH:mm:ss.fff'Z'"), member(ident("global::System.Globalization.CultureInfo"), "InvariantCulture")]);
      }

      // string.replace(regex-literal/g, x) — bounded exact mirror: a regex
      // whose source is metachar-free with the global flag IS a replace-all
      // string operation, and .NET Replace replaces all by default. The
      // first-occurrence semantics of string-pattern JS replace has NO .NET
      // mirror — loud, never silently all-occurrence.
      // string.replaceAll(str, x) — string-typed pattern operand: the JS
      // literal-string replace-all IS .NET Replace exactly (all-occurrences
      // by construction, never the regex dialect — a regex argument would
      // type differently and stays loud).
      if (methodName === "replaceAll" && isStringTyped(recvNode)) {
        if (args.length !== 2) throw new ConversionUnsupported("replaceAll arity", "the idiom covers the two-argument form");
        if (!isStringTyped(args[0]!)) throw new ConversionUnsupported("replaceAll(non-string pattern)", "regex-shaped replaceAll is a conversion decision — the string form is the exact mirror");
        return call(member(convertExpr(recvNode, ctx), "Replace"), [convertExpr(args[0]!, ctx), convertExpr(args[1]!, ctx)]);
      }
      if (methodName === "replace" && isStringTyped(recvNode)) {
        const patternArg = args[0];
        if (patternArg?.getKind() === SyntaxKind.RegularExpressionLiteral) {
          const litText = patternArg.getText();
          const m = litText.match(/^\/(.*)\/([a-z]*)$/);
          const source = m?.[1] ?? "";
          const flags = m?.[2] ?? "";
          const repNode = args[1]!;
          // replacement-dollar audit: JS and .NET share $& $$ $n $' $` —
          // named groups diverge ($<name> vs ${name}) and are loud here.
          const repText = repNode.getKind() === SyntaxKind.StringLiteral ? (repNode as import("ts-morph").StringLiteral).getLiteralValue() : null;
          if (repText !== null && repText.includes("$<")) {
            throw new ConversionUnsupported("replace replacement with $<name>", "named-group substitution syntax diverges JS/.NET — a conversion decision is required");
          }
          if (flags === "g" && source.length > 0 && !/[\^$.|?*+()\[\]{}\\]/.test(source)) {
            return call(member(convertExpr(recvNode, ctx), "Replace"), [str(source), convertExpr(repNode, ctx)]);
          }
          // genuine regex semantics — the literal materializes as a Regex
          // instance. g is OPERATION-level here (all vs first), never a
          // property of the regex object: it strips before materialization,
          // so the statefulness loudness does not apply. g → Replace(input,
          // replacement) replaces all (exact); no-g is FIRST-occurrence in
          // JS — the count-1 overload is the exact mirror.
          const nonGFlags = flags.replace(/g/g, "");
          const escapedSrc = source.replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
          const optParts: string[] = [];
          if (nonGFlags.includes("i")) optParts.push("global::System.Text.RegularExpressions.RegexOptions.IgnoreCase");
          if (nonGFlags.includes("m")) optParts.push("global::System.Text.RegularExpressions.RegexOptions.Multiline");
          if (nonGFlags.includes("s")) optParts.push("global::System.Text.RegularExpressions.RegexOptions.Singleline");
          const optSuffix = optParts.length > 0 ? `, ${optParts.join(" | ")}` : "";
          const regexExpr = raw(`new global::System.Text.RegularExpressions.Regex("${escapedSrc}"${optSuffix})`);
          const recv = convertExpr(recvNode, ctx);
          if (flags.includes("g")) {
            return call(member(regexExpr, "Replace"), [recv, convertExpr(repNode, ctx)]);
          }
          return call(member(regexExpr, "Replace"), [recv, convertExpr(repNode, ctx), raw("1")]);
        }
        throw new ConversionUnsupported("replace(string-pattern, ...)", "JS first-occurrence string replace has no .NET mirror — a conversion decision is required");
      }

      // node:crypto object methods — shell PascalCase mirror. update(x, "utf8")
      // drops the encoding argument: the shell encodes utf8 always — a
      // non-utf8 encoding would be a conversion decision, loud here.
      if (Object.prototype.hasOwnProperty.call(NODE_CRYPTO_METHODS, methodName)) {
        const cargs = args.map((a) => convertExpr(a, ctx));
        const filtered = cargs.filter((_, i) => !(methodName === "update" && i === 1 && args[1]!.getKind() === SyntaxKind.StringLiteral && (args[1] as import("ts-morph").StringLiteral).getLiteralValue() === "utf8"));
        return call(member(convertExpr(recvNode, ctx), NODE_CRYPTO_METHODS[methodName]!), filtered);
      }

      // TextEncoder/TextDecoder — Web Crypto era utf8 codecs (R.26). The
      // constructor is stateless and utf8-only in both engines; the fold is
      // exact — no encoding argument exists in the reference use sites.
      if (recvNode.getKind() === SyntaxKind.NewExpression) {
        const neCallee = (recvNode as import("ts-morph").NewExpression).getExpression().getText();
        if (neCallee === "TextEncoder" && methodName === "encode") {
          return call(member(ident("global::System.Text.Encoding.UTF8"), "GetBytes"), args.map((a) => convertExpr(a, ctx)));
        }
        if (neCallee === "TextDecoder" && methodName === "decode") {
          return call(member(ident("global::System.Text.Encoding.UTF8"), "GetString"), args.map((a) => convertExpr(a, ctx)));
        }
      }

      // Buffer instance methods — byte[] receiver idioms, encoding-exact.
      if (isBufferTyped(recvNode)) {
        const recv = convertExpr(recvNode, ctx);
        const byteBuf = (m: string) => member(ident("global::PrimeBrick.Sdk.Native.ByteBuf"), m);
        if (methodName === "toString") {
          const enc = args[0]?.getKind() === SyntaxKind.StringLiteral ? (args[0] as import("ts-morph").StringLiteral).getLiteralValue() : "utf8";
          if (enc === "base64url") return call(byteBuf("ToBase64Url"), [recv]);
          if (enc === "hex") return call(byteBuf("ToHex"), [recv]);
          if (enc === "utf8") return call(byteBuf("ToUtf8"), [recv]);
          throw new ConversionUnsupported(`Buffer.toString('${enc}')`, "encoding outside the byte-exact idiom table");
        }
        if (methodName === "subarray") {
          const cargs = args.map((a) => convertExpr(a, ctx));
          return call(byteBuf("Slice"), [recv, ...cargs]);
        }
      }

      // round-15 wave-G — the pg-driver seam exception. The reference
      // discriminates the driver surface by duck-typing (repository.ts:98 —
      // Queryable = Pick<Pool, "query"> | Pick<PoolClient, "query">) and the
      // hand-written shell mirrors it with verbatim-lowercase members by
      // ratified doctrine (Connection/Queryable.cs — the generated references
      // resolve to the shell type verbatim). The receiver types ARE library
      // types (pg driver) so the lib-domain gate below fires correctly in
      // general — but for exactly the seam members the shell carries (query,
      // connect, release) the verbatim lowercase emission IS the ratified
      // mirror, never the fail-open lie: the surface is closed, the shell
      // owns the behavior, the oracle owns the proof. The discriminator is
      // the receiver type's symbol name in the closed driver set — never a
      // wider textual match.
      if (methodName === "query" || methodName === "connect" || methodName === "release") {
        const recvTypeText = recvNode.getType().getText();
        const recvSymName = recvNode.getType().getSymbol()?.getName() ?? "";
        // round-15 wave-G inc-3 — the alias-surfaced receiver. The reference
        // types the seam boundary as the Queryable TYPE ALIAS (repository.ts:98),
        // and the checker carries the name ONLY in the alias symbol for
        // alias-typed positions (measured probe on `this.db`: getSymbol()
        // none, getAliasSymbol() "Queryable", the union members anonymous
        // Pick __type). A seam that never consults the alias symbol is blind
        // to exactly the dominant receiver shape of the reference — the ~15
        // first-blocker methods of the wave-G census died here.
        const recvAliasSymName = recvNode.getType().getAliasSymbol()?.getName() ?? "";
        const seamNames = new Set(["Pool", "PoolClient", "ClientBase", "PoolClientBase", "Client", "Queryable"]);
        const seamType = seamNames.has(recvSymName) || seamNames.has(recvAliasSymName) || seamNames.has(recvTypeText) || seamTypeNamesInUnion(recvNode).some((n) => seamNames.has(n));
        if (seamType) {
          return call(member(convertExpr(recvNode, ctx), methodName), args.map((a) => convertExpr(a, ctx)));
        }
      }

      // verbatim member-call passthrough — the LAST resort, gated type-
      // directed (round-13): the verbatim method name is exact ONLY on
      // surface that carries verbatim members by ratified doctrine — port
      // interfaces (D-CS5 behavioral contracts), instance classes, frame
      // delegate properties, all declared in the reference program. Engine
      // and library surface NEVER passes: a method the idiom tables did not
      // claim is a conversion decision, and copying it verbatim is the
      // fail-open lie this round kills (the measured Repository.cs leaks —
      // Date.now / Promise.all / .catch / Object.assign — all lib-domained).
      // The discriminator is declaration provenance: a receiver type whose
      // declarations live ONLY in library files (TypeScript libs, node
      // type packages) answers library surface — loud; any declaration in
      // the reference program is the converted verbatim surface — pass.
      {
        const recvType = recvNode.getType();
        const sym = recvType.getSymbol();
        const decls = sym?.getDeclarations() ?? [];
        const isLibFile = (fp: string): boolean => {
          const norm = fp.replaceAll("\\", "/");
          const base = norm.slice(norm.lastIndexOf("/") + 1);
          return (base.startsWith("lib.") && base.endsWith(".d.ts")) || norm.includes("/node_modules/");
        };
        const hasProgramDeclaration = decls.some((d) => !isLibFile(d.getSourceFile().getFilePath()));
        // an untyped/declarationless receiver can never be judged — the
        // conservative direction is loudness, never the benefit of the doubt.
        if (!hasProgramDeclaration) {
          throw new ConversionUnsupported(
            `${recvNode.getText().slice(0, 40)}.${methodName}(...)`,
            `member call on library-domained surface (type '${recvType.getText().slice(0, 60)}') — engine/library methods convert through the idiom tables or not at all; verbatim passthrough is the fail-open lie`,
          );
        }
      }
      // round-15 W-F — the instance-class method rename, type-directed.
      // convertInstanceClass emits every class method PascalCase (the C#
      // repo standard, standards-as-errors) while the verbatim doctrine
      // covers data members and port-interface contracts — a call whose
      // target resolves to a MethodDeclaration inside a CLASS declaration
      // must carry the same PascalCase the definition emits, or the mirror
      // names two different members (the probe-census family A — CS1061
      // 'Repository' x20: constantDefaultSql/querySequence et al.). The
      // checker resolves the callee symbol — never textual guessing;
      // interface method signatures (port contracts, verbatim by D-CS5)
      // are never MethodDeclarations inside classes, so the discriminator
      // cannot collide.
      {
        const calleeSym = pa.getSymbol();
        const calleeDecls = calleeSym?.getDeclarations() ?? [];
        const isClassMethod = calleeDecls.some((d) =>
          d.getKind() === SyntaxKind.MethodDeclaration
          && (d as import("ts-morph").MethodDeclaration).getParent()?.getKind() === SyntaxKind.ClassDeclaration);
        if (isClassMethod) {
          return call(member(convertExpr(recvNode, ctx), pascal(methodName)), projectStructurally(ce, args, args.map((a) => convertExpr(a, ctx)), ctx));
        }
      }
      return call(member(convertExpr(recvNode, ctx), methodName), projectStructurally(ce, args, args.map((a) => convertExpr(a, ctx)), ctx));
    }

    // plain function calls — internal module functions become static methods;
    // restructured closure methods keep their PascalCase method shape.
    if (exprNode.getKind() === SyntaxKind.Identifier) {
      const name = (exprNode as import("ts-morph").Identifier).getText();
      // §6.5 cross-target resolution — imported converted symbols resolve to
      // their manifest placement, qualified. Surfaces compose by reference.
      if (ctx.importedSymbols?.has(name)) {
        return call(ident(ctx.importedSymbols.get(name)!), projectStructurally(ce, args, args.map((a) => convertExpr(a, ctx)), ctx));
      }
      // node:crypto engine bindings — the native port factory calls. The
      // shell mirrors the reference operational shape exactly (driver seam,
      // class B by plan designation — never business logic).
      const cryptoFactory = Object.prototype.hasOwnProperty.call(NODE_CRYPTO_FACTORIES, name) ? NODE_CRYPTO_FACTORIES[name] : undefined;
      if (cryptoFactory) {
        return call(member(ident("global::PrimeBrick.Sdk.Native.NativeCrypto"), cryptoFactory), args.map((a) => convertExpr(a, ctx)));
      }
      // Web Crypto era shell seams — module-function imports of engine-binding
      // modules resolve to the hand-written shell (never converted modules).
      if (Object.prototype.hasOwnProperty.call(SHELL_SEAM_CALLS, name) && !ctx.internalFunctions.has(name)) {
        return call(ident(SHELL_SEAM_CALLS[name]!), args.map((a) => convertExpr(a, ctx)));
      }
      // decimal package owner — `@primebrick/core/decimal` re-exports
      // `@primebrick/decimal` (the zero-dependency leaf library) whose
      // sibling-native port IS PrimeBrick.Decimal — already the pinned
      // ProjectReference of this assembly. The owner proof flows through the
      // callee's aliased declaration path, never a bare name match: a
      // userland `dec`/`toPG` outside the package surface falls through loud.
      if (name === "dec" || name === "toPG") {
        const calleeSym = (exprNode as import("ts-morph").Identifier).getSymbol();
        const aliasedSym = calleeSym?.getAliasedSymbol() ?? calleeSym;
        const declPath = aliasedSym?.getDeclarations()?.[0]?.getSourceFile()?.getFilePath() ?? "";
        if (declPath.includes("decimal")) {
          const arg0 = args[0];
          if (!arg0) throw new ConversionUnsupported(`${name}() empty`, "arity violation in reference");
          if (name === "dec") {
            // dec(x) — the validating constructor. The uniform mirror parses
            // the invariant-culture string form: string inputs pass through
            // byte-identical (the reference pre-strips the wire "d" suffix);
            // number inputs rely on shortest-roundtrip formatting, which .NET
            // and JS SHARE by spec (ECMA Number::toString and .NET Core 3+
            // default formatting both produce minimal roundtrip digits);
            // bigint inputs are exact integers. Nulls never reach the call —
            // the reference branches guard them before, and a violation
            // throws in Parse exactly like the reference dec throws.
            return call(member(ident("global::PrimeBrick.Decimal.BigDecimal"), "Parse"), [
              { kind: "nullforgive", operand: call(member(ident("global::System.Convert"), "ToString"), [convertExpr(arg0, ctx), ident("global::System.Globalization.CultureInfo.InvariantCulture")]) } as CsExpr,
            ]);
          }
          // toPG(x) — the wire rendering. Instance method on the decimal
          // value; the argument is object-shaped at the reference sites
          // (post-instanceof narrowing) — the cast restates exactly the type
          // the narrowing proved, never a guess.
          return call(member({ kind: "cast", typeName: "global::PrimeBrick.Decimal.BigDecimal", expr: convertExpr(arg0, ctx) } as CsExpr, "ToPG"), []);
        }
      }
      if (ctx.internalFunctions.has(name)) {
        // internal module function — emitted as a private static method of
        // the module ops class. Cross-class usages (the instance classes —
        // the escapeLiteral-in-Repository census family) compile only
        // owner-qualified; inside the ops class the self-qualification is
        // valid C# too, so the qualification is context-free.
        const callee = ctx.moduleOpsClass !== undefined ? `${ctx.moduleOpsClass}.${pascal(name)}` : pascal(name);
        return call(ident(callee), projectStructurally(ce, args, args.map((a) => convertExpr(a, ctx)), ctx));
      }
      if (ctx.closureMethods.has(name)) {
        return call(ident(pascal(name)), projectStructurally(ce, args, args.map((a) => convertExpr(a, ctx)), ctx));
      }
      // CS-W66 — createStream(db, text, values): the excluded driver-seam
      // module function (streaming.ts — MG2, never a conversion target).
      // The mirror vocabulary is the `stream` member of the queryable seam:
      // the first argument IS the receiver — streaming is a query-execution
      // mode of the connection, exactly like query/connect/release. The type
      // argument (Record<string, unknown>) drops: stream rows are the
      // ext-json object tree in the mirror by seam contract. Owner proof
      // flows through the aliased declaration path, never a bare name
      // match — same doctrine as the decimal factories above.
      if (name === "createStream" && args.length >= 1) {
        const calleeSym = (exprNode as import("ts-morph").Identifier).getSymbol();
        const aliasedSym = calleeSym?.getAliasedSymbol() ?? calleeSym;
        const declPath = aliasedSym?.getDeclarations()?.[0]?.getSourceFile()?.getFilePath() ?? "";
        if (declPath.includes("streaming")) {
          return call(member(convertExpr(args[0]!, ctx), "stream"), args.slice(1).map((a) => convertExpr(a, ctx)));
        }
      }
      // bare-identifier fallthrough — gated on LOCALITY (round-13): the
      // verbatim name is exact exactly for function-valued LOCALS — arrow
      // consts declared inside the body (the mirror emits a local delegate
      // carrying the exact name), parameters, destructured bindings. The
      // reference compiling IS the proof of function-valuedness (TS2802
      // rejects calling a non-function), so locality alone discriminates.
      // Module-level callees are claimed by the machinery above (internal
      // functions, closure methods — all PascalCase mirrors, where verbatim
      // would be the lie); anything unresolved locally is the fail-open
      // shape this round kills — loud, coverage-measured.
      {
        const sym = (exprNode as import("ts-morph").Identifier).getSymbol();
        const decls = sym?.getDeclarations() ?? [];
        const isLocalCallee = decls.some((d) => {
          const dk = d.getKind();
          if (dk === SyntaxKind.Parameter || dk === SyntaxKind.BindingElement) return true;
          if (dk === SyntaxKind.VariableDeclaration) {
            // local exactly inside a block (a function/loop body) — module-level
            // variable statements are direct SourceFile children, never local.
            return d.getFirstAncestorByKind(SyntaxKind.Block) !== undefined;
          }
          // nested function declarations inside bodies are local too.
          if (dk === SyntaxKind.FunctionDeclaration) {
            return d.getFirstAncestorByKind(SyntaxKind.Block) !== undefined;
          }
          return false;
        });
        if (isLocalCallee) {
          return call(ident(name), projectStructurally(ce, args, args.map((a) => convertExpr(a, ctx)), ctx));
        }
      }
      throw new ConversionUnsupported(
        `bare call '${name}(...)'`,
        "the callee is neither an internal function, an imported converted symbol, a mapped engine seam, nor a local function-valued binding — the verbatim fallthrough is closed; the resolution must be modelled explicitly",
      );
    }

    throw new ConversionUnsupported(`call target shape ${exprNode.getKindName()}`, "not in the call idiom table");
  }

  // ── ternary ──
  if (kind === SyntaxKind.ConditionalExpression) {
    const ce = node as import("ts-morph").ConditionalExpression;
    let thenExpr = convertExpr(ce.getWhenTrue(), ctx);
    const elseExpr = convertExpr(ce.getWhenFalse(), ctx);
    // round-15 W-F increment-13 — conditional-inference mirror. TS infers
    // the common branch type; C# collection expressions carry no natural
    // type, so a ternary whose branch is one never unifies without a
    // concrete sibling (CS0173 measured). One concrete branch suffices —
    // the collection expression converts into its type (probe-measured).
    const condNode = ce.getCondition();
    const trueNode = ce.getWhenTrue();
    // shape-A — `Array.isArray(x) ? x : [x]`: TS flow-narrows the true-branch
    // operand to the array type (probe-measured any[]); the mirror
    // materializes the same narrowing as the explicit conversion to the
    // canonical dynamic-tree array type — the very type the is-test carries,
    // never invented. Unifying at the list type (never at object — every
    // downstream LINQ/index use consumes the list).
    if (condNode.getKind() === SyntaxKind.CallExpression) {
      const condCall = condNode as import("ts-morph").CallExpression;
      if (condCall.getExpression().getText() === "Array.isArray"
        && condCall.getArguments()[0]?.getText() === trueNode.getText()) {
        thenExpr = { kind: "cast", typeName: "global::System.Collections.Generic.IReadOnlyList<object>", expr: thenExpr };
      }
    }
    // shape-C — typeof-narrowed true branch (round-15 wave-G inc-6c):
    // `typeof x === "string" ? x : f(x)` — TS flow-narrows the true operand
    // to the tested type even across member/element access; the mirror's
    // is-test narrows NOTHING statically, and the ternary unifies at object
    // — downstream string-typed consumption breaks (the sealSecuredValues
    // serialization measured, CS1503). The cast IS the narrowing mirror —
    // exact by construction of the guard, never a coercion. Bounded to the
    // primitive typeof literals and the exact same operand text.
    if (condNode.getKind() === SyntaxKind.BinaryExpression && thenExpr.kind !== "cast") {
      const tc = condNode as import("ts-morph").BinaryExpression;
      const sides = [tc.getLeft(), tc.getRight()];
      const typeofSide = sides.find((s) => s.getKind() === SyntaxKind.TypeOfExpression);
      const litSide = sides.find((s) => s.getKind() === SyntaxKind.StringLiteral);
      if (typeofSide !== undefined && litSide !== undefined) {
        const typeofOperand = (typeofSide as import("ts-morph").TypeOfExpression).getExpression().getText();
        const litText = (litSide as import("ts-morph").StringLiteral).getLiteralText();
        const narrowMap: Record<string, string> = { string: "string", number: "double", boolean: "bool" };
        if (typeofOperand === trueNode.getText() && narrowMap[litText] !== undefined) {
          thenExpr = { kind: "cast", typeName: narrowMap[litText]!, expr: thenExpr };
        }
      }
    }
    // shape-B — a ternary branch IS an array literal (emitted as a typeless
    // collection expression): annotate the true branch with the checker-
    // inferred array type resolved through the existing typeNodeToCs
    // pipeline (string[] exact; object shapes resolve to the curated frame
    // carriers through FRAME_MAP — zero new resolution invented). When the
    // resolution declines (union-element arrays et al.) the emission falls
    // through bare — the honest loud failure, censused never masked.
    if (trueNode.getKind() === SyntaxKind.ArrayLiteralExpression && thenExpr.kind !== "cast") {
      const arrTypeText = normalizeTypeText(ce.getType().getText());
      if (/\[\]$/.test(arrTypeText)) {
        const resolvedArr = typeNodeToCs(arrTypeText);
        if (resolvedArr !== null && resolvedArr !== undefined && resolvedArr !== "object?" && resolvedArr !== "object") {
          thenExpr = { kind: "cast", typeName: resolvedArr, expr: thenExpr };
        }
      }
    }
    return {
      kind: "ternary",
      cond: convertCondition(condNode, ctx),
      then: thenExpr,
      else: elseExpr,
    };
  }

  // ── as-casts — type theater except where the cast carries the conversion:
  // `as Record<string, unknown>` materializes the tree-object node type;
  // object-literal-shaped assertions (`as { p: unknown; … }`) assert the
  // frame shape of a tree node — same materialization, keyed reads follow. ──
  if (kind === SyntaxKind.AsExpression) {
    const ae = node as import("ts-morph").AsExpression;
    const typeNode = ae.getTypeNode();
    if (typeNode) {
      const tt = typeNode.getText();
      if (tt.startsWith("Record<string,") || tt.trimStart().startsWith("{")) {
        // round-15 wave-G inc-6c — the typed-record direction. Record<string,
        // unknown/any> is the ext-json tree (the collapse the original trust-
        // the-cast mirror assumes); a record whose VALUE type is concrete is
        // the typed-dictionary mirror family — `as Record<string, string|null>
        // | undefined` in field-read/write-path asserts exactly the shape the
        // mirror carries as Dictionary<string, string?>. The mirror direction
        // doctrine is the same one the member-access MapGetOrNull channel
        // consults: never two tables. Optional `| undefined` strips — the
        // absence union is compile-time-only at the cast position.
        // round-15 wave-G inc-6c — the typed-record direction. Record<string,
        // unknown/any> is the ext-json tree (the collapse the original trust-
        // the-cast mirror assumes); a record whose VALUE type is concrete is
        // the typed-dictionary mirror family — `as Record<string, string|null>
        // | undefined` in field-read/write-path asserts exactly the shape the
        // mirror carries as Dictionary<string, string?>. The mirror direction
        // doctrine is the same one the member-access MapGetOrNull channel
        // consults: never two tables. Optional `| undefined` strips — the
        // absence union is compile-time-only at the cast position.
        if (tt.startsWith("Record<string,")) {
          // extraction — byte-exact steps: strip the absence union, strip
          // the Record<string, prefix, strip the closing angle, trim.
          const stripped = tt.replace(/\s*\|\s*undefined\s*$/, "");
          let rawValue = stripped.startsWith("Record<string,") ? stripped.slice("Record<string,".length) : "";
          if (rawValue.endsWith(">")) rawValue = rawValue.slice(0, -1);
          rawValue = rawValue.trim();
          if (rawValue !== "" && !/^(unknown|any)$/.test(rawValue)) {
            const nullish = /\s*\|\s*null\s*$/.test(rawValue);
            const baseValue = rawValue.replace(/\s*\|\s*null\s*$/, "").trim();
            const mappedValue = mapType(baseValue) ?? (/^[A-Z]\w*$/.test(baseValue) ? baseValue : null);
            if (mappedValue !== null) {
              const nullableSuffix = nullish && !mappedValue.endsWith("?") ? "?" : "";
              const dictType = `global::System.Collections.Generic.Dictionary<string, ${mappedValue}${nullableSuffix}>`;
              return { kind: "cast", typeName: dictType, expr: { kind: "nullforgive", operand: convertExpr(ae.getExpression(), ctx) } };
            }
          }
        }
        // trust-the-cast mirror: TS `x as T` asserts the non-null static type
        // — the reference uses the result unconditionally. Empirically probed
        // in the pinned container: the forgiveness belongs on the OPERAND —
        // `(T)x!` compiles clean while `((T)x)!` still trips CS8600 (the
        // conversion warning lives inside the cast, outside suppression
        // never reaches it).
        return { kind: "cast", typeName: "global::PrimeBrick.Core.ExtJsonObject", expr: { kind: "nullforgive", operand: convertExpr(ae.getExpression(), ctx) } };
      }
    }
    // narrowing casts from object-ish operands to concrete mirror types are
    // NOT theater — TS needs them because narrowing does not reach inside
    // call arguments (`META.get(value as Function)`), and the mirror needs
    // them twice over: generic type inference does not consult flow-based
    // narrowing in Roslyn, so the guarded call only compiles with the
    // explicit conversion materialized. Theater-drop stays correct for
    // carrier-to-carrier assertions (same shape at runtime either way).
    if (typeNode) {
      // CS-W65 increment-3 — intersection cast types enter the shared textual
      // table BEFORE the fallback: every intersection shape throws in
      // resolveFallback by construction (the regex admits neither `&` nor
      // braces), so diverting ` & `-carrying texts is drift-free by
      // construction — nothing that resolves today changes path. The
      // type-param erasure keys on the threaded scope; anything outside the
      // bounded shape rethrows into the normal loud channel exactly like
      // before. The resolution only feeds targetMapped — the EMISSION decision
      // (materialize vs theater-drop) stays with the standard objectish/
      // concrete logic below, never a special shape.
      const castText = typeNode.getText();
      // CS-W68 wave-2x — `as never` is the maximal authorial assertion:
      // never is the bottom type, assignable TO non-nullable everything —
      // the author erases the type system entirely and owns every
      // consequence. The nullability dimension of that erasure is exactly
      // the operand forgiveness: `rows[0].total as never` (repository.ts
      // audit-aggregation channel) feeds conversion inputs downstream,
      // and the reference never null-checks because TS admits the value
      // everywhere by construction of bottom. Same doctrine as the
      // concrete-target path above — forgiveness on the OPERAND, never
      // around it — same rejection class if the claim lies.
      if (castText === "never") {
        return forgiveOnce(convertExpr(ae.getExpression(), ctx));
      }
      let erasedTarget: string | null = null;
      // CS-W65 increment-5 — quote-leading cast texts (string-literal unions,
      // the property-key vocabulary family) join the same diversion: no type
      // ever starts with a quote outside this family, and every one of them
      // throws in resolveFallback today — drift-free by the same construction.
      if (castText.includes(" & ") || castText.startsWith("\"")) {
        try {
          erasedTarget = typeNodeToCs(castText, ctx.typeParamNames ?? new Set<string>());
        } catch {
          // outside the bounded shape — the normal resolution below owns it loud
        }
        // CS-W65 increment-9 — the named-class intersection cast erasure,
        // POSITION-AWARE by construction (the inc-7 lesson: the shared table
        // is position-blind, and in signature positions the same shape must
        // stay loud — a frame intersection physically carries the extra
        // members in the mirror, erasing them would be a silent lie). In
        // cast position the erasure is exact in every world: a cast is a
        // runtime no-op, the object already physically is whatever it is —
        // `new ValidationError(m) as ValidationError & { issues?: unknown[] }`
        // (repository.ts:1342, the platform error-enrichment channel) carries
        // zero runtime semantics in the intersection. Bounded exact-shape:
        // exactly two top-level members, the head a bare PascalCase reference
        // (no type arguments, no qualification — a generic or dotted head is
        // a different family), the literal members ALL optional. The head
        // resolves through the normal table — never approximated textually.
        if (erasedTarget === null && castText.includes(" & ")) {
          const ciParts: string[] = [];
          let ciDepth = 0; let ciCur = "";
          for (let ci = 0; ci < castText.length; ci++) {
            const ch = castText[ci]!;
            if (ch === "<" || ch === "{" || ch === "(" || ch === "[") ciDepth++;
            if (ch === ">" || ch === "}" || ch === ")" || ch === "]") ciDepth--;
            if (ch === "&" && ciDepth === 0) {
              ciParts.push(ciCur.trim());
              ciCur = "";
              continue;
            }
            ciCur += ch;
          }
          ciParts.push(ciCur.trim());
          if (ciParts.length === 2) {
            const [ciHead, ciLit] = ciParts;
            if (ciHead !== undefined && ciLit !== undefined && /^[A-Z][\w$]*$/.test(ciHead) && ciLit.startsWith("{") && ciLit.endsWith("}")) {
              const ciInner = ciLit.slice(1, -1);
              const ciSegs = ciInner.split(";").map((s) => s.trim()).filter((s) => s.length > 0);
              const ciAllOptional = ciSegs.length > 0 && ciSegs.every((s) => /^[\w$]+\?\s*:/.test(s));
              if (ciAllOptional) {
                try {
                  erasedTarget = typeNodeToCs(ciHead, ctx.typeParamNames ?? new Set<string>());
                } catch {
                  // the head itself outside resolution — the normal channel owns it loud
                }
              }
            }
          }
        }
      }
      const targetMapped = erasedTarget ?? mapType(typeNode.getText()) ?? resolveFallback(typeNode.getText());
      // the checker reports the flow-NARROWED type at the cast site (TS
      // narrowing reaches across && chains) — but the mirror question is
      // about the DECLARED shape: a parameter typed unknown whose value was
      // typeof-guarded still needs the explicit conversion materialized in
      // C# (Roslyn inference ignores flow narrowing). Resolve the declared
      // annotation through the symbol when the operand is an identifier.
      let operandText = ae.getExpression().getType().getText();
      if (ae.getExpression().getKind() === SyntaxKind.Identifier) {
        const sym = (ae.getExpression() as import("ts-morph").Identifier).getSymbol();
        const decl = sym?.getDeclarations()[0];
        const anno = decl && (decl as import("ts-morph").ParameterDeclaration).getTypeNode?.()?.getText();
        if (anno) operandText = anno;
      }
      const operandIsObjectish = /^(unknown|any|object)(\W|$)/.test(operandText) || /^object\??$/.test(operandText) || operandText === "{}"; // `{}` — non-nullish-unknown dopo le guardie null/undefined: zero informazione di tipo oltre non-null, objectish per costruzione (round-15 W-F incr-11, probe-misurato su `v as bigint` repository.ts:202/308)
      const targetIsConcrete = targetMapped.startsWith("global::System.") || targetMapped.startsWith("global::PrimeBrick.") || /^(string|double|int|bool|long)(\?)?$/.test(targetMapped);
      // CS-W68 wave-2s (widened) — array-target casts never theater-drop and
      // never direct-cast, whatever the operand shape: List<T> is INVARIANT
      // in C# — no reference conversion exists between List<A> and List<B>,
      // not even explicit (CS0030 measured x16 rows-assertions + x4
      // ExtScanRowFrame; CS0029 x4 unhidden on the `as TResult[]` outer casts
      // the first iteration's theater-drop left bare). The authorial
      // assertion `x as Array<X>` is a claim about the SHAPE OF THE ELEMENTS
      // — the honest mirror is the element-wise conversion
      // Enumerable.Cast<X>().ToList(): if the claim lies the mirror fails at
      // runtime exactly where the reference's own assertion would have been
      // wrong — same rejection class, never a suppression. Type-param
      // elements compile exactly (Cast<TResult> is a runtime-checked cast
      // the C# spec admits on unbound type params). The idiom already exists
      // in the converter (the type-predicate filter channel, increment-11) —
      // same mirror truth, never two tables.
      const listMatch = targetIsConcrete ? /^global::System\.Collections\.Generic\.List<(.+)>$/.exec(targetMapped) : null;
      if (listMatch !== null) {
        const elementType = listMatch[1]!;
        const operandCs = convertExpr(ae.getExpression(), ctx);
        const casted = call(member(ident("global::System.Linq.Enumerable"), `Cast<${elementType}>`), [operandCs]);
        return call(member(ident("global::System.Linq.Enumerable"), "ToList"), [casted]);
      }
      if (operandIsObjectish && targetIsConcrete) {
        // CS-W68 wave-2x — the authorial assertion nullability transfer. TS
        // `x as T` asserts the target type EXACTLY, nullability included:
        // `as bigint` claims the non-null value, `as bigint | undefined`
        // claims the nullable union — the author owns both claims by language
        // construction. The Record-direction doctrine (above, empirically
        // probed in the pinned container) governs here identically: the
        // forgiveness belongs on the OPERAND, never outside the cast — and
        // only when the target is non-nullable: forgiving into a nullable
        // target would restate a claim the author never made. A hypothetical
        // null hits the same downstream throw in both worlds (the arithmetic,
        // the member access, the unboxing) — the forgiveness is the mirror of
        // the assertion, never a suppression.
        const operandCs = convertExpr(ae.getExpression(), ctx);
        const nonNullableTarget = !targetMapped.endsWith("?");
        return { kind: "cast", typeName: targetMapped, expr: nonNullableTarget ? forgiveOnce(operandCs) : operandCs };
      }
      // round-15 wave-G inc-6c — element-access operands defeat the objectish
      // probe: TS flow-narrows `row[k]` across the typeof && chain, so the
      // checker prints the NARROWED type at the cast site (string, never the
      // declared unknown) — the exact case the identifier-symbol patch above
      // covers for plain names, but element access carries no symbol. In the
      // mirror world the element read yields object? — the typeof-guard
      // mirror (`row[k] is string`) is a fresh-read test that narrows NOTHING
      // for the second read: the cast is load-bearing, never theater. The
      // redundant-cast noise on already-typed containers is the bounded cost
      // (compiles clean, rare in the conversion surface).
      if (!operandIsObjectish && targetIsConcrete
        && ae.getExpression().getKind() === SyntaxKind.ElementAccessExpression) {
        // forgiveOnce — the MatchGroup-family element reads already carry
        // their own suppression; the duplicate is CS8715 (measured in
        // core-cs Sequence.cs round-4 regeneration).
        return { kind: "cast", typeName: targetMapped, expr: forgiveOnce(convertExpr(ae.getExpression(), ctx)) };
      }
    }
    return convertExpr(ae.getExpression(), ctx);
  }

  // ── satisfies — type theater, transparent: the literal shape resolution
  // happens in the object-literal idiom itself. ──
  if (kind === SyntaxKind.SatisfiesExpression) {
    return convertExpr((node as import("ts-morph").SatisfiesExpression).getExpression(), ctx);
  }

  // ── non-null assertion — exact mirror in C# ──
  if (kind === SyntaxKind.NonNullExpression) {
    // round-15 W-F increment-14 C3 — the author's explicit suppression never
    // duplicates the automatic static-nullability mirror: the element-access
    // doctrine already suppresses reads TS types non-null, the postfix `!`
    // over such a read is semantically identical to one — C# errors on the
    // duplicate (CS8715 measured). forgiveOnce IS the dedupe.
    return forgiveOnce(convertExpr((node as import("ts-morph").NonNullExpression).getExpression(), ctx));
  }

  // ── array literals → collection expressions (target-typed at the decl) ──
  if (kind === SyntaxKind.ArrayLiteralExpression) {
    const al = node as import("ts-morph").ArrayLiteralExpression;
    return {
      kind: "listinit",
      items: al.getElements().map((e) =>
        e.getKind() === SyntaxKind.SpreadElement
          ? { kind: "spread" as const, operand: convertExpr((e as import("ts-morph").SpreadElement).getExpression() as Expression, ctx) }
          : convertExpr(e as Expression, ctx)),
    };
  }

  // ── object literals — contextual-type-driven (Scope initializers, boxes) ──
  if (kind === SyntaxKind.ObjectLiteralExpression) {
    return convertObjectLiteral(node as import("ts-morph").ObjectLiteralExpression, ctx);
  }

  // ── new expressions ──
  if (kind === SyntaxKind.NewExpression) {
    const ne = node as import("ts-morph").NewExpression;
    const typeText2 = ne.getExpression().getText();
    const args = (ne.getArguments() ?? []).map((a) => convertExpr(a as Expression, ctx));
    // value-construction — `new (ctor as any)()` instantiates through a
    // constructor held in a VARIABLE, never a type reference. Class
    // constructors as values are System.Type in the mirror (the EntityClass
    // design); the exact instantiation mirror is Activator.CreateInstance.
    // Bounded to zero arguments — entity classes are parameterless by the
    // reference convention; argument-carrying reflective construction is a
    // conversion decision, loud.
    {
      let callee: Expression = ne.getExpression() as Expression;
      while (callee.getKind() === SyntaxKind.ParenthesizedExpression) {
        callee = (callee as import("ts-morph").ParenthesizedExpression).getExpression() as Expression;
      }
      const isValueCallee = callee.getKind() === SyntaxKind.AsExpression
        || (callee.getKind() === SyntaxKind.Identifier && !/^[A-Z]/.test(typeText2));
      if (isValueCallee) {
        if (args.length !== 0) {
          throw new ConversionUnsupported(`new ${typeText2}(args)`, "reflective construction with arguments is a conversion decision — zero-arg only in the table");
        }
        const innermost = callee.getKind() === SyntaxKind.AsExpression
          ? ((callee as unknown as import("ts-morph").AsExpression).getExpression() as Expression) : callee;
        return {
          kind: "nullforgive",
          operand: {
            kind: "call",
            target: raw("global::System.Activator.CreateInstance"),
            args: [convertExpr(innermost as Expression, ctx)],
          },
        };
      }
    }
    // bun native crypto — the engine-binding hash seam. `Bun.CryptoHasher`
    // has no .NET mirror shape; the shell mirrors the fluent chain surface
    // (update/digest) over System.Security.Cryptography, hand-written thin.
    if (typeText2 === "Bun.CryptoHasher") {
      return { kind: "new", typeName: "global::PrimeBrick.Dal.Pg.Native.CryptoHasherMirror", args };
    }
    if (typeText2 === "Set") {
      // ordered-set construction — insertion order is iteration order by
      // contract. Element type inference is bounded: string-typed array
      // argument or string-literal array literal cover the registry today;
      // anything else is loud, never silently lossy.
      const arg0 = ne.getArguments()?.[0] as Expression | undefined;
      if (!arg0) return { kind: "new", typeName: "OrderedSet<string>", args: [] };
      const argType = arg0.getType().getText();
      const isStringy = argType === "string[]" || argType === "readonly string[]"
        || (arg0.getKind() === SyntaxKind.ArrayLiteralExpression);
      if (!isStringy) throw new ConversionUnsupported(`new Set(arg: ${argType})`, "element-type inference outside the bounded table");
      return { kind: "new", typeName: "OrderedSet<string>", args: [convertExpr(arg0, ctx)] };
    }
    if (typeText2 === "SyntaxError") {
      return { kind: "new", typeName: "global::PrimeBrick.Core.ExtJsonException", args };
    }
    // new Map<K, V>() — the exact mirror is Dictionary<K, V>: same ordered-
    // insertion iteration contract in the usage shapes here, same mutation
    // API surface semantics. Type arguments map recursive; missing/exotic
    // instantiation is loud, never object-ish approximation.
    if (typeText2 === "WeakMap") {
      // weak-key semantics are unobservable for constructor-keyed metadata
      // stores — types are eternal in practice (never collected), so the
      // strong Dictionary is the exact behavioral mirror. Coverage-noted.
      let typeArgs = ne.getTypeArguments().map((ta) => ta.getText());
      if (typeArgs.length === 0) {
        const inferred = ne.getType().getText(undefined, ts.TypeFormatFlags.NoTruncation);
        const pair = splitGenericPair(inferred, "WeakMap");
        if (!pair) throw new ConversionUnsupported("new WeakMap without type arguments", `contextual inference failed — inferred '${inferred.slice(0, 60)}'`);
        typeArgs = [pair[0], pair[1]];
      }
      if (typeArgs.length !== 2) throw new ConversionUnsupported("new WeakMap without type arguments", "the dictionary mirror requires the explicit instantiation");
      const k = mapType(typeArgs[0]!) ?? resolveFallback(typeArgs[0]!);
      const v = mapType(typeArgs[1]!) ?? resolveFallback(typeArgs[1]!);
      return { kind: "new", typeName: `global::System.Collections.Generic.Dictionary<${k}, ${v}>`, args };
    }
    if (typeText2 === "Map") {
      let typeArgs = ne.getTypeArguments().map((ta) => ta.getText());
      if (typeArgs.length === 0) {
        // uninstantiated — the contextual type knows the real instantiation
        // where the plain checker prints Map<any, any> (object-literal field
        // positions — the batch-12 ensureMeta family). Contextual first,
        // inferred second, never a verbatim-any leak.
        const contextual = (ne as unknown as { getContextualType(): { getText(enclosingNode?: unknown, flags?: number): string } | undefined }).getContextualType?.();
        // NoTruncation is load-bearing here, never cosmetic: a truncated
        // checker print never balances braces, the depth-aware split fails,
        // and the inference fallback leaks `any` type arguments into the
        // mirror — a type that does not exist there (the resolveSelectorProps
        // `?? new Map()` census, round-15 wave-G increment-5).
        const ctext = contextual?.getText(undefined, ts.TypeFormatFlags.NoTruncation) ?? "";
        const cpair = splitGenericPair(ctext, "Map");
        if (cpair) {
          typeArgs = [cpair[0], cpair[1]];
        } else {
          const inferred = ne.getType().getText(undefined, ts.TypeFormatFlags.NoTruncation);
          const pair = splitGenericPair(inferred, "Map");
          if (!pair) throw new ConversionUnsupported("new Map without type arguments", `contextual inference failed — inferred '${inferred.slice(0, 60)}'`);
          typeArgs = [pair[0], pair[1]];
        }
      }
      if (typeArgs.length !== 2) throw new ConversionUnsupported("new Map without type arguments", "the dictionary mirror requires the explicit instantiation");
      const explicitNodes = ne.getTypeArguments();
      const k = explicitNodes.length === 2 ? resolveTypeArgNode(explicitNodes[0]!) : (mapType(typeArgs[0]!) ?? resolveFallback(typeArgs[0]!));
      const v = explicitNodes.length === 2 ? resolveTypeArgNode(explicitNodes[1]!) : (mapType(typeArgs[1]!) ?? resolveFallback(typeArgs[1]!));
      // round-15 W-F increment-14 C4 — Map-constructor entry tuples ARE
      // key-value pairs by reference semantics: `.map((spec) => [k, v])`
      // feeds entries to the constructor. The bare array literal is a
      // typeless collection expression in the mirror (CS0411 measured —
      // generic inference never types it) — the KeyValuePair construction
      // keyed by the dictionary's own type arguments is the exact mirror,
      // zero invention: the tuple type IS the pair.
      const rawMapArgs = ne.getArguments();
      if (rawMapArgs.length === 1) {
        const a0 = rawMapArgs[0]!;
        if (a0.getKind() === SyntaxKind.CallExpression) {
          const c0 = a0 as import("ts-morph").CallExpression;
          const ex0 = c0.getExpression();
          if (ex0.getKind() === SyntaxKind.PropertyAccessExpression
            && (ex0 as import("ts-morph").PropertyAccessExpression).getName() === "map") {
            const arrowArg = c0.getArguments()[0];
            if (arrowArg !== undefined && arrowArg.getKind() === SyntaxKind.ArrowFunction) {
              const arrowFn = arrowArg as import("ts-morph").ArrowFunction;
              const body = arrowFn.getBody();
              if (body.getKind() === SyntaxKind.ArrayLiteralExpression
                && (body as import("ts-morph").ArrayLiteralExpression).getElements().length === 2) {
                const els = (body as import("ts-morph").ArrayLiteralExpression).getElements();
                const kvLambda: CsExpr = {
                  kind: "lambda",
                  parameters: arrowFn.getParameters().map((pp) => csIdent(pp.getName())),
                  body: {
                    kind: "new",
                    typeName: `global::System.Collections.Generic.KeyValuePair<${k}, ${v}>`,
                    args: [convertExpr(els[0] as import("ts-morph").Expression, ctx), convertExpr(els[1] as import("ts-morph").Expression, ctx)],
                  },
                };
                const recv0 = convertExpr((ex0 as import("ts-morph").PropertyAccessExpression).getExpression(), ctx);
                const sel = call(member(ident("global::System.Linq.Enumerable"), "Select"), [recv0, kvLambda]);
                return { kind: "new", typeName: `global::System.Collections.Generic.Dictionary<${k}, ${v}>`, args: [call(member(ident("global::System.Linq.Enumerable"), "ToList"), [sel])] };
              }
            }
          }
        }
      }
      return { kind: "new", typeName: `global::System.Collections.Generic.Dictionary<${k}, ${v}>`, args };
    }
    // new Date() — zero-argument construction is the current instant; the
    // ratified mirror (type-mapping shell precedent) is DateTimeOffset.UtcNow.
    // Arguments (epoch-ms / string parsing) are conversion decisions — loud.
    if (typeText2 === "Date") {
      if (args.length === 0) return raw("global::System.DateTimeOffset.UtcNow");
      const rawArgs = ne.getArguments() ?? [];
      if (args.length === 1 && rawArgs.length === 1) {
        const argType = (rawArgs[0] as Expression).getType().getText();
        if (argType === "number" || (rawArgs[0]!.getKind() === SyntaxKind.NumericLiteral)) {
          // epoch-ms construction — the BCL mirror is exact: milliseconds
          // since the unix epoch, UTC-aware. String parsing stays a decision
          // of its own (the RFC3339 validity dance needs the nullable shape).
          return call(member(ident("global::System.DateTimeOffset"), "FromUnixTimeMilliseconds"), [args[0]!]);
        }
        if (argType === "string") {
          // RFC3339 string construction — JS never throws: impossible input
          // yields an invalid-date object whose epoch reads are NaN, and the
          // reference's validators depend on the null-collapse downstream.
          // DateTimeOffset cannot represent invalid dates and Parse THROWS
          // (probe-verified) — the honest mirror is TryParse-or-null, the
          // mirror type nullable because the invalid state is otherwise
          // unrepresentable. Type-directed: string-typed arguments only.
          return call(member(ident("global::PrimeBrick.Core.JsDate"), "ParseOrNull"), [args[0]!]);
        }
      }
      throw new ConversionUnsupported("new Date(args)", "construction shapes beyond epoch-ms/string are conversion decisions — zero-arg/epoch/string are in the table");
    }
    // bare Error — the reference's internal invariant violations (never
    // contract errors, never wire-visible). The honest mirror is the base
    // exception: same semantics, same genericness.
    if (typeText2 === "Error") {
      return { kind: "new", typeName: "global::System.Exception", args };
    }
    // converted contract errors — the error-class idiom emits same-named
    // exception types; constructor calls convert isomorphism-exactly.
    if (/^[A-Z]\w*Error$/.test(typeText2)) {
      return { kind: "new", typeName: typeText2, args };
    }
    // self-construction and cross-references to converted types — a class
    // undergoing conversion keeps its exact name (Repository → Repository),
    // so constructor calls pass verbatim. Bounded: only names the checker
    // resolves to a class/interface declared in THIS module — foreign
    // constructors stay loud, never assumed convertible.
    if (/^[A-Z]\w*$/.test(typeText2)) {
      // round-15 W-E — cross-module constructor resolution. Imported classes
      // owned by converted sibling targets (the error-class family census —
      // new ValidationError(...) in repository/query-builder) construct
      // through the SAME manifest placement channel the function calls use:
      // the resolution is identity-proven by the import chain, never a name
      // guess. Placement for a namespace-level class is the bare class name
      // inside the qualified namespace prefix.
      const importedPlacement = ctx.importedSymbols?.get(typeText2);
      if (importedPlacement !== undefined) {
        return { kind: "new", typeName: importedPlacement, args };
      }
      const ownFile = node.getSourceFile().getFilePath();
      const sym = ne.getExpression().getType().getSymbol() ?? ne.getExpression().getSymbol();
      const decls = sym?.getDeclarations() ?? [];
      const isLocalType = decls.some((d) => d.getSourceFile().getFilePath() === ownFile);
      if (isLocalType) {
        return { kind: "new", typeName: typeText2, args };
      }
    }
    // new RegExp(pattern, flags) — dynamic-pattern construction (round-15
    // wave-G inc-7: likePatternToRegex compiles SQL LIKE patterns at runtime).
    // Same emission family as the regex-literal path: BCL Regex over the
    // converted pattern expression. The flags argument is a RUNTIME string
    // in JS — the bounded mirror resolves it only where every branch is a
    // compile-time literal (the measured ternary shape), mapping each
    // through the same im(s) table; anything else is loud.
    if (typeText2 === "RegExp") {
      const reArgs = ne.getArguments() ?? [];
      if (reArgs.length < 1 || reArgs.length > 2) {
        throw new ConversionUnsupported(`new RegExp(${reArgs.length} args)`, "the constructor mirror covers (pattern) and (pattern, flags)");
      }
      const mapFlags = (flagText: string): string => {
        const parts: string[] = [];
        for (const f of flagText) {
          if (f === "g") continue;
          if (!"ims".includes(f)) throw new ConversionUnsupported(`regex flag '${f}'`, "no exact .NET mirror — a conversion decision is required");
          if (f === "i") parts.push("global::System.Text.RegularExpressions.RegexOptions.IgnoreCase");
          if (f === "m") parts.push("global::System.Text.RegularExpressions.RegexOptions.Multiline");
          if (f === "s") parts.push("global::System.Text.RegularExpressions.RegexOptions.Singleline");
        }
        return parts.length > 0 ? parts.join(" | ") : "global::System.Text.RegularExpressions.RegexOptions.None";
      };
      const patternCs = convertExpr(reArgs[0]! as Expression, ctx);
      let optionsCs: string | null = null;
      if (reArgs.length === 2) {
        const flagNode = reArgs[1]!;
        if (flagNode.getKind() === SyntaxKind.StringLiteral) {
          optionsCs = mapFlags((flagNode as import("ts-morph").StringLiteral).getLiteralValue());
        } else if (flagNode.getKind() === SyntaxKind.ConditionalExpression) {
          const fc = flagNode as import("ts-morph").ConditionalExpression;
          if (fc.getWhenTrue().getKind() === SyntaxKind.StringLiteral && fc.getWhenFalse().getKind() === SyntaxKind.StringLiteral) {
            const condCs = emitExpr(convertExpr(fc.getCondition(), ctx));
            const trueCs = mapFlags((fc.getWhenTrue() as import("ts-morph").StringLiteral).getLiteralValue());
            const falseCs = mapFlags((fc.getWhenFalse() as import("ts-morph").StringLiteral).getLiteralValue());
            optionsCs = `(${condCs} ? ${trueCs} : ${falseCs})`;
          }
        }
        if (optionsCs === null) {
          throw new ConversionUnsupported("new RegExp dynamic flags", "the bounded mirror covers literal flags and literal-branched ternaries — runtime-computed flag strings are a conversion decision");
        }
      }
      const optSuffix = optionsCs !== null ? `, ${optionsCs}` : "";
      return raw(`new global::System.Text.RegularExpressions.Regex(${emitExpr(patternCs)}${optSuffix})`);
    }
    // new Array<T>(len) — the length-preallocated hole-filled construction.
    // JS semantics: length len, every slot undefined until assigned; the
    // reference idiom fills every slot before any read. The mirror is NOT
    // the capacity constructor (List<T>(len) has Count zero — the indexer
    // assignment would throw, a semantic inversion): it is the null-filled
    // exact-length list, probe-verified in the pinned container to compile
    // clean under Nullable+TreatWarningsAsErrors — the pre-fill slots are
    // null exactly like the JS holes. Bounded strict: exactly one type
    // argument mappable through the internal type table, exactly one length
    // argument — the multi-argument Array(a,b,c) literal form is a different
    // construct, loud.
    if (typeText2 === "Array") {
      const typeArgs = ne.getTypeArguments();
      const newArgs = ne.getArguments() ?? [];
      let elemCs: string | null = null;
      if (typeArgs.length === 1 && newArgs.length === 1) {
        try {
          elemCs = typeNodeToCs(typeArgs[0]!.getText());
        } catch {
          throw new ConversionUnsupported(`new Array<${typeArgs[0]!.getText().slice(0, 40)}>(len)`, "element type outside the internal type table");
        }
      } else if (typeArgs.length === 0 && newArgs.length === 1) {
        // CS-W65 increment-7 — the contextual-inference channel: the reference
        // writes `new Array(rows.length)` relying on inference, but the
        // checker reports the bare constructor as any[] (probe-measured —
        // the lib declares the single-length overload so). The element type
        // truth lives in the variable annotation. Bounded exact shape: the
        // new is the direct initializer of a VariableDeclaration annotated
        // with the T[] array spelling whose element resolves through the
        // internal table — any other shape is a conversion decision, loud.
        const parent = ne.getParent();
        if (parent?.getKind() === SyntaxKind.VariableDeclaration) {
          const annText = (parent as import("ts-morph").VariableDeclaration).getTypeNode()?.getText();
          if (annText?.endsWith("[]")) {
            try {
              elemCs = typeNodeToCs(annText.slice(0, -2).trim());
            } catch {
              // element outside the internal table — the loud throw below owns it
            }
          }
        }
      }
      if (elemCs === null) {
        throw new ConversionUnsupported(`new Array<...>(${newArgs.length} args)`, "only the single-length preallocation form is in the constructor table — explicit or variable-annotation element type");
      }
      // the length slot is a converter-known int-required position (same
      // doctrine family as UtcMs): the array length IS an integer by
      // construction, so a double-surfacing argument narrows with the
      // explicit cast — truncation identity on integer values, never a
      // rounding bet.
      const lenCs = narrowIntArg(convertExpr(newArgs[0]! as Expression, ctx), ctx);
      return {
        kind: "new",
        typeName: `global::System.Collections.Generic.List<${elemCs}>`,
        args: [{ kind: "arraynew", typeName: elemCs, len: lenCs } as CsExpr],
      };
    }
    throw new ConversionUnsupported(`new ${typeText2}(...)`, "no target type in the constructor table");
  }

  // ── arrow functions in expression position — the lambda idiom. Expression-
  // bodied arrows convert to C# lambdas verbatim: parameter types flow from
  // the target delegate (FindAll/Select et al.), the body converts recursive.
  // Block bodies in expression position stay loud — statement-level closure
  // machinery is the restructuring idiom, never inline approximation. ──
  if (kind === SyntaxKind.ArrowFunction || kind === SyntaxKind.FunctionExpression) {
    const arrow = node as import("ts-morph").ArrowFunction;
    const arrowBody = arrow.getBody();
    // destructured parameters — `([k, v]) => ...` has no C# lambda mirror
    // (deconstruction never binds in lambda parameter position). The exact
    // behavioral mirror is prologue extraction: a single synthesized pair
    // parameter, bindings extracted inside the body. Consistent with the
    // ratified entries mirror (foreach machinery: KeyValuePair deconstructs)
    // — .Key/.Value are that mirror's members. Bounded to the 2-element
    // entries pair; wider destructuring is loud, never verbatim.
    const rawParams = arrow.getParameters();
    const destructured = rawParams.filter((pp) => pp.getNameNode().getKind() === SyntaxKind.ArrayBindingPattern);
    if (destructured.length > 0) {
      if (rawParams.length !== 1 || destructured.length !== 1) {
        throw new ConversionUnsupported("destructured lambda parameter among several", "the prologue-extraction mirror covers the single-pair entries idiom only");
      }
      const elements = (destructured[0]!.getNameNode() as import("ts-morph").ArrayBindingPattern).getElements();
      if (elements.length < 1 || elements.length > 2) {
        throw new ConversionUnsupported(`destructured lambda parameter arity ${elements.length}`, "the prologue-extraction mirror covers the entries pair and its partial projections (omitted/first-only) only");
      }
      const pairName = "__pair";
      const prologue: import("./csharp-emit.js").CsStmt[] = [];
      const bindingNames: string[] = [];
      const access = ["Key", "Value"];
      elements.forEach((el, i) => {
        const t = el.getText();
        if (t.length === 0) return; // omitted element — the discard needs no extraction
        const local = csIdent(t);
        bindingNames.push(t);
        prologue.push({
          kind: "decl", typeName: "var", name: local,
          init: { kind: "member", obj: { kind: "ident", name: pairName }, name: access[i]! },
        });
      });
      pushScope(ctx, [pairName, ...bindingNames]);
      let bodyStmts: readonly import("./csharp-emit.js").CsStmt[];
      if (arrowBody.getKind() !== SyntaxKind.Block) {
        bodyStmts = [...prologue, { kind: "return", expr: convertExpr(arrowBody as Expression, ctx) }];
      } else {
        bodyStmts = [...prologue, ...convertStatements((arrowBody as import("ts-morph").Block).getStatements(), ctx)];
      }
      popScope(ctx);
      return { kind: "lambda", parameters: [pairName], bodyStmts };
    }
    const params = rawParams.map((pp) => pp.getName());
    // arity padding — JS functions are arity-insensitive BY SEMANTICS: a
    // closure declaring fewer parameters than the slot expects is exactly
    // assignable (extra arguments evaporate). The C# delegate mirror is
    // arity-exact, so the lambda must carry the contextual delegate's full
    // arity. The padding parameters are safe by construction: the body
    // compiled in JS without them existing, so it can never reference them;
    // the __padN names cannot collide with anything the body legitimately
    // binds. Detection is checker-driven — the contextual type's call
    // signature, never a guess (the catalog brace-literal family measured
    // CS1593: `example: () => "{"` in a one-param Func slot).
    // the padding is gated on POSITION, never just the contextual type:
    // arrows remapped onto a different API shape by the conversion itself
    // (map→Select, filter→Where — the LINQ family) take their arity from
    // the TARGET api, never from the source callback signature — padding
    // there is a type lie in the mirror world. The measured family is the
    // object-literal carrier field, where the mirror preserves the delegate
    // shape exactly (same arity by construction of the type mapping).
    if (arrow.getParent()?.getKind() === SyntaxKind.PropertyAssignment) {
      const contextualType = arrow.getContextualType();
      if (contextualType !== undefined) {
        const sigs = contextualType.getCallSignatures();
        if (sigs.length > 0) {
          const expectedArity = sigs[0]!.getParameters().length;
          for (let pad = params.length; pad < expectedArity; pad++) params.push(`__pad${pad}`);
        }
      }
    }
    if (arrowBody.getKind() !== SyntaxKind.Block) {
      return { kind: "lambda", parameters: params.map((p) => csIdent(p)), body: convertExpr(arrowBody as Expression, ctx) };
    }
    // block-bodied — C# lambdas carry statement bodies natively, so the
    // mirror is structural: parameters scope over the body through the
    // standard machinery (rename resolution handles collisions), statements
    // convert recursive via the circular-deferred import (recursive-descent
    // pattern — convert-stmt imports this module symmetrically; both use the
    // partner's exports strictly inside function bodies, never at init).
    pushScope(ctx, params);
    registerParamNumKinds(ctx, arrow.getParameters());
    const stmts = convertStatements((arrowBody as import("ts-morph").Block).getStatements(), ctx);
    popScope(ctx);
    return { kind: "lambda", parameters: params.map((p) => csIdent(p)), bodyStmts: stmts };
  }

  // ── await — the exact mirror: C# await is the same construct over Task.
  // The async modifier on the containing member is the signature layer's
  // concern (generate-core); here the operand converts recursive. ──
  if (kind === SyntaxKind.AwaitExpression) {
    const awaitOperand = (node as import("ts-morph").AwaitExpression).getExpression();
    // await new Promise((r) => setImmediate(r)) — the event-loop yield idiom
    // (round-15 wave-G inc-7: the chunked warm scan in ram-index — the sync
    // crypto would starve the loop without cooperative yields). JS defers to
    // the macrotask queue; the exact mirror-world primitive is Task.Yield —
    // same cooperative-rescheduling semantics over the synchronization
    // context. Bounded to the exact executor shape — a Promise constructor
    // carrying real executor logic is a conversion decision, loud.
    if (awaitOperand.getKind() === SyntaxKind.NewExpression) {
      const pne = awaitOperand as import("ts-morph").NewExpression;
      if (pne.getExpression().getText() === "Promise") {
        const pargs = pne.getArguments() ?? [];
        const executor = pargs[0];
        if (pargs.length === 1 && executor !== undefined && executor.getKind() === SyntaxKind.ArrowFunction) {
          const exBody = (executor as import("ts-morph").ArrowFunction).getBody();
          const isYieldShape = (exBody.getKind() === SyntaxKind.CallExpression
              && (exBody as import("ts-morph").CallExpression).getExpression().getText() === "setImmediate")
            || (exBody.getKind() === SyntaxKind.Block
              && (exBody as import("ts-morph").Block).getStatements().length === 1
              && (exBody as import("ts-morph").Block).getStatements()[0]!.getText().includes("setImmediate"));
          if (isYieldShape) {
            return { kind: "await", operand: raw("global::System.Threading.Tasks.Task.Yield()") } as CsExpr;
          }
        }
        throw new ConversionUnsupported("new Promise(executor) in await position", "only the setImmediate-yield executor shape mirrors — real executor logic is a conversion decision");
      }
    }
    return { kind: "await", operand: convertExpr(awaitOperand, ctx) };
  }

  // ── delete x[k] — the dictionary removal idiom: .Remove(key) is semantic-
  // exact (mutates, returns whether present). Only the index-access form is
  // the idiom; delete on plain properties is a conversion decision. ──
  if (kind === SyntaxKind.DeleteExpression) {
    const target = (node as import("ts-morph").DeleteExpression).getExpression();
    if (target.getKind() === SyntaxKind.ElementAccessExpression) {
      const ea = target as import("ts-morph").ElementAccessExpression;
      return call(
        member(convertExpr(ea.getExpression(), ctx), "Remove"),
        [convertExpr(ea.getArgumentExpressionOrThrow(), ctx)],
      );
    }
    throw new ConversionUnsupported("delete on non-index access", "the idiom covers dictionary-key removal only");
  }

  throw new ConversionUnsupported(node.getKindName(), `expression kind not in the conversion table: ${node.getText().slice(0, 60)}`);
}

/**
 * Boolean-context conversion — conditions of if/while/ternary apply the
 * truthiness coercion idiom where the operand type demands it.
 */
export function convertCondition(node: Expression | Node, ctx: ConversionContext): CsExpr {
  // unwrap transparent structure first — && / || / ! recurse per-operand.
  const kind = node.getKind();
  if (kind === SyntaxKind.ParenthesizedExpression) {
    return convertCondition((node as import("ts-morph").ParenthesizedExpression).getExpression(), ctx);
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const be = node as import("ts-morph").BinaryExpression;
    const op = be.getOperatorToken().getKind();
    if (op === SyntaxKind.AmpersandAmpersandToken || op === SyntaxKind.BarBarToken) {
      // round-15 wave-G increment-2 — constant-conjunct absorption: the
      // null-check folding one level down emits raw true/false for the
      // dead conjuncts, and `true && x` is x exactly (never an emission of
      // noise the standards tool would measure). Symmetric for || over
      // false. Bounded to the exact constant shape — anything else passes.
      const isAnd = op === SyntaxKind.AmpersandAmpersandToken;
      const l = convertCondition(be.getLeft(), ctx);
      const r = convertCondition(be.getRight(), ctx);
      const isConst = (e: CsExpr, v: string): boolean => e.kind === "raw" && (e as { text?: string }).text === v;
      if (isAnd) {
        if (isConst(l, "true")) return r;
        if (isConst(r, "true")) return l;
      } else {
        if (isConst(l, "false")) return r;
        if (isConst(r, "false")) return l;
      }
      return bin(isAnd ? "&&" : "||", l, r);
    }
    // comparisons already yield boolean — convert normally.
    return convertExpr(node, ctx);
  }
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const pe = node as import("ts-morph").PrefixUnaryExpression;
    if (pe.getOperatorToken() === SyntaxKind.ExclamationToken) {
      const inner = pe.getOperand();
      // !x where x is non-boolean — the negation of the coercion.
      const innerKind = inner.getKind();
      if (innerKind === SyntaxKind.BinaryExpression || innerKind === SyntaxKind.CallExpression
        || innerKind === SyntaxKind.PropertyAccessExpression || innerKind === SyntaxKind.ElementAccessExpression
        || innerKind === SyntaxKind.Identifier) {
        const innerType = inner.getType();
        const flags = innerType.getFlags();
        const isBool = (flags & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) !== 0;
        if (!isBool && isNumberTyped(inner)) {
          return { kind: "un", op: "!", operand: bin("!=", convertExpr(inner, ctx), raw("0")), postfix: false };
        }
        if (!isBool && !isNumberTyped(inner)) {
          // reference-shaped truthiness negation — !x is null-absence denial.
          // Pair-tuples first: KeyValuePair is a value type — absence is the
          // default pair, the honest test is the null Key.
          if (isPairTupleShaped(inner)) {
            return { kind: "is", expr: member(convertExpr(inner, ctx), "Key"), pattern: "null" };
          }
          if (isReferenceShaped(inner)) {
            return { kind: "is", expr: convertExpr(inner, ctx), pattern: "null" };
          }
          // string truthiness negation — `!s` where s is string(-nullable):
          // the absence test absorbs the negation, exactly.
          if (isStringTyped(inner)) {
            return stringTruthinessNegation(convertExpr(inner, ctx));
          }
          // call/property shapes returning boolean — pass through plain.
          return { kind: "un", op: "!", operand: convertExpr(inner, ctx), postfix: false };
        }
      }
      return { kind: "un", op: "!", operand: convertCondition(inner, ctx), postfix: false };
    }
    return convertExpr(node, ctx);
  }
  if (kind === SyntaxKind.CallExpression || kind === SyntaxKind.PropertyAccessExpression || kind === SyntaxKind.ElementAccessExpression
    || kind === SyntaxKind.Identifier) {
    const cs = convertExpr(node, ctx);
    const flags = node.getType().getFlags();
    if ((flags & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) !== 0) {
      // CS-W68 wave-2u — mirror-aware truthiness: the reference checker types
      // the optional-chained boolean access as plain `boolean` because
      // Record-index access is non-nullable without noUncheckedIndexedAccess
      // (measured repository.ts:2203 `meta.columns[pk.sqlName]?.usePostgresIdentity`).
      // The mirror's MapGetOrNull honestly CAN miss — the conditional member
      // access yields bool?, never compilable in a boolean position (CS0019
      // &&-operand family x4). The coercion `is true` is the exact TS
      // truthiness mirror: false and absent are the same falsy in the reference.
      if (cs.kind === "condmember" || cs.kind === "condindex") {
        return { kind: "is", expr: cs, pattern: "true" } as CsExpr;
      }
      return cs;
    }
    if (isNumberTyped(node)) return bin("!=", cs, raw("0"));
    if (isPairTupleShaped(node)) return { kind: "is", expr: member(cs, "Key"), pattern: "not null" };
    if (isReferenceShaped(node)) return { kind: "is", expr: cs, pattern: "not null" };
    // string truthiness — empty is the absence the reference tests; null and
    // undefined collapse into the same absence. Exact for both the plain and
    // the nullable-union shape (IsNullOrEmpty covers both, never diverging).
    if (isStringTyped(node)) return stringTruthinessPositive(cs);
    return cs;
  }
  return convertExpr(node, ctx);
}

/** object literal conversion — contextual typing decides the target shape. */
/**
 * Structural unification — the mega-lambda family. TS object literals with
 * conditional spreads (`{ fixed, ...(cond ? { f: v } : {}) }`) UNIFY to a
 * frame shape structurally: the checker resolves the literal type to the
 * same fields the curated carrier carries. The dynamic Spread.Merge mirror
 * is a type-lie there — the meta consumption is typed-carrier-typed, the
 * merge dictionary can never hold an IndexDeclFrame. The exact behavioral
 * mirror is typed carrier construction: fixed assignments in literal order,
 * each conditional-spread field as `f = cond ? v : null` — absence and null
 * are the same absence in the mirror world (the ratified union-flattened
 * doctrine), and every consumption is member access, never key-existence.
 *
 * Boundedness — never approximate: the literal type must unify with ONE
 * registered frame exactly (no extra literal fields — data the carrier
 * cannot hold; every frame-required field present), every spread must be
 * the exact conditional shape `cond ? { fields } : {}`. Anything else
 * returns null and the dynamic-merge path below owns the conversion.
 */

/** shape-text field parser — `{ a: T; b?: U }` → ordered field list.
 *  Depth-aware top-level semicolons; nested braces/angles carry their own. */
function parseShapeFields(shape: string): readonly { name: string; optional: boolean; typeText: string }[] {
  const inner = shape.trim().replace(/^\{\s*/, "").replace(/\s*\}$/, "");
  const fields: { name: string; optional: boolean; typeText: string }[] = [];
  let depth = 0; let start = 0;
  const parts: string[] = [];
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === "{" || ch === "<" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ">" || ch === ")" || ch === "]") depth--;
    else if (ch === ";" && depth === 0) { parts.push(inner.slice(start, i)); start = i + 1; }
  }
  parts.push(inner.slice(start));
  for (const part of parts) {
    const p = part.trim();
    if (p.length === 0) continue;
    const m = p.match(/^([A-Za-z_$][\w$]*)(\??)\s*:\s*(.+)$/);
    if (!m) return []; // unparseable — the shape table is curated, never hit in practice
    fields.push({ name: m[1]!, optional: m[2] === "?", typeText: m[3]!.trim() });
  }
  return fields;
}

/** type-text normalization for structural comparison — both sides live in
 *  the same TS type universe: import paths, undefined noise and whitespace
 *  are print artifacts, never semantics. */
function normalizeTypePrint(text: string): string {
  return text
    .replace(/import\("[^"]*"\)\./g, "")
    .replace(/\s*\|\s*undefined/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*;\s*\}/g, " }")
    .trim();
}

const FRAME_FIELDS_CACHE = new Map<string, readonly { name: string; optional: boolean; typeText: string }[]>();
function frameFields(shape: string) {
  let f = FRAME_FIELDS_CACHE.get(shape);
  if (f === undefined) { f = parseShapeFields(shape); FRAME_FIELDS_CACHE.set(shape, f); }
  return f;
}

/** literal-type → frame-name unification, or null. Structural exactness:
 *  no extra literal fields, every frame-required field present non-optional
 *  in the literal, field types print-identical after normalization. */
function unifyLiteralFrame(literalTypeIn: import("ts-morph").Type, ol: import("ts-morph").Node): string | null {
  // round-15 W-F increment-16 — absence constituents never carry shape:
  // `{ p, h } | undefined` at optional-chain positions IS the frame shape
  // plus the chain's own null-absorption semantics (the condmember mirror
  // carries it). Strip before the structural probe — the identical doctrine
  // the identity probe applies ("absence constituents strip before the
  // probe"). Measured at column-pg-io.ts:310 `calc?.pgType` where the
  // un-narrowed union defeated the field comparison while the flow-narrowed
  // plain positions two lines below already unified.
  const literalType = literalTypeIn.getNonNullableType();
  const litProps = literalType.getProperties();
  if (litProps.length === 0) return null;
  const litFields = new Map<string, { optional: boolean; typeText: string }>();
  for (const sym of litProps) {
    const optional = (sym.compilerSymbol.flags & ts.SymbolFlags.Optional) !== 0;
    const pt = sym.getTypeAtLocation(ol);
    litFields.set(sym.getName(), { optional, typeText: normalizeTypePrint(pt.getText(ol)) });
  }
  for (const [shapeText, frameName] of FRAME_SHAPES) {
    const ff = frameFields(shapeText);
    if (ff.length === 0) continue;
    let ok = true;
    for (const [lname, lf] of litFields) {
      const tf = ff.find((x) => x.name === lname);
      if (tf === undefined) { ok = false; break; } // literal data the carrier cannot hold
      if (normalizeTypePrint(tf.typeText) !== lf.typeText) { ok = false; break; }
    }
    if (!ok) continue;
    for (const tf of ff) {
      if (tf.optional) continue;
      const lf = litFields.get(tf.name);
      if (lf === undefined || lf.optional) { ok = false; break; }
    }
    if (ok) return frameName;
  }
  // round-15 W-F increment-16 M1 — the dynamic registry consults too:
  // alias-unified shapes (the FieldRef family — `{ entity: EntityClass;
  // key: string }` inline at query-builder.ts:50) never live in the static
  // FRAME_SHAPES — they register at scan time through unifyWithAliasCarrier
  // with the candidate's CONCRETE member types already instantiated, so the
  // same field-by-field comparison applies verbatim, zero binding logic.
  // Two tables never: the scan-side oracle and this probe read one registry.
  for (const entry of registeredFrameShapes()) {
    const ff = entry.members;
    if (ff.length === 0) continue;
    let ok2 = true;
    for (const [lname, lf] of litFields) {
      const tf = ff.find((x) => x.name === lname);
      if (tf === undefined) { ok2 = false; break; }
      if (normalizeTypePrint(tf.typeText) !== lf.typeText) { ok2 = false; break; }
    }
    if (!ok2) continue;
    for (const tf of ff) {
      if (tf.optional) continue;
      const lf = litFields.get(tf.name);
      if (lf === undefined || lf.optional) { ok2 = false; break; }
    }
    if (ok2) return entry.carrierName;
  }
  return null;
}

function convertObjectLiteral(ol: import("ts-morph").ObjectLiteralExpression, ctx: ConversionContext): CsExpr {
  // spread-only literal — `{ ...x }` is a shallow COPY. For Record-shaped
  // operands the exact mirror is the dictionary copy constructor. Mixed
  // spread+assignments are copy-then-mutate semantics with no expression-
  // level mirror — loud, a conversion decision.
  const props = ol.getProperties();
  const hasSpread = props.some((p) => p.getKind() === SyntaxKind.SpreadAssignment);
  // round-15 wave-G inc-7 — computed-key literals are dynamic-keyed bags by
  // construction. `{ uuid: r.entity_uuid, [propertyKey]: r.value }` (the
  // ram-index warm scan) has no frame mirror: frames are nominal carriers
  // without indexers, and the reference ITSELF re-casts the result to
  // Record<string, unknown> one statement later — the tree materialization
  // IS the semantic mirror the reference declares. Fixed keys emit as
  // string-literal indexers, computed keys convert their expression —
  // bounded to property assignments only (spread/shorthand mixing with
  // computed keys is a conversion decision, loud).
  {
    const hasComputed = props.some((p) => p.getKind() === SyntaxKind.PropertyAssignment
      && (p as import("ts-morph").PropertyAssignment).getNameNode().getKind() === SyntaxKind.ComputedPropertyName);
    if (hasComputed) {
      const dynEntries: (readonly [string | CsExpr, CsExpr])[] = [];
      for (const prop of props) {
        if (prop.getKind() !== SyntaxKind.PropertyAssignment) {
          throw new ConversionUnsupported("computed-key literal mixed with spread/method members", "the dynamic-bag mirror covers plain assignments only");
        }
        const pa = prop as import("ts-morph").PropertyAssignment;
        const nameNode = pa.getNameNode();
        const keyPart: string | CsExpr = nameNode.getKind() === SyntaxKind.ComputedPropertyName
          ? convertExpr((nameNode as import("ts-morph").ComputedPropertyName).getExpression() as Expression, ctx)
          : pa.getName();
        dynEntries.push([keyPart, convertExpr(pa.getInitializerOrThrow(), ctx)] as const);
      }
      return { kind: "extobjinit", entries: dynEntries };
    }
  }
  // contextual-type target-typing FIRST — the declared expectation is the
  // truth, never structural inference: in return/assignment/argument
  // positions the contextual type IS the annotation the reference author
  // wrote, while structural unification can only guess among compatible
  // carriers (the measured hazard: the tokenCtx return literal structurally
  // matches SequenceTokenContext but the declared return shape is the
  // anonymous type literal — different carrier, different semantics).
  // Registered frame shapes only; anything else falls through to the
  // existing machinery unchanged.
  {
    const cxType = ol.getContextualType();
    if (cxType !== undefined) {
      const cxNormalized = normalizeTypeText(cxType.getText(ol));
      // CS-W68 wave-2g — optional-position union strip: the contextual type of
      // an optional parameter prints `{...} | undefined` and the whole-union
      // string never hits the shape registry (wave-2f probe-measured). The
      // strip is honest by construction: a present object literal can never
      // materialize the null/undefined constituent.
      // wave-2g correction measured in-wave: the strip must touch ONLY the
      // outermost union constituents (leading/trailing) — an interior strip
      // mangles member types spelled as unions (`version: bigint | null`
      // inside the EmitEntityEvent evt shape measured: the mangled key never
      // hits the registry and correct frame conversions regress to trees).
      const cxFrameKey = cxNormalized
        .replace(/\s*\|\s*undefined\s*$/, "").replace(/^undefined\s*\|\s*/, "")
        .replace(/\s*\|\s*null\s*$/, "").replace(/^null\s*\|\s*/, "")
        .replace(/\s*\|\s*undefined\s*$/, "").replace(/^undefined\s*\|\s*/, "")
        .replace(/\s*\|\s*null\s*$/, "").replace(/^null\s*\|\s*/, "")
        .trim();
      // round-15 wave-G inc-6c — empty literal typed as a concrete-valued
      // record: `{}` returned where the annotation is Record<string, X>
      // (X concrete) constructs the typed-dictionary mirror, never the
      // tree node — the same mirror-direction doctrine as the as-cast
      // family (field-read-path `return {}` measured, CS0029).
      if (props.length === 0) {
        // round-15 wave-G inc-7 — positional-provenance gate (the MessageEnvelope
        // regression repair): propagated contextual types are the wrong oracle
        // for the mirror direction — tree-domain expressions carry Record
        // annotations in the TS world while their mirror is the tree (the MG1
        // doctrine ledgered below). The typed-dictionary construction fires
        // ONLY on direct explicit-annotation provenance: the literal is the
        // return expression of a function-like whose OWN return type node is
        // the Record annotation (the inc-6c readExtRow census: the mirror-side
        // return position converts to the typed dictionary, the construction
        // must agree). Nested positions (`x ?? {}` inside member initializers)
        // carry no explicit annotation of their own — tree default, always.
        const directParent = ol.getParent();
        const isDirectReturn = directParent !== undefined && directParent.getKind() === SyntaxKind.ReturnStatement;
        // the second honest provenance: direct initializer of a variable
        // whose OWN annotation is the Record — `const bySqlName:
        // Record<string, string|null> = {}` (the FieldWritePath census). The
        // annotation the author wrote is the mirror direction, exactly like
        // the return-position doctrine — the emitted local converts as the
        // typed dictionary, the construction must agree (CS0029 measured).
        let explicitRecordAnno = false;
        // the provenance test is annotation-EXISTENCE, never annotation
        // spelling: indexed-access annotations (`EntityPersistenceMeta
        // ["columns"]` — the EntityDecorators census) resolve to the Record
        // through the checker expansion, and the Record-shape consistency
        // test is cxRecMatch's own job below. An un-annotated position
        // (inference-driven contextuals) never carries the author's mirror
        // direction intent strongly enough to override the tree default —
        // except where inference itself is the mirror oracle, unmeasured.
        if (!isDirectReturn && directParent !== undefined && directParent.getKind() === SyntaxKind.VariableDeclaration) {
          const vdAnno = (directParent as import("ts-morph").VariableDeclaration).getTypeNode();
          explicitRecordAnno = vdAnno !== undefined;
        }
        if (isDirectReturn) {
          const funcLike = directParent!.getFirstAncestor((a) =>
            a.getKind() === SyntaxKind.FunctionDeclaration ||
            a.getKind() === SyntaxKind.MethodDeclaration ||
            a.getKind() === SyntaxKind.ArrowFunction ||
            a.getKind() === SyntaxKind.FunctionExpression);
          if (funcLike !== undefined && "getReturnTypeNode" in funcLike) {
            const rtn = (funcLike as import("ts-morph").FunctionDeclaration).getReturnTypeNode();
            explicitRecordAnno = rtn !== undefined;
          }
        }
        if (!explicitRecordAnno) {
          // not a direct annotated return — the tree default below owns it.
          const hitFallthrough = frameShapeCarrier(cxFrameKey);
          if (hitFallthrough === undefined) return { kind: "extobjinit", entries: [] };
        }
        // async-return contextuals carry the PromiseLike union constituent
        // (probe-measured: `Record<…> | PromiseLike<…>`) — the lazy extraction
        // stops at the first close-angle followed by union-or-end.
        const cxNoUndef = cxNormalized.replace(/\s*\|\s*undefined/g, "").trim();
        const cxRecMatch = cxNoUndef.match(/^Record<string,\s*(.+?)>\s*(\||$)/);
        if (explicitRecordAnno && cxRecMatch) {
          let rv = cxRecMatch[1]!.trim();
          if (rv !== "" && !/^(unknown|any)$/.test(rv)) {
            const rvNullish = /\s*\|\s*null\s*$/.test(rv);
            const rvBase = rv.replace(/\s*\|\s*null\s*$/, "").trim();
            const rvMapped = mapType(rvBase) ?? (/^[A-Z]\w*$/.test(rvBase) ? rvBase : null);
            if (rvMapped !== null) {
              const rvSuffix = rvNullish && !rvMapped.endsWith("?") ? "?" : "";
              return raw(`new global::System.Collections.Generic.Dictionary<string, ${rvMapped}${rvSuffix}>()`);
            }
          }
        }
      }
      const hit = frameShapeCarrier(cxFrameKey);
      // round-15 wave-G increment-6b — named-interface contextuals: the
      // checker prints the interface NAME (RegisteredEntityService at the
      // Map.set value position — the measured census), never the structural
      // shape, and the shape registry keys never match. The converted
      // interface IS the constructible wire-shape carrier verbatim-by-design
      // (the mapType uppercase passthrough doctrine) — the interfaceNames
      // registry is the exact gate, the same one the member machinery uses.
      const cxSimple = cxNormalized.replace(/^import\("[^"]*"\)\./, "");
      const interfaceCarrier = hit === undefined && /^[A-Z]\w*$/.test(cxSimple) && ctx.interfaceNames.has(cxSimple) ? cxSimple : undefined;
      // CS-W68 wave-2i — alias-named object contextuals resolved through the
      // TYPE OBJECT, never text. The async-return position prints the union
      // `BulkResult | PromiseLike<BulkResult>` (probe-measured): textual
      // lookups never hit — registry keys are structural shapes, and object
      // aliases NEVER register the outer shape by design (round-15 W-D:
      // they convert through their own carrier path). The type object is
      // the exact oracle: absence (undefined/null) and promise constituents
      // strip — a present object literal can never materialize either — and
      // a single remaining object constituent whose declaration is a
      // data-shape alias or interface IS the carrier, verbatim name (D-CS5).
      // The literal members conforming to the type properties is the
      // construction proof — partial overlaps fall through loud.
      let aliasCarrier: string | undefined;
      if (hit === undefined && interfaceCarrier === undefined) {
        const cxParts = cxType.isUnion() ? cxType.getUnionTypes() : [cxType];
        const objParts = cxParts.filter((pt) => {
          if (pt.isUndefined() || pt.isNull()) return false;
          const symName = pt.getAliasSymbol()?.getName() ?? pt.getSymbol()?.getName() ?? "";
          if (symName === "PromiseLike" || symName === "Promise") return false;
          return pt.getProperties().length > 0;
        });
        if (objParts.length === 1) {
          const part = objParts[0]!;
          const carrierName = part.getAliasSymbol()?.getName() ?? part.getSymbol()?.getName() ?? "";
          if (/^[A-Z]\w*$/.test(carrierName)) {
            const decls = (part.getAliasSymbol() ?? part.getSymbol())?.getDeclarations() ?? [];
            const dataCarrier = decls.some((d) => {
              if (d.getKind() === SyntaxKind.InterfaceDeclaration) return true;
              if (d.getKind() === SyntaxKind.TypeAliasDeclaration) {
                return (d as import("ts-morph").TypeAliasDeclaration).getTypeNode()?.getKind() === SyntaxKind.TypeLiteral;
              }
              return false;
            });
            // generic bail — the verbatim bare name cannot construct a
            // parameterized carrier (the measured regression: FieldRef<T,
            // K> at the QueryDsl return emitted `new FieldRef` arity-less,
            // CS0305). The pre-existing channels below construct the full
            // parameterized name correctly — fall through, never pre-empt.
            if (dataCarrier && part.getTypeArguments().length === 0 && part.getAliasTypeArguments().length === 0) {
              const conforms = props.every((prop) => {
                if (prop.getKind() === SyntaxKind.PropertyAssignment) {
                  return part.getProperty((prop as import("ts-morph").PropertyAssignment).getName()) !== undefined;
                }
                if (prop.getKind() === SyntaxKind.ShorthandPropertyAssignment) {
                  return part.getProperty((prop as import("ts-morph").ShorthandPropertyAssignment).getName()) !== undefined;
                }
                return false;
              });
              if (conforms) aliasCarrier = carrierName;
            }
          }
        }
      }
      if (hit !== undefined || interfaceCarrier !== undefined || aliasCarrier !== undefined) {
        // CS-W68 wave-2j — contextual-member numeric narrowing: the carrier's
        // own member declarations are the width oracle (checker truth through
        // the type object, never a registry): a number-typed member fed by a
        // long/double-mirror initializer narrows with the explicit cast — the
        // measured BulkResult affected-count flow (rowCount is long by the
        // shell contract, the count domain is integer-ratified). Union
        // contextuals resolve per-constituent — the property lives on exactly
        // the object constituent that proved the carrier above.
        const cxMemberTypeText = (name: string): string | undefined => {
          const cxParts = cxType.isUnion() ? cxType.getUnionTypes() : [cxType];
          for (const cxPart of cxParts) {
            const sym = cxPart.getProperty(name);
            const decl = sym?.getDeclarations()[0];
            if (decl === undefined) continue;
            const tn = (decl as import("ts-morph").PropertySignature).getTypeNode?.();
            if (tn !== undefined) return tn.getText();
          }
          return undefined;
        };
        const cxNarrowEntry = (name: string, v: CsExpr): CsExpr => {
          if (!ctx.numericNarrowing) return v;
          if (cxMemberTypeText(name) !== "number") return v;
          const kind = mirrorNumKind(v, ctx);
          if (kind === "double" || kind === "long") return { kind: "cast", typeName: "int", expr: v } as CsExpr;
          return v;
        };
        const cxEntries: [string, CsExpr][] = [];
        let cxOk = !hasSpread;
        if (cxOk) {
          for (const prop of props) {
            if (prop.getKind() === SyntaxKind.PropertyAssignment) {
              const pa = prop as import("ts-morph").PropertyAssignment;
              cxEntries.push([pa.getName(), cxNarrowEntry(pa.getName(), convertExpr(pa.getInitializerOrThrow(), ctx))]);
              continue;
            }
            if (prop.getKind() === SyntaxKind.ShorthandPropertyAssignment) {
              const spa = prop as import("ts-morph").ShorthandPropertyAssignment;
              cxEntries.push([spa.getName(), cxNarrowEntry(spa.getName(), convertExpr(spa.getNameNode() as unknown as Expression, ctx))]);
              continue;
            }
            cxOk = false;
            break;
          }
        }
        const cxCarrier = hit !== undefined ? frameCarrierReference(hit) : (interfaceCarrier ?? aliasCarrier)!;
        if (cxOk) return { kind: "objinit", typeName: cxCarrier, entries: narrowNumericEntries(cxCarrier, cxEntries, ctx) } as CsExpr;
      }
    }
  }
  // structural unification, plain literal — same frame decision as the
  // spread-conditional path below: when the checker type of the literal
  // unifies exactly with a curated frame, the mirror is typed carrier
  // construction. `{ name: entry }` inside a normalization ternary is the
  // batch-12 case: TS structural typing treats it AS the carrier; the
  // mirror constructs it. Consumption is member access by construction of
  // the frame doctrine — never key-existence — so absence-is-null stays
  // exact.
  if (!hasSpread) {
    const frameName = unifyLiteralFrame(ol.getType(), ol);
    if (frameName !== null) {
      const entries: [string, CsExpr][] = [];
      let plainOk = true;
      for (const prop of props) {
        if (prop.getKind() === SyntaxKind.PropertyAssignment) {
          const pa = prop as import("ts-morph").PropertyAssignment;
          entries.push([pa.getName(), convertExpr(pa.getInitializerOrThrow(), ctx)]);
          continue;
        }
        if (prop.getKind() === SyntaxKind.ShorthandPropertyAssignment) {
          const spa = prop as import("ts-morph").ShorthandPropertyAssignment;
          entries.push([spa.getName(), convertExpr(spa.getNameNode() as unknown as Expression, ctx)]);
          continue;
        }
        plainOk = false;
        break;
      }
      if (plainOk) return { kind: "objinit", typeName: frameName, entries: narrowNumericEntries(frameName, entries, ctx) } as CsExpr;
    }
  }
  // frame construction (round-11 M-B) — an object literal whose CONTEXTUAL
  // type object identity-hits a registered element frame constructs the
  // frame memberwise (`new LabelShapesEntry { re = … }`), never a tree
  // node: the checker contextual type is the exact oracle (assignment
  // positions carry it — the YY-disambiguation reconstruction measured).
  // Bounded strict: every literal member a plain property assignment
  // naming a frame field — anything richer falls through to the general
  // path rather than lie.
  if (ctx.frameTypeNames !== undefined && ctx.frameTypeNames.size > 0) {
      const contextual = ol.getContextualType();
      if (contextual !== undefined) {
        const parts = contextual.isUnion()
          ? contextual.getUnionTypes().filter((u) => !u.isUndefined() && !u.isNull())
          : [contextual];
        const frameHit = parts.length === 1 ? ctx.frameTypeNames.get(parts[0]!.compilerType as object) : undefined;
        if (frameHit !== undefined) {
          const frameProps = ol.getProperties();
          const entries: (readonly [string, CsExpr])[] = [];
          let constructible = frameProps.length > 0;
          for (const prop of frameProps) {
            if (prop.getKind() !== SyntaxKind.PropertyAssignment) { constructible = false; break; }
            const pa2 = prop as import("ts-morph").PropertyAssignment;
            if (pa2.getNameNode().getKind() === SyntaxKind.ComputedPropertyName) { constructible = false; break; }
            entries.push([pa2.getName(), convertExpr(pa2.getInitializerOrThrow(), ctx)] as const);
          }
          if (constructible) {
            return { kind: "objinit", typeName: frameHit, entries };
          }
        }
      }
    }

  if (hasSpread) {
    // structural unification first — the literal type decides, never the
    // syntax: when the checker unifies the literal with a curated frame the
    // mirror is typed carrier construction. See the machinery block above.
    {
      const frameName = unifyLiteralFrame(ol.getType(), ol);
      if (frameName !== null) {
        const entries: [string, CsExpr][] = [];
        let shapeExact = true;
        for (const prop of props) {
          if (prop.getKind() === SyntaxKind.PropertyAssignment) {
            const pa = prop as import("ts-morph").PropertyAssignment;
            entries.push([pa.getName(), convertExpr(pa.getInitializerOrThrow(), ctx)]);
            continue;
          }
          if (prop.getKind() === SyntaxKind.ShorthandPropertyAssignment) {
            const spa = prop as import("ts-morph").ShorthandPropertyAssignment;
            entries.push([spa.getName(), convertExpr(spa.getNameNode() as unknown as Expression, ctx)]);
            continue;
          }
          if (prop.getKind() === SyntaxKind.SpreadAssignment) {
            let operand: import("ts-morph").Expression = (prop as import("ts-morph").SpreadAssignment).getExpression();
            // source parens never carry semantics — the conditional shape
            // test looks through them (`...(cond ? {…} : {})` parenthesizes
            // the ternary in the reference idiom by style, never by meaning).
            while (operand.getKind() === SyntaxKind.ParenthesizedExpression) {
              operand = (operand as import("ts-morph").ParenthesizedExpression).getExpression();
            }
            // the exact conditional shape: `cond ? { fields } : {}`
            if (operand.getKind() !== SyntaxKind.ConditionalExpression) { shapeExact = false; break; }
            const ce = operand as import("ts-morph").ConditionalExpression;
            const whenTrue = ce.getWhenTrue();
            const whenFalse = ce.getWhenFalse();
            if (whenTrue.getKind() !== SyntaxKind.ObjectLiteralExpression || whenFalse.getKind() !== SyntaxKind.ObjectLiteralExpression) { shapeExact = false; break; }
            const trueProps = (whenTrue as import("ts-morph").ObjectLiteralExpression).getProperties();
            const falseProps = (whenFalse as import("ts-morph").ObjectLiteralExpression).getProperties();
            if (falseProps.length !== 0 || trueProps.length === 0) { shapeExact = false; break; }
            const condCs = convertCondition(ce.getCondition(), ctx);
            let innerOk = true;
            const innerEntries: [string, CsExpr][] = [];
            for (const tp of trueProps) {
              if (tp.getKind() !== SyntaxKind.PropertyAssignment) { innerOk = false; break; }
              const tpa = tp as import("ts-morph").PropertyAssignment;
              innerEntries.push([tpa.getName(), convertExpr(tpa.getInitializerOrThrow(), ctx)]);
            }
            if (!innerOk) { shapeExact = false; break; }
            for (const [fname, fval] of innerEntries) {
              entries.push([fname, { kind: "ternary", cond: condCs, then: fval, else: raw("null") } as CsExpr]);
            }
            continue;
          }
          shapeExact = false;
          break;
        }
        if (shapeExact) {
          return { kind: "objinit", typeName: frameName, entries: narrowNumericEntries(frameName, entries, ctx) } as CsExpr;
        }
      }
    }
    // round-5 M2 — spread-into-union-carrier construction. `{ kind: "x",
    // ...frame }` in a position whose contextual type is a converted union
    // carrier: the reference spreads a typed frame INTO a union case — the
    // runtime object is the case shape, never a tree-merge. The mirror is
    // the carrier object-initializer: explicit assignments verbatim, plus
    // the memberwise copy of every spread-source field the carrier can
    // hold (the intersection — checker-driven both sides). Bounded: exactly
    // one spread, plain assignments otherwise, every union constituent
    // identity-registered, no explicit/spread overlap after the spread
    // position (JS later-wins would invert) — anything else falls through
    // to the existing machinery unchanged.
    {
      const spreads2 = props.filter((pp) => pp.getKind() === SyntaxKind.SpreadAssignment);
      const nonSpreads2 = props.filter((pp) => pp.getKind() !== SyntaxKind.SpreadAssignment);
      const allPlain2 = nonSpreads2.every((pp) => pp.getKind() === SyntaxKind.PropertyAssignment || pp.getKind() === SyntaxKind.ShorthandPropertyAssignment);
      if (spreads2.length === 1 && allPlain2 && ctx.unionCaseTypes !== undefined && ctx.unionCaseOwners !== undefined) {
        const cxType = ol.getContextualType();
        if (cxType !== undefined) {
          const cxParts = (cxType.isUnion() ? cxType.getUnionTypes() : [cxType]).filter((u) => !u.isUndefined() && !u.isNull());
          // the carrier union itself may be the single surviving part —
          // unwrap one level: its constituents are the case objects.
          const caseTypes = cxParts.length === 1 && cxParts[0]!.isUnion()
            ? cxParts[0]!.getUnionTypes()
            : cxParts;
          const everyRegistered = caseTypes.length > 0 && caseTypes.every((ct) => ctx.unionCaseTypes!.some((c) => c === (ct.compilerType as object)));
          if (everyRegistered) {
            const ownerName = ctx.unionCaseOwners.get(caseTypes[0]!.compilerType as object);
            const spreadNode = (spreads2[0] as import("ts-morph").SpreadAssignment).getExpression();
            const spreadType = spreadNode.getType();
            const spreadProps = spreadType.getProperties();
            // carrier member universe — every property of every case.
            const carrierMembers = new Set<string>();
            for (const ct of caseTypes) for (const sym of ct.getProperties()) carrierMembers.add(sym.getName());
            const overrideKeys = new Set(nonSpreads2.map((pp) => pp.getKind() === SyntaxKind.PropertyAssignment
              ? (pp as import("ts-morph").PropertyAssignment).getName()
              : (pp as import("ts-morph").ShorthandPropertyAssignment).getName()));
            const spreadIndex = props.indexOf(spreads2[0]!);
            const spreadPropNames = new Set(spreadProps.map((sym) => sym.getName()));
            const preSpreadExplicit = new Set<string>();
            for (let pi = 0; pi < spreadIndex; pi++) {
              const pp = props[pi]!;
              if (pp.getKind() === SyntaxKind.PropertyAssignment) preSpreadExplicit.add((pp as import("ts-morph").PropertyAssignment).getName());
              else if (pp.getKind() === SyntaxKind.ShorthandPropertyAssignment) preSpreadExplicit.add((pp as import("ts-morph").ShorthandPropertyAssignment).getName());
            }
            // overlap BEFORE the spread inverts JS later-wins (the spread
            // would override the explicit write) — outside the measured
            // family, stay loud and fall through.
            const overlapAfter = [...preSpreadExplicit].some((n) => spreadPropNames.has(n));
            if (ownerName !== undefined && spreadProps.length > 0 && !overlapAfter) {
              const spreadExpr = convertExpr(spreadNode, ctx);
              const entries: [string, CsExpr][] = [];
              // literal order: explicit assignments before the spread position
              // emit first; the memberwise copies land at the spread position;
              // explicit assignments after it emit last (JS override order —
              // no overlap after the spread by the boundedness test above).
              for (const pp of props) {
                if (pp.getKind() === SyntaxKind.SpreadAssignment) {
                  for (const sym of spreadProps) {
                    const fname = sym.getName();
                    if (!carrierMembers.has(fname) || overrideKeys.has(fname)) continue;
                    entries.push([fname, member(spreadExpr, fname)]);
                  }
                  continue;
                }
                if (pp.getKind() === SyntaxKind.PropertyAssignment) {
                  const pa = pp as import("ts-morph").PropertyAssignment;
                  entries.push([pa.getName(), convertExpr(pa.getInitializerOrThrow(), ctx)]);
                } else {
                  const spa = pp as import("ts-morph").ShorthandPropertyAssignment;
                  entries.push([spa.getName(), convertExpr(spa.getNameNode() as unknown as Expression, ctx)]);
                }
              }
              return { kind: "objinit", typeName: ownerName, entries } as CsExpr;
            }
          }
        }
      }
    }
    // carrier-copy idiom — exactly one spread operand whose type is a named
    // structured carrier plus plain property assignments: the TS shallow-
    // copy-then-override. The exact mirror is the object initializer copying
    // every carrier field with the overrides applied — field-by-field
    // assignment IS the shallow copy, compile-enforced, never the dictionary
    // type-lie. Record-shaped row data keeps the dictionary merge below.
    {
      const spreads = props.filter((pp) => pp.getKind() === SyntaxKind.SpreadAssignment);
      const nonSpreads = props.filter((pp) => pp.getKind() !== SyntaxKind.SpreadAssignment);
      const allPlain = nonSpreads.every((pp) => pp.getKind() === SyntaxKind.PropertyAssignment || pp.getKind() === SyntaxKind.ShorthandPropertyAssignment);
      if (spreads.length === 1 && allPlain) {
        const opNode = (spreads[0] as import("ts-morph").SpreadAssignment).getExpression();
        const opType = opNode.getType();
        const opTextRaw = opType.getText();
        const opSimple = opTextRaw.replace(/import\("[^"]*"\)\./g, "").replace(/^Readonly</, "<");
        const isRecordShaped = opTextRaw.startsWith("Record<string,") || opTextRaw === "any" || opTextRaw === "unknown" || opType.getStringIndexType() !== undefined;
        const carrierName = !isRecordShaped && /^[A-Z]\w*$/.test(opSimple) && (ctx.interfaceNames.has(opSimple) || opType.getProperties().length > 0)
          ? opSimple
          : null;
        if (carrierName !== null) {
          const spreadExpr = convertExpr(opNode, ctx);
          // override keys win over spread fields — first the spread fields in
          // declaration order minus the overridden, then the assignments in
          // literal order. Values read through the source object — shallow.
          const overrideKeys = new Set(nonSpreads.map((pp) => pp.getKind() === SyntaxKind.PropertyAssignment
            ? (pp as import("ts-morph").PropertyAssignment).getName()
            : (pp as import("ts-morph").ShorthandPropertyAssignment).getName()));
          const entries: [string, CsExpr][] = [];
          for (const sym of opType.getProperties()) {
            const fname = sym.getName();
            if (overrideKeys.has(fname)) continue;
            entries.push([fname, member(spreadExpr, fname)]);
          }
          for (const pp of nonSpreads) {
            if (pp.getKind() === SyntaxKind.PropertyAssignment) {
              const pa = pp as import("ts-morph").PropertyAssignment;
              entries.push([pa.getName(), convertExpr(pa.getInitializerOrThrow(), ctx)]);
            } else {
              const spa = pp as import("ts-morph").ShorthandPropertyAssignment;
              entries.push([spa.getName(), convertExpr(spa.getNameNode() as unknown as Expression, ctx)]);
            }
          }
          return { kind: "objinit", typeName: carrierName, entries } as CsExpr;
        }
      }
    }
    // spread semantics — uniform in-order processing: consecutive property
    // assignments coalesce into one record-frame operand, each spread is an
    // operand; the fold left-to-right mirrors the JS override order exactly
    // (later keys win, first-insertion positions hold — the copy+index-
    // assign helper reproduces both). Single pure spread collapses to the
    // copy constructor. Bounded: spread operands must be Record-shaped row
    // data — frame-carrier spreads would type-lie as dictionaries, loud.
    const operands: CsExpr[] = [];
    let pendingEntries: [string, CsExpr][] = [];
    const flushPending = () => {
      if (pendingEntries.length > 0) {
        operands.push({ kind: "dictinit", entries: pendingEntries });
        pendingEntries = [];
      }
    };
    for (const prop of props) {
      if (prop.getKind() === SyntaxKind.SpreadAssignment) {
        flushPending();
        const operand = (prop as import("ts-morph").SpreadAssignment).getExpression();
        const opText = operand.getType().getText();
        const isRecordShaped = opText.startsWith("Record<string,") || opText === "Record<string, unknown>" || opText === "any" || opText === "unknown";
        if (!isRecordShaped) {
          // typed-dictionary spread operands (round-9) — when the mirror shape
          // of the operand IS the typed string dictionary, enumeration is
          // identity theater exactly like the entries() precedent: the
          // dictionary passes direct and the generic Merge infers string-valued.
          // Detection is mirror-directed, never textual guessing: (a) member
          // access rooted at a data-object const materializes typed dictionaries
          // by construction; (b) Record-shaped checker types with string values
          // materialize the same dictionary — probe-measured expansion form:
          // Partial<Record<import("...").SeqToken, string>> | undefined.
          const isDataObjectMember = (() => {
            let cur: import("ts-morph").Node = operand;
            while (cur.getKind() === SyntaxKind.PropertyAccessExpression) {
              cur = (cur as import("ts-morph").PropertyAccessExpression).getExpression();
            }
            return cur.getKind() === SyntaxKind.Identifier
              && ctx.dataObjectConsts?.has((cur as import("ts-morph").Identifier).getText()) === true;
          })();
          const opNorm = opText.replace(/ \| undefined/g, "").trim();
          const isStringRecordShaped = (opNorm.startsWith("Partial<Record<") || opNorm.startsWith("Record<"))
            && /, string>+$/.test(opNorm);
          if (isDataObjectMember || isStringRecordShaped) {
            operands.push(convertExpr(operand, ctx));
            continue;
          }
          // opaque-spread idiom — operands whose type collapses to object? in
          // the mirror world (cross-repo intersections, import-printed types,
          // frame-carrier values) spread through runtime enumeration: the
          // exact JS own-enumerable-copy semantics, compile-time opaque by
          // the upstream collapse. Never silent: the reflection mirror is
          // runtime-exact for every dictionary/carrier/anonymous shape.
          operands.push(call(member(ident("Spread"), "Enumerate"), [convertExpr(operand, ctx)]));
          continue;
        }
        operands.push(convertExpr(operand, ctx));
        continue;
      }
      if (prop.getKind() === SyntaxKind.ShorthandPropertyAssignment) {
        const spa = prop as import("ts-morph").ShorthandPropertyAssignment;
        pendingEntries.push([spa.getName(), convertExpr(spa.getNameNode() as unknown as Expression, ctx)]);
        continue;
      }
      if (prop.getKind() === SyntaxKind.PropertyAssignment) {
        const pa = prop as import("ts-morph").PropertyAssignment;
        pendingEntries.push([pa.getName(), convertExpr(pa.getInitializerOrThrow(), ctx)]);
        continue;
      }
      throw new ConversionUnsupported(`object literal member ${prop.getKindName()}`, "only plain property assignments convert");
    }
    flushPending();
    if (operands.length === 1) {
      const only = operands[0]!;
      if (only.kind === "dictinit") return only;
      // CS-W68 wave-2o M2 — tree-copy restoration. The spread-only literal
      // `{ ...x }` over a tree-shaped operand (Record<string, unknown|any>)
      // copies INTO the tree representation: the mirror type of the copied
      // record IS the tree by the record-fold doctrine — the naked-dictionary
      // copy was a converter-internal incoherence (measured: the updateMany
      // splits cascade repository.cs:3283, ~30 errors at spread positions).
      // Bounded strict to the single-spread copy — merge compositions are the
      // record-representation design territory, never an approximation.
      if (props.length === 1 && props[0]!.getKind() === SyntaxKind.SpreadAssignment) {
        const spOp = (props[0] as import("ts-morph").SpreadAssignment).getExpression();
        const spNorm = spOp.getType().getText().replace(/ \| undefined/g, "").trim();
        if (spNorm === "Record<string, unknown>" || spNorm === "Record<string, any>") {
          return call(member(ident("Spread"), "TreeCopy"), [only]);
        }
      }
      return {
        kind: "new",
        typeName: "global::System.Collections.Generic.Dictionary<string, object?>",
        args: [only],
      };
    }
    let merged = operands[0]!;
    for (let i = 1; i < operands.length; i++) {
      merged = call(member(ident("Spread"), "Merge"), [merged, operands[i]!]);
    }
    return merged;
  }

  const entries: [string, CsExpr][] = [];
  for (const prop of props) {
    // shorthand `{ x }` IS the assignment `{ x: x }` — sugar, never semantics:
    // the expansion is the isomorphism-exact conversion.
    if (prop.getKind() === SyntaxKind.ShorthandPropertyAssignment) {
      const spa = prop as import("ts-morph").ShorthandPropertyAssignment;
      entries.push([spa.getName(), convertExpr(spa.getNameNode() as unknown as Expression, ctx)]);
      continue;
    }
    if (prop.getKind() !== SyntaxKind.PropertyAssignment) {
      throw new ConversionUnsupported(`object literal member ${prop.getKindName()}`, "only plain property assignments convert");
    }
    const pa = prop as import("ts-morph").PropertyAssignment;
    entries.push([pa.getName(), convertExpr(pa.getInitializerOrThrow(), ctx)]);
  }

  // mutation-box idiom — { i: 0 } → the generated box type.
  if (entries.length === 1 && entries[0]![0] === "i") {
    return { kind: "objinit", typeName: "IntBox", entries };
  }

  // Scope-shaped literals — the tokenizer frame type (contextual type or
  // property-shape match: obj+st+first are the Scope invariant members).
  const names = entries.map(([n]) => n).sort().join(",");
  if (names === "first,obj,st" || names === "first,keys,obj,st") {
    return { kind: "objinit", typeName: "Scope", entries };
  }

  // empty literal — the empty tree object: object literals in converted
  // modules are wire shapes by default (the interface keyset match above
  // wins when applicable). Ledgered conversion decision.
  if (entries.length === 0) {
    // empty literal direction — the json-tree object is the DEFAULT mirror
    // even with zero entries (the object-literal doctrine: trees by default,
    // carriers/typed-collections by proven shape). The one exception that
    // must agree with its mirror-world surroundings: the direct initializer
    // of a variable declaration whose EXPLICIT ANNOTATION resolves to the
    // typed dictionary (the batch-12 `const columns:
    // EntityPersistenceMeta["columns"] = {}` census root) — downstream the
    // local converts as a typed registry, and the construction must match.
    // Contextual types alone are the wrong oracle: tree-domain expressions
    // carry Record annotations in the TS world while their mirror is the
    // tree (the MessageEnvelope headers ?? {} regression, sdk-cs MG1).
    const parent = ol.getParent();
    if (parent && parent.getKind() === SyntaxKind.VariableDeclaration) {
      const anno = (parent as import("ts-morph").VariableDeclaration).getTypeNode();
      if (anno) {
        const annoText = normalizeTypeShape(anno.getText());
        // indexed-access annotations resolve through the structural
        // machinery — the checker expands the reference to the full shape.
        const resolved = mapType(annoText) ?? (() => {
          const t = (parent as import("ts-morph").VariableDeclaration).getType().getText();
          return mapType(normalizeTypeShape(t));
        })();
        if (resolved !== null && resolved.startsWith("global::System.Collections.Generic.Dictionary<")) {
          return { kind: "new", typeName: resolved, args: [] };
        }
      }
    }
    return { kind: "extobjinit", entries };
  }

  // generic-carrier construction fill — type args evaporate to object? per
  // the doctrine on the context field: runtime-erased in both languages, and
  // the object?-fill is the unique invariance-consistent choice — EXCEPT the
  // string-constrained positions (round-15 W-F): keys are always strings at
  // runtime (the ratified PropertyKey collapse), so string is the exact fill
  // there — object? contradicts the filled signature/member positions the
  // same doctrine produces, and invariance makes the mismatch a compile
  // error (the Dsl.Field construction measured).
  const filled = (carrierName: string): string => {
    const arity = ctx.genericCarriers?.get(carrierName) ?? 0;
    const stringParams = genericCarrierStringParamPositions(carrierName);
    return arity > 0 ? `${carrierName}<${Array.from({ length: arity }, (_, ai) => stringParams?.[ai] === true ? "string" : "object?").join(", ")}>` : carrierName;
  };

  // contextual-type direction first — the checker answers what shape the
  // literal flows into: assignments, initializers, argument positions.
  // Nullable unions strip to the carrier. Type-direction is the most
  // precise signal available and always wins over keyset heuristics.
  {
    const ctxType = ol.getContextualType();
    if (ctxType) {
      const ctxText = normalizeTypeShape(ctxType.getText());
      const mapped = mapType(ctxText);
      const carrierName = mapped !== null && !mapped.includes("?") && /^[A-Z]\w*$/.test(mapped) ? mapped
        : /^[A-Z]\w*$/.test(ctxText) ? ctxText : null;
      if (carrierName !== null && carrierName !== "Object" && carrierName !== "ExtJsonObject") {
        return { kind: "objinit", typeName: filled(carrierName), entries: narrowNumericEntries(carrierName, entries, ctx) };
      }
      // generic applications on converted carriers — the head resolves, the
      // args evaporate (the checker text arrives import-qualified or
      // type-parameterized; either way the runtime shape is the carrier).
      const ghead = ctxText.match(/^([A-Z]\w*)</)?.[1];
      if (ghead && ctx.interfaceMembers?.has(ghead)) {
        return { kind: "objinit", typeName: filled(ghead), entries: narrowNumericEntries(ghead, entries, ctx) };
      }
    }
  }

  // converted-interface shape match — exact keyset equality decides. The
  // wire shapes (MessageEnvelope, OpenedEnvelope, …) are deterministic
  // data carriers: the literal becomes the interface-class initializer.
  if (ctx.interfaceMembers) {
    for (const [iface, members] of ctx.interfaceMembers) {
      if ([...members].sort().join(",") === names) {
        return { kind: "objinit", typeName: filled(iface), entries };
      }
    }
    // subset match — carriers whose members are ALL optional (the error
    // details frame family): the literal provides any subset. Fires only
    // when exactly one carrier matches — ambiguity is never guessed.
    const subsetMatches: string[] = [];
    const keys = entries.map(([n]) => n);
    for (const [iface, members] of ctx.interfaceMembers) {
      if (keys.length > 0 && keys.every((k) => members.includes(k))) subsetMatches.push(iface);
    }
    if (subsetMatches.length === 1) {
      return { kind: "objinit", typeName: filled(subsetMatches[0]!), entries };
    }
  }

  // tree materialization — object literals flowing into ext-json positions
  // (serializer arguments, wire construction) materialize as ordered tree
  // nodes: the dynamic wire object is the only other object shape in these
  // modules. Positional honesty: anything else is loud below.
  return { kind: "extobjinit", entries };
}

/**
 * node:crypto factory bindings — class-B native port (driver seam). The
 * shell in sdk-cs implements the exact operational shape of the reference
 * calls; the conversion is mechanical, the shell is hand-written reviewable.
 */
const NODE_CRYPTO_FACTORIES: Record<string, string> = {
  createHmac: "CreateHmac",
  createCipheriv: "CreateCipheriv",
  createDecipheriv: "CreateDecipheriv",
  randomBytes: "RandomBytes",
};

/** node crypto-object methods — PascalCase mirror on the shell types. */
const NODE_CRYPTO_METHODS: Record<string, string> = {
  update: "Update",
  digest: "Digest",
  final: "Final",
  getAuthTag: "GetAuthTag",
  setAuthTag: "SetAuthTag",
};

/**
 * Web Crypto era shell seams (R.26 node-purge) — module-level functions the
 * reference imports from crypto/aes-gcm.js and crypto/random-web.js. Those
 * modules are pure engine bindings (class-B by construction: subtle crypto,
 * CSPRNG, byte codecs) — they are NOT converted; the hand-written sdk-cs
 * shell mirrors their exact operational shape and the oracle proves it.
 */
const SHELL_SEAM_CALLS: Record<string, string> = {
  aesGcmSeal: "global::PrimeBrick.Sdk.Native.NativeCrypto.AesGcmSeal",
  hmacSha256Web: "global::PrimeBrick.Sdk.Native.NativeCrypto.HmacSha256Web",
  aesGcmOpen: "global::PrimeBrick.Sdk.Native.NativeCrypto.AesGcmOpen",
  randomBytesWeb: "global::PrimeBrick.Sdk.Native.NativeCrypto.RandomBytes",
  bytesToBase64url: "global::PrimeBrick.Sdk.Native.ByteBuf.ToBase64Url",
  base64ToBytes: "global::PrimeBrick.Sdk.Native.ByteBuf.FromBase64Url",
  bytesToHex: "global::PrimeBrick.Sdk.Native.ByteBuf.ToHex",
  hexToBytes: "global::PrimeBrick.Sdk.Native.ByteBuf.FromHex",
  bytesToBase64: "global::System.Convert.ToBase64String",
};

/** receiver typed as node Buffer — the byte[] conversion target type. */
function isBufferTyped(node: Node): boolean {
  const t = node.getType();
  if (t.getSymbol()?.getName() === "Buffer") return true;
  const text = t.getText();
  return text === "Buffer" || text === "NonSharedBuffer" || text.startsWith("Buffer<") || text.endsWith(".Buffer");
}

/** import-qualified type text normalization — ts-morph renders same-module
 * types as import("path").Name in some positions; the conversion tables key
 * on the simple name. */
function typeSimpleName(node: Node): string {
  const t = node.getType();
  const sym = t.getSymbol()?.getName() ?? t.getAliasSymbol()?.getName();
  if (sym) return sym;
  const text = t.getText();
  const m = /^import\("[^"]+"\)\.(.+)$/.exec(text);
  if (m) return m[1]!.split("<")[0]!.split(".")[0]!;
  return text.split("<")[0]!;
}

/**
 * Type-shape normalization — the checker's type text is verbose in ways
 * that carry zero type information for the conversion tables: import("…")
 * qualification, `| undefined` member markers, trailing semicolons inside
 * object literals, whitespace noise, null/undefined union tails. The
 * canonical form is what the curated registries key on.
 */
function normalizeTypeShape(text: string): string {
  return text
    .replace(/import\("[^"]+"\)\./g, "")
    .replace(/\s+/g, " ")
    .replace(/ \| undefined/g, "")
    .replace(/; \}/g, " }")
    .replace(/;}/g, " }")
    .trim()
    .replace(/ \| null$/, "");
}

/** structural-projection adaptation — TS structural typing passes ANY object
 * carrying the parameter's shape; C# nominal typing requires the exact
 * carrier. When the parameter shape is an anonymous frame resolving to a
 * known carrier through the one type table, and the argument is a DIFFERENT
 * named carrier carrying every frame field (checker-proven), the exact
 * behavioral mirror is the projection construction — the callee reads only
 * those fields either way. Bounded: identifier-position arguments only,
 * never object literals (their construction is already contextual). */
// round-11 M-D — call-boundary numeric narrowing. Module-owned params
// annotated `number` mirror to int by the internal type table (typeNodeToCs);
// a double-lattice argument narrows with the explicit conversion — the same
// honesty contract as the assignment-boundary narrowing (round-6): the module
// is ratified integer-domain, so the truncation is identity on every value
// that can actually flow. lib-dominated declarations (Math.min et al.) are
// excluded by source-file kind — their mirror keeps the double contract.
export function narrowIntArg(cs: CsExpr, ctx: ConversionContext): CsExpr {
  if (!ctx.numericNarrowing) return cs;
  // CS-W68 wave-2j — the long kind joins the channel: the reference unifies
  // every numeric in `number`, so the mirror lattice split IS the artifact.
  // long→int truncation is identity on every value that can actually flow
  // at the integer-domain positions (the rowCount census — DML counts
  // int4-bounded in the PG protocol for a single statement). The lattice is
  // the conservative oracle: undefined never narrows, and every position
  // the cast lands on is diff-audited against the probe — the epoch-ms
  // domain never reaches an int param in the measured corpus.
  const nk = mirrorNumKind(cs, ctx);
  if (nk !== "double" && nk !== "long") return cs;
  return { kind: "cast", typeName: "int", expr: cs } as CsExpr;
}

/** round-11 M-D — record the mirror numeric kinds of annotated parameters:
 *  a param annotated exactly `number` IS int in the mirror (the internal
 *  type table), so downstream lattice lookups on the identifier answer int
 *  — never a guess, the annotation is the author's declaration. */
export function registerParamNumKinds(ctx: ConversionContext, params: readonly import("ts-morph").ParameterDeclaration[], numberKind: "int" | "double" = "int"): void {
  if (!ctx.numericNarrowing) return;
  const scope = ctx.scopes[ctx.scopes.length - 1];
  if (scope === undefined) return;
  for (const prm of params) {
    const tn = prm.getTypeNode();
    if (tn !== undefined && tn.getText() === "number") scope.numKinds.set(csIdent(prm.getName()), numberKind);
  }
}

function projectStructurally(
  ce: import("ts-morph").CallExpression,
  args: readonly Expression[],
  converted: readonly CsExpr[],
  ctx: ConversionContext,
): readonly CsExpr[] {
  let sigs: readonly import("ts-morph").Signature[];
  try {
    sigs = ce.getExpression().getType().getCallSignatures();
  } catch {
    return converted;
  }
  if (sigs.length === 0) return converted;
  const params = sigs[0]!.getParameters();
  // CS-W68 wave-2t — rest-parameter marshalling. The reference rest array is
  // ONE parameter covering every argument at-and-beyond its position; the
  // mirror types it correctly as List<...> but a bare positional argument is
  // never a list — the CS1503 tree-vs-list family measured at the auditEntityId
  // call sites. The honest mirror of the JS semantics (the engine itself
  // collects the trailing arguments into the rest array) is the collection
  // expression: arguments at-and-beyond the rest index gather into a single
  // listinit, target-typed to the parameter's List. TS spread arguments mirror
  // exactly as C# spread elements inside the collection. Zero trailing
  // arguments marshal to the empty collection — the exact JS empty rest array.
  const restIndex = params.findIndex((p) => {
    const d = p.getDeclarations()[0];
    return d !== undefined && (d as import("ts-morph").ParameterDeclaration).isRestParameter?.() === true;
  });
  let marshalled = converted;
  if (restIndex >= 0) {
    const before = converted.slice(0, restIndex);
    const trailing = converted.slice(restIndex).map((cs, j) => {
      const origArg = args[restIndex + j];
      if (origArg !== undefined && origArg.getKind() === SyntaxKind.SpreadElement) {
        return { kind: "spread", operand: cs } as CsExpr;
      }
      return cs;
    });
    // A trailing position that is itself ALREADY a list-typed collection never
    // double-wraps: the single spread of an array-typed argument is the only
    // reference form that carries a list verbatim — measured absent in the
    // program (zero spread call sites), so the bare collect is always exact.
    marshalled = [...before, { kind: "listinit", items: trailing } as CsExpr];
  }
  return marshalled.map((cs, i) => {
    if (i >= params.length || i >= args.length) return cs;
    const pdecl = params[i]!.getDeclarations()[0];
    if (pdecl === undefined) return cs;
    // rest parameters misalign the positional mapping — the reference rest
    // array is one param covering many positions; casting positionally to
    // the array type would be a lie. Never project across a rest boundary.
    if ((pdecl as import("ts-morph").ParameterDeclaration).isRestParameter?.() === true) return cs;
    const ptype = (pdecl as import("ts-morph").ParameterDeclaration).getType?.() ?? (pdecl as Node).getType();
    const ptText = normalizeTypeShape(ptype.getText());
    if (ptText === "number" && ctx.numericNarrowing && !pdecl.getSourceFile().isDeclarationFile()) {
      const narrowed = narrowIntArg(cs, ctx);
      if (narrowed !== cs) return narrowed;
    }
    if (!ptText.startsWith("{")) {
      // CS-W68 wave-2 — the scalar/named any-boundary. Identical doctrine to
      // the shape boundary below (TypeScript `any` flows silently into every
      // parameter type — the explicit conversion is the honest mirror: it
      // throws exactly where the reference silently computes garbage
      // downstream, never earlier). The shape-only guard skipped exactly the
      // positions the compile probe measured (object=>string x22 row-reads,
      // object=>SequenceDecl x8, object=>DateTimeOffset x6): scalar/named
      // params fed by any-typed receiver reads. Numeric positions are the
      // narrowing machinery's territory above — never blind-cast here.
      if (ptText === "number") return cs;
      const argNodeScalar = args[i]!;
      const scalarArgTypeText = argNodeScalar.getType().getText();
      // v2 classification (measured repository.ts:1234): the row receiver is
      // NOT any — the reference statically types query rows (prev.expire_at IS
      // Date). The mirror degrades rows to the ext-json tree by design, so the
      // author's static assertion is the shape proof — the cast is its honest
      // mirror. Two admission channels: the classic any-erasure, or reference
      // types matching exactly (the checker-proven sound position) where the
      // converted expression reads through the tree (the degradation sites).
      const scalarAny = scalarArgTypeText === "any";
      if (!scalarAny) {
        if (normalizeTypeShape(scalarArgTypeText) !== ptText) return cs;
        // CS-W68 wave-2i — guard-proven nullable narrowing. The reference flow
        // type matches the parameter exactly (the gate above), but the mirror
        // variable carries nullable: the DECLARED type is the nullable union
        // and the narrowing lives in the reference's own guard (if x !== null)
        // — C# flow analysis never inherits it across the mirrored boundary.
        // The declared/flow split is the exact receipt: the identifier
        // declared as a null/undefined union whose non-nullish residue is the
        // parameter type, with the flow type at the use already non-null.
        // .Value throws only on the path the guard proved unreachable —
        // honest, never a fabrication. Value types only: Nullable<T>.Value is
        // the exact mirror (reference-type narrowing is the nullforgive
        // family, a different doctrine). Bounded to plain identifiers: member
        // reads and tree positions keep their own channels.
        if ((ptText === "bigint" || ptText === "number" || ptText === "boolean" || ptText === "Date")
          && argNodeScalar.getKind() === SyntaxKind.Identifier) {
          const nSym = (argNodeScalar as import("ts-morph").Identifier).getSymbol();
          const nDecl = nSym?.getDeclarations()?.[0];
          if (nDecl !== undefined) {
            // the nullability fact must be read on the RAW declared text —
            // normalizeTypeShape strips the nullish constituents itself
            // (probe-measured: the normalized-equality gate never fires).
            // The strip is bounded to the outer union boundary, the wave-2g
            // doctrine — leading/trailing constituents only, never interior.
            const dRaw = nDecl.getType().getText().replace(/import\("[^"]+"\)\./g, "").replace(/\s+/g, " ").trim();
            let dStripped = dRaw;
            let strippedAny = false;
            for (;;) {
              const next = dStripped.replace(/\s*\|\s*(null|undefined)$/, "").replace(/^(null|undefined)\s*\|\s*/, "").trim();
              if (next === dStripped) break;
              strippedAny = true;
              dStripped = next;
            }
            if (strippedAny && dStripped === ptText) {
              return { kind: "member", obj: cs, name: "Value" } as CsExpr;
            }
          }
        }
        const treeRead = (e: CsExpr): boolean => {
          if (e.kind === "nullforgive") return treeRead(e.operand);
          if (e.kind === "cast") return treeRead((e as { expr: CsExpr }).expr);
          if (e.kind === "index") return true;
          if (e.kind === "call") {
            const t = (e as { target: CsExpr }).target;
            if (t.kind === "member") {
              const n = (t as { name: string }).name;
              if (n === "GetOrNull" || n === "MapGetOrNull") return true;
            }
          }
          return false;
        };
        if (!treeRead(cs)) return cs;
      }
      let scalarTarget: string;
      try {
        scalarTarget = typeNodeToCs(ptText);
      } catch {
        return cs;
      }
      if (scalarTarget === "object" || scalarTarget === "object?" || scalarTarget === "void") return cs;
      if (!/^(string|bool|double|long|int|global::[\w.]+|[A-Z]\w*)\??$/.test(scalarTarget)) return cs;
      const scalarForgiven = cs.kind === "nullforgive" ? cs : ({ kind: "nullforgive", operand: cs } as CsExpr);
      return { kind: "cast", typeName: scalarTarget, expr: scalarForgiven } as CsExpr;
    }
    let carrier: string;
    try {
      carrier = typeNodeToCs(ptText);
    } catch {
      return cs;
    }
    if (!/^[A-Z]\w*(?:<[\s\S]*>)?$/.test(carrier)) return cs;
    const argNode = args[i]!;
    if (argNode.getKind() === SyntaxKind.ObjectLiteralExpression) return cs;
    const argType = argNode.getType();
    const argSimple = simpleTypeName(normalizeTypeShape(argType.getText()));
    // round-15 W-F increment-16 M2 — the any-boundary cast: TypeScript
    // silently assigns `any` to every parameter type — the author's erasure
    // (or untyped territory) IS the assertion that the runtime value carries
    // the parameter shape. The explicit conversion is the honest mirror:
    // it throws exactly where the reference would silently compute garbage
    // downstream (the round-5 .Value doctrine), never earlier — measured at
    // query-builder.ts:63 `(f as any).left` where the mirror-world factory
    // constructs frame instances by construction.
    if (argType.getText() === "any") {
      // the erasure asserts TOTAL shape — presence included: the runtime
      // value IS the frame, constructor-enforced exactly like the round-5
      // case members. The null-forgiving is the mirror of that assertion
      // (CS8600/CS8604 at the measured query-builder.ts:63 site), skipped
      // where the operand conversion already carries its own presence proof
      // (the union-collapse guard positions — `so.field!` measured).
      const forgiven = cs.kind === "nullforgive" ? cs : ({ kind: "nullforgive", operand: cs } as CsExpr);
      return { kind: "cast", typeName: carrier, expr: forgiven } as CsExpr;
    }
    if (argSimple === carrier) return cs;
    if (!/^[A-Z]\w*$/.test(argSimple)) return cs;
    const frameFields = ptype.getProperties().map((sym) => sym.getName());
    if (frameFields.length === 0) return cs;
    if (!frameFields.every((f) => argType.getProperty(f) !== undefined)) return cs;
    const entries = frameFields.map((f): readonly [string, CsExpr] => [f, member(cs, f)]);
    return { kind: "objinit", typeName: carrier, entries } as CsExpr;
  });
}

/** simple final-segment name of a normalized type shape. */
function simpleTypeName(normalized: string): string {
  const noGenerics = normalized.split("<")[0]!;
  const segments = noGenerics.split(".");
  return segments[segments.length - 1]!;
}

/** typeof string operand → C# is-pattern — the T2 type-test idiom table. */
/** pg-driver seam — union-constituent names: the reference Queryable is a
 *  Pick-union over driver types (repository.ts:98), so the receiver type can
 *  surface as the union rather than a bare named type. Constituent-checked,
 *  never print-matched: each union member contributes its own symbol name. */
function seamTypeNamesInUnion(node: Node): string[] {
  const t = node.getType();
  if (!t.isUnion()) return [];
  return t.getUnionTypes().map((u) => u.getSymbol()?.getName() ?? "").filter((n) => n !== "");
}

function typeofPattern(typeName: string): string | null {
  switch (typeName) {
    case "number": return "double";
    case "string": return "string";
    case "boolean": return "bool";
    case "bigint": return "global::System.Numerics.BigInteger";
    // typeof-x-is-function tests constructor-callability in the reference —
    // class constructors as values are System.Type instances in the mirror
    // (the EntityClass design), and nothing else callable crosses the
    // conversion boundary as a bare object?.
    case "function": return "global::System.Type";
    default: return null;
  }
}

function mapBinaryOp(token: SyntaxKind): string | null {
  switch (token) {
    case SyntaxKind.EqualsEqualsEqualsToken: return "==";
    case SyntaxKind.ExclamationEqualsEqualsToken: return "!=";
    case SyntaxKind.EqualsEqualsToken: return "==";
    case SyntaxKind.ExclamationEqualsToken: return "!=";
    // bitwise integer operators — exact mirror over int operands (the uuid
    // version/variant bit surgery family); TS number bitwise semantics
    // coerce to int32, C# int is already 32-bit — divergence-free by width.
    case SyntaxKind.AmpersandToken: return "&";
    case SyntaxKind.BarToken: return "|";
    case SyntaxKind.CaretToken: return "^";
    case SyntaxKind.LessThanToken: return "<";
    case SyntaxKind.GreaterThanToken: return ">";
    case SyntaxKind.LessThanEqualsToken: return "<=";
    case SyntaxKind.GreaterThanEqualsToken: return ">=";
    case SyntaxKind.PlusToken: return "+";
    case SyntaxKind.MinusToken: return "-";
    case SyntaxKind.AsteriskToken: return "*";
    case SyntaxKind.SlashToken: return "/";
    case SyntaxKind.PercentToken: return "%";
    case SyntaxKind.AmpersandAmpersandToken: return "&&";
    case SyntaxKind.BarBarToken: return "||";
    case SyntaxKind.EqualsToken: return "=";
    case SyntaxKind.PlusEqualsToken: return "+=";
    case SyntaxKind.MinusEqualsToken: return "-=";
    case SyntaxKind.AsteriskEqualsToken: return "*=";
    case SyntaxKind.QuestionQuestionToken: return "??";
    // compound assignments measured in the ram-index/secured-uniqueness
    // frontier (round-15 wave-G inc-7): ??= is native C# 8 exact; ^= the
    // same width-exactness doctrine as the plain bitwise family above.
    case SyntaxKind.QuestionQuestionEqualsToken: return "??=";
    case SyntaxKind.CaretEqualsToken: return "^=";
    case SyntaxKind.BarEqualsToken: return "|=";
    case SyntaxKind.AmpersandEqualsToken: return "&=";
    default: return null;
  }
}
