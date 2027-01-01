/**
 * support-emit — deterministic emission of the conversion support types.
 * These types are pipeline-owned artifacts of the ratified T2 idioms (the
 * value model decision, the mutation-box idiom, the engine-materialization
 * idiom): they are regenerated verbatim every time, never hand-edited —
 * a design change happens HERE in the pipeline, so drift is impossible.
 */
import type { InterfaceDeclaration } from "ts-morph";
import { SyntaxKind } from "ts-morph";
import { csIdent, mapType, isStringUnionAlias, aliasedTypeMirror, frameShapeCarrier, genericCarrierStringParamPositions } from "./transpile.js";
import { COLUMN_META_SHAPE } from "./megaframe-keys.js";

/** the ordered object node — the ratified value-model type (public API). */
export const EXT_JSON_OBJECT_TYPE = `/// <summary>
/// Ordered object node of the ext-json dynamic wire tree. Insertion order
/// is contractual (the wire order); setting an existing key updates in
/// place, a new key appends — the JavaScript object mutation semantics the
/// reference implementation mirrors. Never rely on undocumented
/// Dictionary ordering: this type carries ordering explicitly.
/// </summary>
public sealed class ExtJsonObject : global::System.Collections.Generic.IEnumerable<global::System.Collections.Generic.KeyValuePair<string, object?>>
{
    private readonly global::System.Collections.Generic.List<global::System.Collections.Generic.KeyValuePair<string, object?>> entries = new();
    private readonly global::System.Collections.Generic.Dictionary<string, int> positions = new(global::System.StringComparer.Ordinal);

    /// <summary>Number of keys in insertion order.</summary>
    public int Count => entries.Count;

    /// <summary>Insertion-ordered values — mirror of Object.values over the ordered-json object (the reference key order IS the iteration order, wire-contractual).</summary>
    public global::System.Collections.Generic.IEnumerable<object?> Values
    {
        get
        {
            foreach (var kv in entries) yield return kv.Value;
        }
    }

    /// <summary>Gets or sets a value by key — upsert semantics mirroring the reference mutation model.</summary>
    public object? this[string key]
    {
        get => entries[positions[key]].Value;
        set
        {
            if (positions.TryGetValue(key, out var pos))
            {
                entries[pos] = new global::System.Collections.Generic.KeyValuePair<string, object?>(key, value);
            }
            else
            {
                positions[key] = entries.Count;
                entries.Add(new global::System.Collections.Generic.KeyValuePair<string, object?>(key, value));
            }
        }
    }

    /// <summary>Keys in insertion order — a snapshot copy, so value mutation during enumeration is always safe.</summary>
    public global::System.Collections.Generic.IReadOnlyList<string> Keys
    {
        get
        {
            var keys = new string[entries.Count];
            for (var i = 0; i < entries.Count; i++) keys[i] = entries[i].Key;
            return keys;
        }
    }

    /// <summary>
    /// Missing-key-tolerant read — the conversion of TS dynamic-property
    /// reads (rec.type yields undefined when absent, never throws). The
    /// undefined/null distinction collapses here: the reference only ever
    /// type-tests those reads, and both fail every type test identically.
    /// </summary>
    public object? GetOrNull(string key) => positions.TryGetValue(key, out var pos) ? entries[pos].Value : null;

    /// <summary>Adds or updates a key — the reference upsert semantics.</summary>
    public void Add(string key, object? value) => this[key] = value;

    /// <summary>Key membership test.</summary>
    public bool ContainsKey(string key) => positions.ContainsKey(key);

    /// <summary>Removes a key — the exact JS delete-operator mirror: mutates in place, returns whether the key was present. Remaining keys keep their relative insertion order exactly (the positions map re-indexes the tail — wire order is contractual, never approximate).</summary>
    public bool Remove(string key)
    {
        if (!positions.TryGetValue(key, out var pos)) return false;
        entries.RemoveAt(pos);
        positions.Remove(key);
        for (var i = pos; i < entries.Count; i++) positions[entries[i].Key] = i;
        return true;
    }

    /// <summary>Enumerates key-value pairs in insertion order.</summary>
    public global::System.Collections.Generic.IEnumerator<global::System.Collections.Generic.KeyValuePair<string, object?>> GetEnumerator() => entries.GetEnumerator();

    global::System.Collections.IEnumerator global::System.Collections.IEnumerable.GetEnumerator() => entries.GetEnumerator();
}
`;

/** the contract exception — public, idiomatic, byte-exact marker messages. */
export const EXT_JSON_EXCEPTION_TYPE = `/// <summary>
/// The ext-json contract violation exception. Messages carry the
/// byte-exact contractual marker text (ext-json: … @position) produced by
/// the converted validator — the wire contract compares from that marker.
/// </summary>
public class ExtJsonException : global::System.FormatException
{
    /// <summary>Creates the exception with its contractual message.</summary>
    public ExtJsonException(string message) : base(message) { }
}
`;

/** engine helpers — the native materialization idiom support (private). */
export const ENGINE_HELPERS = `    private static object? __MaterializeNative(string text)
    {
        return __Project(global::System.Text.Json.Nodes.JsonNode.Parse(text));
    }

    private static object? __Project(global::System.Text.Json.Nodes.JsonNode? node)
    {
        if (node is null) return null;
        if (node is global::System.Text.Json.Nodes.JsonObject obj)
        {
            var result = new ExtJsonObject();
            foreach (var kv in obj) result.Add(kv.Key, __Project(kv.Value));
            return result;
        }
        if (node is global::System.Text.Json.Nodes.JsonArray arr)
        {
            var list = new global::System.Collections.Generic.List<object?>(arr.Count);
            foreach (var item in arr) list.Add(__Project(item));
            return list;
        }
        if (node is global::System.Text.Json.Nodes.JsonValue val)
        {
            if (val.TryGetValue<string>(out var s)) return s;
            if (val.TryGetValue<bool>(out var b)) return b;
            if (val.TryGetValue<double>(out var d)) return d;
        }
        return null;
    }

    private static bool __IsSafeInteger(object? v)
    {
        return v is double d && double.IsInteger(d) && global::System.Math.Abs(d) <= 9007199254740991d;
    }
`;

/** the mutation-box idiom support — { i: number } counters (private). */
export const INT_BOX_TYPE = `    internal sealed class IntBox
    {
        public int i; // verbatim member — the mutation box mirrors a TS { i } frame, never renames
    }
`;

/**
 * module-internal interface → mutable state class conversion. Declared
 * idiom: interfaces whose instances are MUTATED in the reference convert to
 * private sealed classes with public fields; string-literal unions convert
 * to string (the state values never cross the API boundary — isomorphism
 * over an enum translation layer, ledgered decision). Optional members are
 * nullable.
 */
export function convertInterfaceToClass(iface: InterfaceDeclaration): string {
  const lines: string[] = [];
  lines.push(`    internal sealed class ${iface.getName()}\n    {\n`);
  for (const prop of iface.getProperties()) {
    const name = prop.getName();
    const fieldName = name; // verbatim — D-CS5 niente rename: carrier data members never rename
    const typeText = prop.getTypeNode()?.getText() ?? "unknown";
    const optional = prop.hasQuestionToken();
    lines.push(`        public ${mapInterfaceMemberType(typeText, optional)} ${fieldName}${fieldName === "st" || typeText.includes("|") ? " = \"\";" : ";"}\n`);
  }
  lines.push(`    }\n`);
  return lines.join("");
}


/**
 * INTERNAL interface carrier conversion — non-exported object-shaped
 * interfaces (MatchCondition/SequenceRowSpec in repository): zero exported
 * presence, yet the converted machinery types its rows through them. Same
 * carrier idiom as the internal type aliases — flat mutable-field class,
 * verbatim member names (D-CS5), member types through the module mapper.
 * Demand-driven: conversion happens only for names the emission scan
 * already references — dead carriers impossible by construction.
 */
/** round-15 wave-G inc-7 — the phase-flattened resolution-time member table,
 *  SHARED between the carrier enrichment (convertInternalInterfaceCarrier)
 *  and the annotation-side erasure (convert-class.ts intersection branch):
 *  the two sides couple on these exact keys — erasure without the physical
 *  enrichment would be silent semantic loss, enrichment without the erasure
 *  would be dead weight. Bounded by measurement: a shape enters the table
 *  only after the reference construction AND consumption census proves
 *  absent-in-phase is the runtime truth (the SequenceDecl/uuid-name doctrine
 *  precedent — the ratified template text in this file). */
export const PHASE_FLATTENED_MEMBERS: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  SequenceRowSpec: [["partitions", "SequencePartitions"], ["at", "Date"]],
};

export function convertInternalInterfaceCarrier(
  iface: import("ts-morph").InterfaceDeclaration,
  memberMapper: (typeText: string, optional: boolean) => string = mapPublicMemberType,
): string {
  const name = iface.getName();
  const lines: string[] = [];
  const jsdoc = iface.getJsDocs()[0]?.getDescription().trim();
  if (jsdoc) {
    lines.push("/// <summary>");
    for (const l of jsdoc.split("\n")) {
      const clean = l.trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      if (clean) lines.push(`/// ${clean}`);
    }
    lines.push("/// </summary>");
  } else {
    lines.push(`/// <summary>Carrier converted from the reference internal interface ${name}.</summary>`);
  }
  lines.push(`public sealed class ${name}\n{\n`);
  for (const prop of iface.getProperties()) {
    const propName = prop.getName();
    const typeText = prop.getTypeNode()?.getText() ?? "unknown";
    const optional = prop.hasQuestionToken();
    const mapped = memberMapper(typeText, optional);
    const needsNullForgiving = !optional && isReferenceMapped(mapped) && !mapped.endsWith("?");
    const zeroInit = needsNullForgiving ? " = null!;" : ";";
    lines.push(`    /// <summary>Wire field ${propName}.</summary>\n`);
    lines.push(`    public ${mapped} ${propName}${zeroInit}\n`);
  }
  // round-15 wave-G inc-7 — phase-flattened resolution-time members, the
  // ratified SequenceDecl/uuid-name doctrine applied to the internal-interface
  // channel (the precedent template text lives in this same file). The
  // reference return type `SequenceRowSpec & { partitions: SequencePartitions;
  // at?: Date }` (repository.ts:1907) intersects the row shape with the
  // resolution-phase additions: the construction ALWAYS writes partitions
  // (merged, possibly empty) and writes `at` only when present (probe
  // repository.ts:1912); every consumer reads `spec.at ?? new Date()` —
  // absent-in-phase IS the runtime truth. The members map through the SAME
  // memberMapper as the declared properties — never hand-written types —
  // and the annotation-side erasure (convert-class.ts intersection branch)
  // is keyed on this exact shape: the two sides couple here, erasure without
  // the physical enrichment would be silent semantic loss.
  for (const [flatName, flatTypeText] of PHASE_FLATTENED_MEMBERS[name] ?? []) {
    const mapped = memberMapper(flatTypeText, true);
    const nullable = mapped.endsWith("?") || mapped === "object?" ? mapped : `${mapped}?`;
    lines.push(`    /// <summary>Resolution-time field ${flatName} — phase-flattened from the reference intersection: the row shape never carries it, the resolution copy fills it. Absent-in-phase IS the runtime truth — the ratified union-flattened carrier doctrine applied across the phase boundary.</summary>\n`);
    lines.push(`    public ${nullable} ${flatName};\n`);
  }
  lines.push("}\n");
  return lines.join("\n");
}

/** reference-type test on a mapped C# type — drives the = null! carrier idiom. */
export function isReferenceMapped(mapped: string): boolean {
  const base = mapped.replace(/\?$/, "");
  return !["bool", "int", "double", "long", "global::System.Numerics.BigInteger", "global::System.Numerics.BigInteger?", "global::System.DateTimeOffset", "global::System.DateTimeOffset?", "global::System.DateTime"].includes(base);
}

function mapInterfaceMemberType(typeText: string, optional: boolean): string {
  const t = typeText.trim();
  // string-literal unions → string (declared idiom — see module doc).
  if (/^"[^"]*"(\s*\|\s*"[^"]*")+$/.test(t)) return "string";
  switch (t) {
    case "boolean": return "bool";
    case "string": return optional ? "string?" : "string";
    case "number": return "int"; // T2-numeric-narrowing — internal machinery
    case "Set<string>": return "OrderedSet<string>" + (optional ? "?" : ""); // JS Set iteration order is contractual — OrderedSet everywhere
    default: return "object?" ;
  }
}

/**
 * PUBLIC wire-shape interface conversion — exported interfaces are the
 * module's public data carriers (MessageEnvelope, OpenedEnvelope…). They
 * convert to public sealed classes with public mutable fields, emitted at
 * namespace level. Member types follow the PUBLIC §6.4 table (number →
 * double): these are API shapes, never internal machinery.
 */
export function convertPublicInterface(
  iface: InterfaceDeclaration,
  memberMapper: (typeText: string, optional: boolean) => string = mapPublicMemberType,
): string {
  const lines: string[] = [];
  const jsdoc = iface.getJsDocs()[0]?.getDescription().trim();
  if (jsdoc) {
    lines.push("/// <summary>");
    for (const l of jsdoc.split("\n")) {
      const clean = l.trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      if (clean) lines.push(`/// ${clean}`);
    }
    lines.push("/// </summary>");
  } else {
    lines.push(`/// <summary>Public wire-shape carrier converted from the reference interface ${iface.getName()}.</summary>`);
  }
  lines.push(`public sealed class ${iface.getName()}\n{\n`);
  for (const prop of iface.getProperties()) {
    const name = prop.getName();
    const fieldName = name; // verbatim — D-CS5 niente rename: carrier data members never rename
    const typeText = prop.getTypeNode()?.getText() ?? "unknown";
    const optional = prop.hasQuestionToken();
    const mapped = memberMapper(typeText, optional);
    // wire-carrier honesty: non-nullable reference fields get = null! — the
    // reference TS interface never enforces population either (the
    // trust-the-cast idiom); object-literal construction populates always.
    const needsNullForgiving = !optional && isReferenceMapped(mapped) && !mapped.endsWith("?");
    lines.push(`    /// <summary>Wire field ${name}.</summary>\n`);
    lines.push(`    public ${mapped} ${csIdent(fieldName)}${needsNullForgiving ? " = null!;" : ";"}\n`);
  }
  // mixed-carrier members — method signatures on a data shape. In the
  // reference these are function-valued slots in practice: object literals
  // assign closures, consumers invoke them as values (the SequenceTokenSpec
  // catalog family — measured usage). The honest mirror is a delegate-typed
  // field, never an interface method: the carrier stays a data shape and
  // construction sites assign lambdas exactly like the reference object
  // literals do. void-returning members mirror System.Action, value-returning
  // System.Func — the C# delegate taxonomy is the exact mirror of the JS
  // function-value taxonomy.
  for (const memberItem of iface.getMembers()) {
    if (memberItem.getKind() !== SyntaxKind.MethodSignature) continue;
    const method = memberItem as import("ts-morph").MethodSignature;
    const mname = method.getName();
    const returnText = method.getReturnTypeNode()?.getText() ?? "void";
    const paramTypes: string[] = [];
    for (const param of method.getParameters()) {
      paramTypes.push(memberMapper(param.getTypeNode()?.getText() ?? "unknown", param.hasQuestionToken()));
    }
    let delegateType: string;
    if (returnText === "void") {
      delegateType = paramTypes.length === 0 ? "global::System.Action" : `global::System.Action<${paramTypes.join(", ")}>`;
    } else {
      const csReturn = memberMapper(returnText, false).replace(/\?$/, "");
      const allArgs = [...paramTypes, csReturn];
      delegateType = `global::System.Func<${allArgs.join(", ")}>`;
    }
    const mJsdoc = method.getJsDocs()[0]?.getDescription().trim();
    if (mJsdoc) {
      lines.push(`    /// <summary>`);
      for (const jl of mJsdoc.split("\n")) {
        const clean = jl.trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        if (clean) lines.push(`    /// ${clean}`);
      }
      lines.push(`    /// </summary>`);
    } else {
      lines.push(`    /// <summary>Function-valued field ${mname} — the reference method signature is a function-value slot in practice; the delegate field is the exact mirror.</summary>`);
    }
    lines.push(`    public ${delegateType} ${csIdent(mname)} = null!;\n`);
  }
  lines.push("}\n");
  return lines.join("\n");
}

export function mapPublicMemberType(typeText: string, optional: boolean): string {
  const t = typeText.replace(/\/\*\*[^]*?\*\//g, " ").replace(/\s+/g, " ").replace(/;\s*\}/g, " }").trim();
  // transparent-alias mirrors — same doctrine as the dal-side mapper (never
  // a parallel table): compile-time-only aliases erase in member positions
  // exactly like in standalone type positions.
  const pm = aliasedTypeMirror(t);
  if (pm !== undefined) return optional && !pm.endsWith("?") && pm !== "object?" ? pm + "?" : pm;
  // inline string-literal unions — same collapse as the dal-side rule and the
  // registered-alias family: the member position carries string exactly (the
  // ext-json Scope discriminator, round-15 W-A consolidation).
  if (/^"[^"]*"(\s*\|\s*"[^"]*")+$/.test(t)) return optional ? "string?" : "string";
  switch (t) {
    case "string": return optional ? "string?" : "string";
    case "number": return optional ? "double?" : "double";
    case "boolean": return optional ? "bool?" : "bool";
    case "unknown": return "object?";
    case "any": return "object?";
    case "unknown[]": return optional ? "global::System.Collections.Generic.List<object?>?" : "global::System.Collections.Generic.List<object?>";
    case "string[]": return "global::System.Collections.Generic.List<string>";
    case "ReadonlySet<string>": case "Set<string>": return optional ? "OrderedSet<string>?" : "OrderedSet<string>";
    case "{ tableSchema?: string; tableName?: string }": return "EntitySchemaMeta";
    case "{ entity?: string; schema?: string; allowed?: string[] }": return optional ? "SchemaDomainViolationDetails?" : "SchemaDomainViolationDetails";
    case "{ as: string; sql: string }": return optional ? "AsSqlFrame?" : "AsSqlFrame";
    case "{ castRightTo?: string; castLeftTo?: string; rightExpr?: string }": return optional ? "JoinOptionsFrame?" : "JoinOptionsFrame";
    case "{ castRightTo?: string; castLeftTo?: string; rightExpr?: string; alias?: string; display?: { as: string; sql: string }; projections?: { as: string; sql: string }[] }": return optional ? "JoinOptionsInputFrame?" : "JoinOptionsInputFrame";
    case "{ as: string; sql: string }[]": return optional ? "global::System.Collections.Generic.List<AsSqlFrame>?" : "global::System.Collections.Generic.List<AsSqlFrame>";
    case "Record<string, string>": return "object?"; // wire honesty: the value IS the tree node at runtime — the reference only type-asserts it (ledgered decision)
    default:
      // typeof-queries on numeric consts (enc: typeof ENVELOPE_MARKER) — the
      // member is the numeric wire type the const carries.
      if (t.startsWith("typeof ")) return "double";
      // nullable-union — `X | null` over reference types.
      if (t.endsWith(" | null") && !t.slice(0, -7).includes(" | ")) {
        const inner = mapPublicMemberType(t.slice(0, -7).trim(), true);
        return inner.endsWith("?") ? inner : inner + "?";
      }
      // string-literal union aliases — type positions are string, literals verbatim.
      if (t === "SqlOperator" || t === "SqlSortDirection" || t === "SqlJoinType" || t === "SqlExpressionOperand" || t === "WithDeletedRecords" || t === "OnConflictMode" || t === "VectorDistanceOp" || t === "AuditAction" || t === "IndexMethod" || t === "ForeignKeyAction" || t === "ColumnDefault" || t === "PgColumnType" || t === "AuditableFieldType" || t === "DeletableFieldType" || t === "CloneFieldType" || t === "SynchronizableFieldType") return optional ? "string?" : "string";
      if (t === "JsType") return optional ? "object?" : "object";
      // PropertyKey — entity keys are SQL-named strings in practice (the
      // ratified collapse of the transpile table, coverage-noted): symbols/
      // numbers never key a wire column.
      if (t === "PropertyKey") return "string";
      // constructor token — the reified class mirror.
      if (t === "EntityClass") return "global::System.Type";
      // Set<K> member positions — insertion-ordered mirror OrderedSet<K>
      // (ratified doctrine: JS Set iteration order is contract). PropertyKey
      // collapses to string exactly like in the Map fold.
      if (t.startsWith("Set<") || t.startsWith("ReadonlySet<")) {
        const sinner = t.slice(t.indexOf("<") + 1, -1).trim();
        const sv = sinner === "PropertyKey" ? "string" : mapPublicMemberType(sinner, false).replace(/\?$/, "");
        const os = `OrderedSet<${sv}>`;
        return optional ? os + "?" : os;
      }
      // Map<K, V> member positions — recursive depth-aware fold, same mirror
      // as the expression-layer dictionary conversion. The verbatim-gapp
      // branch below deliberately excludes Map<>; without this handler the
      // member collapsed to object? (the batch-12 indexSpecs census family —
      // foreach/destructuring over the object-typed field never compiles).
      if (t.startsWith("Map<") || t.startsWith("WeakMap<") || t.startsWith("ReadonlyMap<")) {
        const innerArgs = t.slice(t.indexOf("<") + 1, -1);
        let mdepth = 0; let mcommaAt = -1;
        for (let ci = 0; ci < innerArgs.length; ci++) {
          const ch = innerArgs[ci];
          if (ch === "<") mdepth++;
          else if (ch === ">") mdepth--;
          else if (ch === "," && mdepth === 0) { mcommaAt = ci; break; }
        }
        if (mcommaAt > 0) {
          const k = mapPublicMemberType(innerArgs.slice(0, mcommaAt).trim(), false).replace(/\?$/, "");
          const v = mapPublicMemberType(innerArgs.slice(mcommaAt + 1).trim(), false).replace(/\?$/, "");
          const dict = `global::System.Collections.Generic.Dictionary<${k}, ${v}>`;
          return optional ? dict + "?" : dict;
        }
      }
      // generic applications on converted carriers — verbatim head, args recursive.
      const gapp = t.match(/^([A-Z]\w*)<(.+)>$/);
      if (gapp && !t.startsWith("Record<") && !t.startsWith("Array<") && !t.startsWith("ReadonlyArray<") && !t.startsWith("Promise<") && !t.startsWith("Map<") && !t.startsWith("Set<") && !["NonNullable", "Partial", "Required", "Pick", "Omit", "Readonly", "ReturnType"].includes(gapp[1] ?? "")) {
        // round-15 W-F — string-constraint fill: an evaporated argument in a
        // string-constrained position fills `string` exactly (keys are always
        // strings at runtime — the ratified collapse), never object? whose
        // lost string-ness cascades argument mismatches at every consumer.
        // depth-aware argument split — nested applications carry commas.
        const stringParams = genericCarrierStringParamPositions(gapp[1] ?? "");
        const rawArgs = gapp[2] ?? "";
        const argTexts: string[] = [];
        let adepth = 0; let acur = "";
        for (const ch of rawArgs) {
          if (ch === "<") adepth++;
          else if (ch === ">") adepth--;
          if (ch === "," && adepth === 0) { argTexts.push(acur); acur = ""; } else acur += ch;
        }
        argTexts.push(acur);
        const gargs = argTexts.map((a, ai) => {
          const inner = a.trim();
          if (inner === "any" || inner === "unknown") return stringParams?.[ai] === true ? "string" : "object?";
          if (/^T[A-Z]?\w*$/.test(inner)) return inner;
          return mapPublicMemberType(inner, false);
        });
        const applied = gapp[1] + "<" + gargs.join(", ") + ">";
        return optional ? applied + "?" : applied;
      }
      // generalized-table delegation BEFORE the verbatim passthrough — one
      // type system, never two tables (the ratified unification doctrine,
      // completed): uppercase-led names that carry a ratified row in the
      // generalized table (Date → DateTimeOffset, Function → System.Type,
      // registered string-literal union aliases → string) must resolve
      // there — the verbatim passthrough below is only for converted
      // carriers, which the generalized table passes through identically,
      // so no legitimate carrier resolution changes. The Sequence.cs
      // compile census spoke: Date/SequenceSezToken et al. leaked verbatim
      // through this branch exactly because the lookup stopped below it.
      {
        const generalizedEarly = mapType(t);
        if (generalizedEarly !== null && generalizedEarly !== "object?" && generalizedEarly !== t) {
          return optional && !generalizedEarly.endsWith("?") ? generalizedEarly + "?" : generalizedEarly;
        }
      }
      // converted carriers by name — interfaces/type-aliases emit same-named classes.
      if (/^[A-Z]\w*$/.test(t)) return optional ? t + "?" : t;
      // arrays of mappable element types — recursive over the element exactly
      // like the transpile collection mirror (FilterExpr[] self-reference et
      // al.). Elements that stay object? still list — the runtime value IS a
      // list, the element typing is the honesty note.
      if (t.endsWith("[]") && !t.includes(" | ")) {
        const inner = mapPublicMemberType(t.slice(0, -2).trim(), false).replace(/\?$/, "");
        const list = `global::System.Collections.Generic.List<${inner}>`;
        return optional ? list + "?" : list;
      }
      // generalized-table delegation — one type system, never two tables
      // (the ratified unification doctrine): shape-keyed frame entries live
      // in the transpile table and member positions must see them too —
      // the reasonCompanionOf/reasonVocabularyOf census family collapsed
      // to object? exactly because the lookup stopped here.
      {
        const generalized = mapType(t);
        if (generalized !== null && generalized !== "object?") {
          return optional && !generalized.endsWith("?") ? generalized + "?" : generalized;
        }
      }
      return "object?";
  }
}

/**
 * error-class conversion — `class X extends Error` with the exact reference
 * shape: constructor params, super(message) composition, `this.name` dropped
 * (the C# type name IS the name — the reference assignment is JS-engine
 * theater). Deviation from the shape is loud: never approximated.
 */
export function convertErrorClass(cls: import("ts-morph").ClassDeclaration, extendedClassNames?: ReadonlySet<string>): string {
  const name = cls.getName() ?? "<anon>";
  const ext = cls.getExtends()?.getText();
  // round-15 W-E — the hierarchy extension. The idiom historically covered
  // `extends Error` only; the dal error module is a multi-level hierarchy
  // (abstract DalError extends Error; ValidationError extends DalError;
  // PageSizeExceeded/ReasonOrphaning extend ValidationError). The family
  // naming convention IS the domain boundary — every member ends in Error —
  // so the extends clause resolves: Error maps to System.Exception, anything
  // else in the family passes verbatim (same-namespace converted classes).
  const isErrorFamily = ext !== undefined && (ext === "Error" || /^[A-Z]\w*Error$/.test(ext));
  if (!isErrorFamily) throw new Error(`class ${name} extends ${ext ?? "nothing"} — the error-class idiom covers the Error family only`);
  const csBase = ext === "Error" ? "global::System.Exception" : ext!;
  const isAbstract = cls.isAbstract();
  const ctors = cls.getConstructors();
  if (ctors.length !== 1) throw new Error(`class ${name} has ${ctors.length} constructors — the idiom covers exactly one`);
  const ctor = ctors[0]!;
  const params = ctor.getParameters().map((p) => {
    const typeText = p.getTypeNode()?.getText() ?? "unknown";
    const optional = p.hasQuestionToken();
    return {
      name: p.getName(),
      optional,
      // parameter properties (`readonly x`) materialize as get-only
      // properties assigned in the ctor body — the exact reference shape.
      isParamProperty: p.isReadonly() || p.getModifiers().length > 0,
      csType: mapPublicMemberType(typeText, optional),
    };
  });
  // readonly instance fields — three bounded shapes (round-15 W-E):
  //  1. abstract members (`abstract readonly code: string`) — the abstract
  //     base contract, emitted abstract, never initialized;
  //  2. literal/member-access initializers (`readonly code = "X"` /
  //     `= DalErrorCodes.ERR02`) — get-only initialized properties, the
  //     member-access form referencing the converted data-object const
  //     verbatim (same-namespace static class, zero indirection);
  //  3. initializer-less fields assigned in the ctor body (`readonly detail?
  //     : unknown` + `this.detail = detail`) — get-only properties with the
  //     assignment mirrored in the constructor, the exact reference shape.
  // `code` on a non-Error base is the hierarchy override — ValidationError
  // narrows it deliberately (the wire-precision doctrine documented in the
  // reference), leaves introduce their own leaf-specific fields plainly.
  const readonlyFields: { readonly name: string; readonly csType: string; readonly initText: string | null; readonly isAbstractMember: boolean; readonly isOverride: boolean }[] = [];
  for (const prop of cls.getProperties()) {
    if (!prop.isReadonly()) throw new Error(`class ${name} instance property '${prop.getName()}' is not readonly — the error-class idiom covers readonly data only`);
    const propName = prop.getName();
    const isAbstractMember = prop.hasModifier(SyntaxKind.AbstractKeyword);
    const isOverride = ext !== "Error" && propName === "code" && !isAbstractMember;
    const init = prop.getInitializer();
    if (isAbstractMember) {
      if (init) throw new Error(`class ${name} abstract property '${propName}' carries an initializer — outside the abstract-contract shape`);
      readonlyFields.push({ name: propName, csType: mapPublicMemberType(prop.getTypeNode()?.getText() ?? "string", false), initText: null, isAbstractMember: true, isOverride: false });
      continue;
    }
    if (init === undefined) {
      // initializer-less — the ctor body must assign it (validated in the
      // body-shape pass below); the type annotation carries the nullability.
      readonlyFields.push({ name: propName, csType: mapPublicMemberType(prop.getTypeNode()?.getText() ?? "unknown", prop.hasQuestionToken()), initText: null, isAbstractMember: false, isOverride });
      continue;
    }
    if (init.getKind() === SyntaxKind.StringLiteral) {
      readonlyFields.push({ name: propName, csType: "string", initText: `"${(init as import("ts-morph").StringLiteral).getLiteralValue().replace(/"/g, '\\"')}"`, isAbstractMember: false, isOverride });
      continue;
    }
    if (init.getKind() === SyntaxKind.PropertyAccessExpression) {
      // member-access initializer — the data-object const reference passes
      // verbatim: same-namespace converted static class, direct const access.
      readonlyFields.push({ name: propName, csType: "string", initText: init.getText(), isAbstractMember: false, isOverride });
      continue;
    }
    throw new Error(`class ${name} readonly property '${propName}' initializer outside the literal table`);
  }
  // the body shape contract: exactly super(...) + optional this.name = …
  // (dropped by design) + optional this.X = param field assignments (the
  // initializer-less readonly field shape — detail in the census family).
  const bodyStmts = (ctor.getBodyOrThrow() as import("ts-morph").Block).getStatements();
  let superArgText: string | null = null;
  const ctorFieldAssignments: { readonly fieldName: string; readonly paramName: string }[] = [];
  for (const st of bodyStmts) {
    const text = st.getText().replace(/\s+/g, " ").trim();
    if (text.startsWith("super(")) {
      // extract the argument verbatim — template strings included.
      const inner = st.getText().trim().slice("super(".length).replace(/\);?\s*$/, "");
      superArgText = inner;
    } else if (/^this\.name\s*=/.test(text)) {
      // dropped by design — see the module doc above.
    } else {
      const assignMatch = text.match(/^this\.(\w+)\s*=\s*(\w+);?$/);
      if (assignMatch && readonlyFields.some((f) => f.name === assignMatch[1] && f.initText === null && !f.isAbstractMember) && params.some((pp) => pp.name === assignMatch[2])) {
        ctorFieldAssignments.push({ fieldName: assignMatch[1]!, paramName: assignMatch[2]! });
      } else {
        throw new Error(`class ${name} ctor statement '${text.slice(0, 50)}' outside the error-class shape (super + this.name + field assignment only)`);
      }
    }
  }
  if (superArgText === null) throw new Error(`class ${name} ctor never calls super — outside the error-class shape`);

  // the super argument converts as a message expression: template strings
  // interpolate verbatim; string literals pass through. Bounded shapes only.
  let messageExpr: string;
  if (superArgText.startsWith("`")) {
    // template → C# interpolated string; expressions are the ctor params.
    const tpl = superArgText.slice(1, -1);
    const interpolated = tpl.replace(/\$\{(\w+)\}/g, "{$1}").replace(/"/g, '""');
    messageExpr = `$"${interpolated}"`;
  } else if (superArgText.startsWith('"') || superArgText.startsWith("'")) {
    const lit = superArgText.slice(1, -1).replace(/"/g, '""');
    messageExpr = `"${lit}"`;
  } else if (/^\w+$/.test(superArgText) && params.some((pp) => pp.name === superArgText)) {
    // verbatim passthrough of the message constructor parameter — the
    // isomorphism-exact shape (schema-domain et al.).
    messageExpr = superArgText;
  } else {
    throw new Error(`class ${name} super argument shape unsupported: ${superArgText.slice(0, 60)}`);
  }

  const paramList = params.map((p) => `${p.csType} ${p.name}${p.optional ? " = null" : ""}`).join(", ");
  const assignments = params.filter((p) => p.isParamProperty);
  // round-15 W-E — sealed only for hierarchy leaves: a class another family
  // member extends must stay open (ValidationError is the measured case);
  // the abstract base emits abstract.
  const isExtended = extendedClassNames?.has(name) === true;
  const classModifier = isAbstract ? "abstract " : isExtended ? "" : "sealed ";
  const lines: string[] = [];
  lines.push(`/// <summary>Contract error converted from the reference class ${name} — message text is byte-exact wire contract.</summary>`);
  lines.push(`public ${classModifier}class ${name} : ${csBase}`);
  lines.push("{");
  for (const f of readonlyFields) {
    const fieldName = f.name; // verbatim — contract-error fields never rename
    lines.push(fieldName === "code"
      ? `    /// <summary>The stable machine-readable failure code.</summary>`
      : `    /// <summary>Structured details carried by the violation.</summary>`);
    if (f.isAbstractMember) {
      lines.push(`    public abstract ${f.csType} ${fieldName} { get; }`);
    } else {
      const overrideKw = f.isOverride ? "override " : "";
      // the property declaration is self-terminating without an initializer —
      // the trailing semicolon belongs to the initializer form only.
      if (f.initText !== null) lines.push(`    public ${overrideKw}${f.csType} ${fieldName} { get; } = ${f.initText};`);
      else lines.push(`    public ${overrideKw}${f.csType} ${fieldName} { get; }`);
    }
  }
  for (const pp of assignments) {
    const propName = pp.name; // verbatim — contract-error details never rename
    lines.push(`    /// <summary>Structured details carried by the violation.</summary>`);
    lines.push(`    public ${pp.csType} ${propName} { get; }`);
  }
  lines.push(`    /// <summary>Creates the error with its contractual message.</summary>`);
  if (assignments.length === 0 && ctorFieldAssignments.length === 0) {
    lines.push(`    public ${name}(${paramList}) : base(${messageExpr}) { }`);
  } else {
    lines.push(`    public ${name}(${paramList}) : base(${messageExpr})`);
    lines.push("    {");
    for (const pp of assignments) {
      const propName = pp.name; // verbatim — contract-error details never rename
      lines.push(`        this.${propName} = ${pp.name};`);
    }
    for (const fa of ctorFieldAssignments) {
      lines.push(`        this.${fa.fieldName} = ${fa.paramName};`);
    }
    lines.push("    }");
  }
  lines.push("}");
  return lines.join("\n") + "\n";
}

/**
 * OrderedSet — insertion-ordered set, the fabric answer to JS Set iteration
 * semantics (`[...set]` iterates in insertion order by contract — BCL sets
 * never guarantee it). Emitted with the consuming module; membership is a
 * hashset sidecar, ordering the entry list — exact mirror of ExtJsonObject's
 * ordered-object architecture.
 */
/** Map-access extension — the missing-key-tolerant lookup mirror. JS Map.get
 *  yields undefined for absent keys where the strict C# indexer throws; the
 *  extension collapses absence to default (null for reference-typed values)
 *  exactly like the record-access GetOrNull doctrine. Scan-driven emission,
 *  dead support impossible by construction. */
export const MAP_ACCESS_TYPE = `/// <summary>Missing-key-tolerant dictionary access — the JS Map.get/undefined collapse mirror.</summary>
public static class MapAccess
{
    /// <summary>Get the value or null/default when the key is absent — the exact Map.get mirror. The receiver itself is null-tolerant: a null map mirrors the undefined receiver of the reference's ?. chains — absence propagates as absence, never a throw.</summary>
    public static V? MapGetOrNull<K, V>(this global::System.Collections.Generic.Dictionary<K, V>? map, K key) where K : notnull
        => map is not null && map.TryGetValue(key, out var v) ? v : default;
    /// <summary>Set and return the map — the exact JS Map.set chain mirror (set returns the map for chaining; the C# indexer assignment yields the value, never the receiver).</summary>
    public static global::System.Collections.Generic.Dictionary<K, V> MapSetChain<K, V>(this global::System.Collections.Generic.Dictionary<K, V> map, K key, V value) where K : notnull
    {
        map[key] = value;
        return map;
    }
}
`;

/** Shape-read reflection seam — the duck-typed member access mirror. JS reads
 *  asserted shape members off arbitrary objects presence-tolerantly (the
 *  structural-recognition idiom: `(err as { code?: string }).code` — undefined
 *  when absent); the mirror-world objects are typed exceptions/carriers, never
 *  ext-json trees — reflection on the public instance property is the exact
 *  semantic mirror: present-member value, null when absent. Scan-driven
 *  emission, dead support impossible by construction (round-15 wave-G inc-6c). */
export const SHAPE_READ_TYPE = `/// <summary>Duck-typed member read on shape-asserted objects — the JS structural-recognition mirror: present-member value, null when the member is absent, never a throw.</summary>
public static class ShapeRead
{
    /// <summary>Read the public instance property by name — null when the object is null or carries no such member, exactly like the reference undefined.</summary>
    public static object? MemberOrNull(object? obj, string name)
        => obj is null ? null : obj.GetType().GetProperty(name)?.GetValue(obj);
}
`;

export const JS_STR_TYPE = `/// <summary>JS String.prototype.slice exact mirror — clamping semantics contractual: negative indices count from the end floored at zero, positive indices capped at length, inverted ranges empty. Substring never throws because the clamped window always fits — the semantic-inversion family (throw vs clamp) closed by construction (round-15 wave-G inc-7).</summary>
public static class JsStr
{
    /// <summary>slice(start) — the one-argument form, end defaults to the string length exactly like the reference.</summary>
    public static string Slice(string s, int start) => Slice(s, start, null);

    /// <summary>slice(start, end) — the exact clamping table: from = start&lt;0 ? max(len+start, 0) : min(start, len); to likewise with length default; empty when inverted.</summary>
    public static string Slice(string s, int start, int? end)
    {
        var len = s.Length;
        var from = start < 0 ? global::System.Math.Max(len + start, 0) : global::System.Math.Min(start, len);
        var to = end is null ? len : (end.Value < 0 ? global::System.Math.Max(len + end.Value, 0) : global::System.Math.Min(end.Value, len));
        var count = global::System.Math.Max(to - from, 0);
        return s.Substring(from, count);
    }
}
`;

export const JS_TRUTHY_TYPE = `/// <summary>JS truthiness over the mirror value domain — the exact coercion table: absence falsy (undefined collapses into null per the ratified doctrine), boolean identity, empty string falsy, numeric zero falsy across every numeric mirror type, NaN falsy (IEEE semantics contractual), every object truthy. The constructor-call Boolean(x) and the method-group positions (some/filter/every) both mirror through this table — contravariant delegate binding makes the object?-parameter method group bind exactly at every element type.</summary>
public static class JsTruthy
{
    /// <summary>The exact truthiness coercion — Boolean(x) semantics.</summary>
    public static bool Of(object? value) => value switch
    {
        null => false,
        bool b => b,
        string s => s.Length > 0,
        double d => d != 0.0 && !global::System.Double.IsNaN(d),
        float f => f != 0.0f && !global::System.Single.IsNaN(f),
        decimal dec => dec != 0m,
        global::System.Numerics.BigInteger bi => bi.Sign != 0,
        byte or sbyte or short or ushort or int or uint or long or ulong => global::System.Convert.ToDecimal(value) != 0m,
        _ => true,
    };
}
`;

export const JS_SCALAR_STRING_TYPE = `/// <summary>JS String() conversion over the scalar domain — byte-exact mirror: strings identity, booleans lowercase (never the BCL PascalCase True/False — the JS semantics are contractual for index keys), numbers invariant-culture (integer-exact over the int domain, the documented double-magnitude boundary never exercised at the measured sites). Absence never reaches — the reference typeof guards exclude it before the conversion.</summary>
public static class JsScalarString
{
    /// <summary>The exact scalar stringification — the ram-index exact-match key derivation mirror.</summary>
    public static string Of(object? value) => value switch
    {
        string s => s,
        bool b => b ? "true" : "false",
        _ => global::System.Convert.ToString(value, global::System.Globalization.CultureInfo.InvariantCulture) ?? "",
    };
}
`;

export const LIST_CHAIN_TYPE = `/// <summary>In-place list sort returning the receiver — the exact JS Array.prototype.sort chain mirror (sort mutates in place AND returns the same array reference; List.Sort returns void).</summary>
public static class ListChain
{
    /// <summary>Sort in place with the comparator and return the same list — mutation and chain value exactly like JS.</summary>
    public static global::System.Collections.Generic.List<T> SortChain<T>(this global::System.Collections.Generic.List<T> list, global::System.Comparison<T> comparison)
    {
        list.Sort(comparison);
        return list;
    }
}
`;

export const JS_DATE_TYPE = `/// <summary>JS Date arithmetic primitives — the mutation/rollover semantics TypeScript dates carry and DateTimeOffset deliberately does not. Every function mirrors the exact ECMAScript spec behavior inside the representable envelope: rollover normalization (Jan 31 + 1 month overflows into March — NEVER the .NET AddMonths clamp), month indexing 0-based, year 0-99 mapping to 19xx. Pure integer arithmetic in long — no float anywhere, so no precision drift at epoch-ms magnitudes.</summary>
public static class JsDate
{
    /// <summary>Date.UTC mirror — epoch milliseconds from civil components with the full JS rollover semantics: out-of-range months/days/times carry into their neighbors exactly like the reference runtime. Month is zero-based exactly like JavaScript.</summary>
    public static long UtcMs(int y, int mo, int d = 1, int h = 0, int mi = 0, int s = 0, int ms = 0)
    {
        if (y >= 0 && y <= 99) y += 1900; // the JS legacy year rule — Date.UTC(99,…) is 1999, never year 99
        long totalMonths = (long)y * 12 + mo;
        long nm = totalMonths % 12;
        long ny = totalMonths / 12;
        if (nm < 0) { nm += 12; ny -= 1; } // floor-consistent carry — negative months borrow exactly like JS
        var dayOne = new global::System.DateTimeOffset((int)ny, (int)nm + 1, 1, 0, 0, 0, global::System.TimeSpan.Zero);
        return dayOne.ToUnixTimeMilliseconds()
            + (long)(d - 1) * 86400000L
            + (long)h * 3600000L
            + (long)mi * 60000L
            + (long)s * 1000L
            + ms;
    }

    /// <summary>new Date(string) mirror — parse an RFC3339 instant or yield null on impossible input. The JS constructor never throws: invalid input yields an invalid-date object whose every epoch read is NaN; DateTimeOffset cannot represent invalid dates, so null IS the honest mirror of the invalid state — the reference's validators depend on it (they turn null into descriptive construction errors; a throwing mirror would escape as an unhandled FormatException, the worst kind of inversion). Probe-verified in the pinned container: invariant TryParse recognizes every RFC3339 shape (Z, explicit offsets, fractional seconds, omitted seconds) and rejects exactly the impossible dates JS rejects (Feb 30, month 99). Lenient outside the RFC3339 envelope — the reference gates input through RFC3339_RE before construction, so leniency is unobservable in practice.</summary>
    public static global::System.DateTimeOffset? ParseOrNull(string s)
        => global::System.DateTimeOffset.TryParse(s, global::System.Globalization.CultureInfo.InvariantCulture, global::System.Globalization.DateTimeStyles.None, out var v) ? v : null;

    /// <summary>setUTCDate mirror — replace the UTC day component with rollover normalization and return the new instant (the mirror is immutable-valued: the caller reassigns, exactly what the mutation meant).</summary>
    public static global::System.DateTimeOffset WithUtcDay(global::System.DateTimeOffset instant, int day)
        => global::System.DateTimeOffset.FromUnixTimeMilliseconds(UtcMs(instant.Year, instant.Month - 1, day, instant.Hour, instant.Minute, instant.Second, instant.Millisecond));

    /// <summary>setUTCMonth mirror — replace the UTC month component (zero-based exactly like JavaScript) with rollover normalization: Jan 31 plus one month overflows into early March, the reference semantics the revive machine depends on.</summary>
    public static global::System.DateTimeOffset WithUtcMonth(global::System.DateTimeOffset instant, int monthZeroBased)
        => global::System.DateTimeOffset.FromUnixTimeMilliseconds(UtcMs(instant.Year, monthZeroBased, instant.Day, instant.Hour, instant.Minute, instant.Second, instant.Millisecond));

    /// <summary>setUTCFullYear mirror — replace the UTC year component with rollover normalization (Feb 29 onto a non-leap year overflows into Mar 1, exactly like the reference runtime).</summary>
    public static global::System.DateTimeOffset WithUtcYear(global::System.DateTimeOffset instant, int year)
        => global::System.DateTimeOffset.FromUnixTimeMilliseconds(UtcMs(year, instant.Month - 1, instant.Day, instant.Hour, instant.Minute, instant.Second, instant.Millisecond));

    /// <summary>getTime mirror — epoch milliseconds. Instants are UTC-aware end-to-end, so the offset is always zero and the extraction is exact.</summary>
    public static long EpochMs(global::System.DateTimeOffset instant) => instant.ToUnixTimeMilliseconds();

    /// <summary>getUTCMonth mirror — the zero-based month index exactly like JavaScript (January is 0). The reference compensates with +1 at every feeding site; preserving the zero-based value keeps every downstream arithmetic byte-exact.</summary>
    public static int UtcMonthZeroBased(global::System.DateTimeOffset instant) => instant.Month - 1;

    /// <summary>getUTCDay mirror — the zero-based weekday index exactly like JavaScript (Sunday is 0) — DayOfWeek's numeric values coincide exactly.</summary>
    public static int UtcDayOfWeek(global::System.DateTimeOffset instant) => (int)instant.DayOfWeek;
}
`;

export const INTL_PART_TYPE = `/// <summary>One typed fragment of a civil-time extraction — the Intl.DateTimeFormatPart mirror: type/value string pair exactly like the platform shape (the reference consumption is stringly-typed by construction).</summary>
public sealed class IntlPart
{
    /// <summary>The part type name — the Intl vocabulary (year/month/day/hour/minute/second).</summary>
    public string type = "";
    /// <summary>The formatted part value — invariant numeric text (the reference re-parses every extraction through Number(), so the exact padding is value-preserving and never contractual).</summary>
    public string value = "";
}

/// <summary>Civil-time extraction of an instant in an IANA zone — the Intl.DateTimeFormat platform-primitive mirror. Byte-exactness is a platform fact, probe-verified: TimeZoneInfo on Linux reads the same IANA tzdata ICU carries, and the dense randomized probe (200 instants 2020-2040 x 3 zones, DST boundaries included) measured zero divergence in the operational envelope.</summary>
public static class IntlDateTime
{
    /// <summary>Extract the civil parts of <paramref name="instant"/> in <paramref name="timeZone"/> (IANA id) — the bounded en-CA/numeric/h23 shape the reference constructs: year, month, day, hour (0-23), minute, second.</summary>
    public static global::System.Collections.Generic.List<IntlPart> FormatToParts(global::System.DateTimeOffset instant, string timeZone)
    {
        var tz = global::System.TimeZoneInfo.FindSystemTimeZoneById(timeZone);
        var local = global::System.TimeZoneInfo.ConvertTime(instant, tz);
        string Inv(int n) => n.ToString(global::System.Globalization.CultureInfo.InvariantCulture);
        return new global::System.Collections.Generic.List<IntlPart>
        {
            new IntlPart { type = "year", value = Inv(local.Year) },
            new IntlPart { type = "month", value = Inv(local.Month) },
            new IntlPart { type = "day", value = Inv(local.Day) },
            new IntlPart { type = "hour", value = Inv(local.Hour) },
            new IntlPart { type = "minute", value = Inv(local.Minute) },
            new IntlPart { type = "second", value = Inv(local.Second) },
        };
    }
}
`;

export const ORDERED_SET_TYPE = `/// <summary>Insertion-ordered set — JS Set iteration semantics (insertion order is the contract); membership hashed, ordering by entry list.</summary>
public sealed class OrderedSet<T> : global::System.Collections.Generic.IEnumerable<T>
{
    private readonly global::System.Collections.Generic.List<T> entries = new();
    private readonly global::System.Collections.Generic.HashSet<T> membership = new();

    /// <summary>Create an empty ordered set.</summary>
    public OrderedSet() { }

    /// <summary>Create from items, duplicates collapse at first insertion.</summary>
    public OrderedSet(global::System.Collections.Generic.IEnumerable<T> items)
    {
        foreach (var item in items) Add(item);
    }

    /// <summary>Add if absent — true when the item is new.</summary>
    public bool Add(T item)
    {
        if (!membership.Add(item)) return false;
        entries.Add(item);
        return true;
    }

    /// <summary>Membership test.</summary>
    public bool Contains(T item) => membership.Contains(item);

    /// <summary>Remove when present — mirror of JS Set.delete: returns true exactly when the item was a member. Insertion order of the survivors is preserved verbatim.</summary>
    public bool Remove(T item)
    {
        if (!membership.Remove(item)) return false;
        entries.Remove(item);
        return true;
    }

    /// <summary>Element count.</summary>
    public int Count => entries.Count;

    /// <summary>Insertion-ordered enumeration.</summary>
    public global::System.Collections.Generic.IEnumerator<T> GetEnumerator() => entries.GetEnumerator();

    global::System.Collections.IEnumerator global::System.Collections.IEnumerable.GetEnumerator() => entries.GetEnumerator();
}
`;

/**
 * Spread-merge support — the JS object-spread override semantics over
 * record-frame row data: later operands override earlier keys while
 * first-insertion positions hold. The copy+index-assign reproduces both
 * exactly (an index-assignment on an existing key updates in place, never
 * reorders). Emitted scan-driven — single consumer per assembly today.
 */
export const TYPE_ERROR_TYPE = `/// <summary>Mirror of the JavaScript TypeError builtin — the exception type NAME is wire contract (the entity-meta-derivation oracle measures thrown outcomes as "TypeError: &lt;message&gt;").</summary>
public class TypeError : global::System.Exception
{
    /// <summary>Create with the verbatim reference message.</summary>
    public TypeError(string message) : base(message) { }
}
`;

export const SPREAD_TYPE = `/// <summary>JS object-spread merge semantics over record frames — later operands override, insertion positions hold (copy + in-place index assignment).</summary>
public static class Spread
{
    /// <summary>Merge two record frames — the exact {...a, ...b} mirror. Generic in the value type: statically typed string-dictionaries merge string-valued (the data-object-const partitions family), the tree-domain callers unify object? exactly like before. Null operands mirror the JS spread-of-undefined no-op exactly.</summary>
    public static global::System.Collections.Generic.Dictionary<string, V> Merge<V>(
        global::System.Collections.Generic.Dictionary<string, V>? first,
        global::System.Collections.Generic.Dictionary<string, V>? second)
    {
        var merged = first is null ? new global::System.Collections.Generic.Dictionary<string, V>() : new global::System.Collections.Generic.Dictionary<string, V>(first);
        if (second is not null) foreach (var kv in second) merged[kv.Key] = kv.Value;
        return merged;
    }

    /// <summary>Shallow-copy a json tree into a fresh tree — the exact {...x} mirror when the operand is Record&lt;string, unknown|any&gt; (the tree-collapse doctrine applied to the copy result: the mirror type of the copied record IS the tree, never the naked dictionary — wave-2o M2, the updateMany/insertMany splits cascades).</summary>
    public static global::PrimeBrick.Core.ExtJsonObject TreeCopy(global::System.Collections.Generic.IEnumerable<global::System.Collections.Generic.KeyValuePair<string, object?>> source)
    {
        var copy = new global::PrimeBrick.Core.ExtJsonObject();
        foreach (var kv in source) copy[kv.Key] = kv.Value;
        return copy;
    }

    /// <summary>Materialize any object's own enumerable properties into a record frame — the exact runtime mirror of spreading an opaque (compile-time-object?) value: dictionaries pass through, carrier/POCO values enumerate public instance fields and properties (the converted carriers are field-shaped). Compile-time precision is lost by the object? collapse upstream; runtime behavior is exact.</summary>
    public static global::System.Collections.Generic.Dictionary<string, object?> Enumerate(object? source)
    {
        var result = new global::System.Collections.Generic.Dictionary<string, object?>();
        if (source is null) return result;
        // non-generic IDictionary recognition — typed Dictionary<string, V> does
        // NOT implement IDictionary<string, object?> (no generic variance): the
        // generic-only check dropped typed dictionaries into the reflection path,
        // where the Item indexer invoke explodes (parameter count mismatch).
        // Every converted record/map carrier is a typed dictionary — the
        // non-generic interface is the honest recognition seam.
        if (source is global::System.Collections.IDictionary dict)
        {
            foreach (global::System.Collections.DictionaryEntry kv in dict) result[(string)kv.Key] = kv.Value;
            return result;
        }
        var type = source.GetType();
        foreach (var field in type.GetFields(global::System.Reflection.BindingFlags.Instance | global::System.Reflection.BindingFlags.Public))
            result[field.Name] = field.GetValue(source);
        foreach (var prop in type.GetProperties(global::System.Reflection.BindingFlags.Instance | global::System.Reflection.BindingFlags.Public))
            // indexers are parameterized members — never enumerable own keys in
            // the JS sense, and invoking them without index arguments throws.
            if (prop.CanRead && prop.GetIndexParameters().Length == 0) result[prop.Name] = prop.GetValue(source);
        return result;
    }
}
`;

/**
 * XML-doc enforcement: the carrier docs embed the reference TypeScript type
 * shape inside <c> elements — shapes like Record<string, string | number>
 * carry raw angle brackets, which are tag-openers to the XML parser and
 * break the doc comment (CS1570, parse phase). The <c> CONTENT is escaped
 * here — enforcement at construction, never a review hope: any future
 * carrier shape is safe by construction. The tags themselves (<c>,
 * <summary>) are structural and pass through.
 */
export function escapeCarrierDocXml(carrierText: string): string {
  return carrierText.replace(/<c>([\s\S]*?)<\/c>/g, (_whole, inner: string) =>
    `<c>${inner.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</c>`,
  );
}

/**
 * Curated frame carriers — the deterministic-named classes behind the
 * anonymous-frame type registry. Emitted when the module conversion
 * references them (scan-driven, dead support impossible by construction).
 */
export const FRAME_CARRIERS: Record<string, string> = {
  DictDirectionalFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ forward_label_field: string; inverse_label_field: string }</c> — mutable fields, object-literal population.</summary>
public sealed class DictDirectionalFrame
{
    /// <summary>Wire field forward_label_field.</summary>
    public string forward_label_field = null!;
    /// <summary>Wire field inverse_label_field.</summary>
    public string inverse_label_field = null!;
}
`,
  DictFacet: `/// <summary>Carrier curated from the reference interface <c>DictFacet</c> (@primebrick/core entity-meta.ts) — pure-data wire shape outside the dal conversion perimeter; retires when core entity-meta converts (batch-12 ledgered transitional).</summary>
public sealed class DictFacet
{
    /// <summary>Wire field group_field.</summary>
    public string? group_field;
    /// <summary>Wire field order_field.</summary>
    public string? order_field;
    /// <summary>Wire field directional.</summary>
    public DictDirectionalFrame? directional;
}
`,
  RelationFacet: `/// <summary>Carrier curated from the reference interface <c>RelationFacet</c> (@primebrick/core entity-meta.ts) — pure-data wire shape outside the dal conversion perimeter; retires when core entity-meta converts (batch-12 ledgered transitional).</summary>
public sealed class RelationFacet
{
    /// <summary>Wire field parent_field.</summary>
    public string parent_field = null!;
    /// <summary>Wire field child_field.</summary>
    public string child_field = null!;
    /// <summary>Wire field type_field.</summary>
    public string? type_field;
    /// <summary>Wire field hierarchical.</summary>
    public bool? hierarchical;
}
`,
  SequenceDecl: `/// <summary>Carrier curated from the reference interface <c>SequenceDecl</c> (@primebrick/core sequence.ts) — pure-data wire shape outside the dal conversion perimeter; retires when core sequence converts (batch-12 ledgered transitional). SequenceSezToken positions are string per the ratified string-union precedent.</summary>
public sealed class SequenceDecl
{
    /// <summary>Wire field pattern.</summary>
    public string pattern = null!;
    /// <summary>Wire field step.</summary>
    public global::System.Numerics.BigInteger step;
    /// <summary>Wire field start.</summary>
    public global::System.Numerics.BigInteger start;
    /// <summary>Wire field tz.</summary>
    public string? tz;
    /// <summary>Wire field sez.</summary>
    public string? sez;
    /// <summary>Wire field sez2.</summary>
    public string? sez2;
    /// <summary>Wire field sez3.</summary>
    public string? sez3;
    /// <summary>Wire field revive_every.</summary>
    public string? revive_every;
    /// <summary>Wire field revive_grace.</summary>
    public string? revive_grace;
    /// <summary>Wire field revive_slot.</summary>
    public string? revive_slot;
    /// <summary>Resolution-time field uuid — phase-flattened from the reference intersection <c>SequenceBound = SequenceDecl &amp; { uuid: string; name: string }</c>: the authored declaration never carries it, the resolution copy fills it. Absent-in-phase IS the runtime truth — the ratified union-flattened carrier doctrine applied across the phase boundary.</summary>
    public string? uuid;
    /// <summary>Resolution-time field name — same phase-flattening as uuid.</summary>
    public string? name;
}
`,
  ReasonVocabularyOfFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ ownerTable: string; parentField: string }</c> — mutable fields, object-literal population.</summary>
public sealed class ReasonVocabularyOfFrame
{
    /// <summary>Wire field ownerTable.</summary>
    public string ownerTable = null!;
    /// <summary>Wire field parentField.</summary>
    public string parentField = null!;
}
`,
  CalculatedMetaFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ propertyKey: string; sqlName: string; expr: string; pgType?: string; nullable?: boolean }</c> — mutable fields, object-literal population.</summary>
public sealed class CalculatedMetaFrame
{
    /// <summary>Wire field propertyKey.</summary>
    public string propertyKey = null!;
    /// <summary>Wire field sqlName.</summary>
    public string sqlName = null!;
    /// <summary>Wire field expr.</summary>
    public string expr = null!;
    /// <summary>Wire field pgType.</summary>
    public string? pgType;
    /// <summary>Wire field nullable.</summary>
    public bool? nullable;
}
`,
  PartitionDeclFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ column: string; interval: string; keepTable: boolean; premake?: number }</c> — mutable fields, object-literal population.</summary>
public sealed class PartitionDeclFrame
{
    /// <summary>Wire field column.</summary>
    public string column = null!;
    /// <summary>Wire field interval.</summary>
    public string interval = null!;
    /// <summary>Wire field keepTable.</summary>
    public bool keepTable;
    /// <summary>Wire field premake.</summary>
    public int? premake;
}
`,
  RetentionDeclFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ column: string; duration: string }</c> — mutable fields, object-literal population.</summary>
public sealed class RetentionDeclFrame
{
    /// <summary>Wire field column.</summary>
    public string column = null!;
    /// <summary>Wire field duration.</summary>
    public string duration = null!;
}
`,
  PartitionChildOfDeclFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ parentTable: string; parentSchema: string; refColumn: string; parentRefColumn: string }</c> — mutable fields, object-literal population.</summary>
public sealed class PartitionChildOfDeclFrame
{
    /// <summary>Wire field parentTable.</summary>
    public string parentTable = null!;
    /// <summary>Wire field parentSchema.</summary>
    public string parentSchema = null!;
    /// <summary>Wire field refColumn.</summary>
    public string refColumn = null!;
    /// <summary>Wire field parentRefColumn.</summary>
    public string parentRefColumn = null!;
}
`,
  IndexSpecColFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ sqlName: string; sort?: "asc" | "desc"; nulls?: "first" | "last" }</c> — mutable fields, object-literal population.</summary>
public sealed class IndexSpecColFrame
{
    /// <summary>Wire field sqlName.</summary>
    public string sqlName = null!;
    /// <summary>Wire field sort.</summary>
    public string? sort;
    /// <summary>Wire field nulls.</summary>
    public string? nulls;
}
`,
  IndexDeclFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ name: string; columns: string[]; using: IndexMethod; opclass?: string; where?: string; sort?: ("asc" | "desc")[]; nulls?: ("first" | "last")[]; with?: Record<string, string | number>; expressions?: string[]; isUnique?: boolean }</c> — mutable fields, object-literal population.</summary>
public sealed class IndexDeclFrame
{
    /// <summary>Wire field name.</summary>
    public string name = null!;
    /// <summary>Wire field columns.</summary>
    public global::System.Collections.Generic.List<string> columns = null!;
    /// <summary>Wire field using.</summary>
    public string @using = null!;
    /// <summary>Wire field opclass.</summary>
    public string? opclass;
    /// <summary>Wire field where.</summary>
    public string? where;
    /// <summary>Wire field sort.</summary>
    public global::System.Collections.Generic.List<string>? sort;
    /// <summary>Wire field nulls.</summary>
    public global::System.Collections.Generic.List<string>? nulls;
    /// <summary>Wire field with.</summary>
    public global::System.Collections.Generic.Dictionary<string, object?>? with;
    /// <summary>Wire field expressions.</summary>
    public global::System.Collections.Generic.List<string>? expressions;
    /// <summary>Wire field isUnique.</summary>
    public bool? isUnique;
}
`,
  ForeignKeyDeclFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ column: string; refSchema: string; refTable: string; refColumn: string; onDelete: ForeignKeyAction; onUpdate: ForeignKeyAction; name: string }</c> — mutable fields, object-literal population.</summary>
public sealed class ForeignKeyDeclFrame
{
    /// <summary>Wire field column.</summary>
    public string column = null!;
    /// <summary>Wire field refSchema.</summary>
    public string refSchema = null!;
    /// <summary>Wire field refTable.</summary>
    public string refTable = null!;
    /// <summary>Wire field refColumn.</summary>
    public string refColumn = null!;
    /// <summary>Wire field onDelete.</summary>
    public string onDelete = null!;
    /// <summary>Wire field onUpdate.</summary>
    public string onUpdate = null!;
    /// <summary>Wire field name.</summary>
    public string name = null!;
}
`,
  EntityAnnotationInfo: `/// <summary>Per-property type facts extracted from source — the frame carrier of the reference exported type alias <c>EntityAnnotationInfo</c> (entity-annotation-extract.ts — compiler-extraction machinery, never in conversion scope; the data shape is the exact contract, runtime-absent in the oracle paths). Mutable fields, object-literal population.</summary>
public sealed class EntityAnnotationInfo
{
    /// <summary>Property name as declared.</summary>
    public string prop = null!;
    /// <summary>Raw annotation text.</summary>
    public string annotation = null!;
    /// <summary>Checker-resolved display type — aliases preserved.</summary>
    public string typeName = null!;
    /// <summary>Wire field optional.</summary>
    public bool optional;
    /// <summary>Wire field nullableUnion.</summary>
    public bool nullableUnion;
    /// <summary>Wire field isArray.</summary>
    public bool isArray;
    /// <summary>Array element resolved name (when isArray).</summary>
    public string? elementTypeName;
    /// <summary>Wire field isStringLiteralUnion.</summary>
    public bool isStringLiteralUnion;
    /// <summary>Wire field isObjectLike.</summary>
    public bool isObjectLike;
    /// <summary>Wire field isUnmappable.</summary>
    public bool isUnmappable;
    /// <summary>Absolute source file of the declaring class.</summary>
    public string file = null!;
}
`,
  ForeignKeyRegistrationFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ target: () => EntityClass; opts: ForeignKeyOptions }</c> — the lazy target thunk mirrors as the exact reified-constructor factory delegate (circular-dependency contract unchanged); mutable fields, object-literal population.</summary>
public sealed class ForeignKeyRegistrationFrame
{
    /// <summary>Wire field target — the lazy thunk, invoked at metadata-assembly time exactly like the reference.</summary>
    public global::System.Func<global::System.Type> target = null!;
    /// <summary>Wire field opts.</summary>
    public ForeignKeyOptions opts = null!;
}
`,
  IndexGroupColFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ sqlName: string; order: number; sort?: "asc" | "desc"; nulls?: "first" | "last" }</c> — mutable fields, object-literal population.</summary>
public sealed class IndexGroupColFrame
{
    /// <summary>Wire field sqlName.</summary>
    public string sqlName = null!;
    /// <summary>Wire field order.</summary>
    public int order;
    /// <summary>Wire field sort.</summary>
    public string? sort;
    /// <summary>Wire field nulls.</summary>
    public string? nulls;
}
`,
  IndexGroupFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ cols: { sqlName: string; order: number; sort?: "asc" | "desc"; nulls?: "first" | "last" }[]; using: IndexMethod; opclass?: string; where?: string; with?: Record<string, string | number> }</c> — mutable fields, object-literal population.</summary>
public sealed class IndexGroupFrame
{
    /// <summary>Wire field cols.</summary>
    public global::System.Collections.Generic.List<IndexGroupColFrame> cols = null!;
    /// <summary>Wire field using.</summary>
    public string @using = null!;
    /// <summary>Wire field opclass.</summary>
    public string? opclass;
    /// <summary>Wire field where.</summary>
    public string? where;
    /// <summary>Wire field with.</summary>
    public global::System.Collections.Generic.Dictionary<string, object?>? with;
}
`,
  UniqueMembershipFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ name: string; order: number }</c> — mutable fields, object-literal population.</summary>
public sealed class UniqueMembershipFrame
{
    /// <summary>Wire field name.</summary>
    public string name = null!;
    /// <summary>Wire field order.</summary>
    public int order;
}
`,
  RetentionOptsFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ duration: string }</c> — mutable fields, object-literal population.</summary>
public sealed class RetentionOptsFrame
{
    /// <summary>Wire field duration.</summary>
    public string duration = null!;
}
`,
  EntityPersistenceColumnMeta: `/// <summary>Frame carrier converted from the reference anonymous type — the per-column persistence meta inside <c>EntityPersistenceMeta.columns</c> (indexed-access resolved shape, probe-exact). Enum-typed members mirror the const-class string values; jsType collapses to object? — mixed string|constructor union, opaque flow coverage-noted. seqBound carries the typed SequenceDecl? mirror (wave-2e).</summary>
public sealed class EntityPersistenceColumnMeta
{
    /// <summary>Wire field propertyKey.</summary>
    public string propertyKey = null!;
    /// <summary>Wire field sqlName.</summary>
    public string sqlName = null!;
    /// <summary>Wire field isKey.</summary>
    public bool isKey;
    /// <summary>Wire field isUnique.</summary>
    public bool isUnique;
    /// <summary>Wire field uniques.</summary>
    public global::System.Collections.Generic.List<UniqueMembershipFrame>? uniques;
    /// <summary>Wire field nullable.</summary>
    public bool? nullable;
    /// <summary>Wire field nullableAuthored.</summary>
    public bool? nullableAuthored;
    /// <summary>Wire field pgType.</summary>
    public string? pgType;
    /// <summary>Wire field jsType — mixed string|constructor union, opaque flow.</summary>
    public object? jsType;
    /// <summary>Wire field defaultSql.</summary>
    public string? defaultSql;
    /// <summary>Wire field length.</summary>
    public int? length;
    /// <summary>Wire field precision.</summary>
    public int? precision;
    /// <summary>Wire field scale.</summary>
    public int? scale;
    /// <summary>Wire field inferredPgType.</summary>
    public string inferredPgType = null!;
    /// <summary>Wire field usePostgresIdentity.</summary>
    public bool usePostgresIdentity;
    /// <summary>Wire field isAuditable.</summary>
    public bool? isAuditable;
    /// <summary>Wire field auditableType — const-class string mirror.</summary>
    public string? auditableType;
    /// <summary>Wire field isDeletable.</summary>
    public bool? isDeletable;
    /// <summary>Wire field deletableType — const-class string mirror.</summary>
    public string? deletableType;
    /// <summary>Wire field isSynchronizable.</summary>
    public bool? isSynchronizable;
    /// <summary>Wire field synchronizableType — const-class string mirror.</summary>
    public string? synchronizableType;
    /// <summary>Wire field isClone.</summary>
    public bool? isClone;
    /// <summary>Wire field cloneType — const-class string mirror.</summary>
    public string? cloneType;
    /// <summary>Wire field refEntity.</summary>
    public string? refEntity;
    /// <summary>Wire field seqBound — typed SequenceDecl? mirror (CS-W68 wave-2e: the sequence module HAS converted — the object? deferral was stale; the reference member type IS SequenceDecl exactly, entity-decorators.ts:218, and every write position materializes real SequenceDecl initializers).</summary>
    public SequenceDecl? seqBound;
    /// <summary>Wire field ianaOf.</summary>
    public string? ianaOf;
    /// <summary>Wire field reasonOf.</summary>
    public string? reasonOf;
    /// <summary>Wire field writeMode — inline string-literal union mirror.</summary>
    public string? writeMode;
    /// <summary>Wire field fieldSecured.</summary>
    public bool? fieldSecured;
    /// <summary>Wire field securedHot.</summary>
    public bool? securedHot;
    /// <summary>Wire field personalData.</summary>
    public bool? personalData;
    /// <summary>Wire field ownershipEdge.</summary>
    public string? ownershipEdge;
    /// <summary>Wire field castInJoin.</summary>
    public string? castInJoin;
    /// <summary>Wire field isPartition.</summary>
    public bool? isPartition;
    /// <summary>Wire field partitionOpts.</summary>
    public PartitionOptions? partitionOpts;
    /// <summary>Wire field isRetention.</summary>
    public bool? isRetention;
    /// <summary>Wire field retentionOpts.</summary>
    public RetentionOptsFrame? retentionOpts;
}
`,
  ReasonCompanionOfFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ ownerTable: string; parentField: string; kind: "vocab" | "graph" }</c> — mutable fields, object-literal population.</summary>
public sealed class ReasonCompanionOfFrame
{
    /// <summary>Wire field ownerTable.</summary>
    public string ownerTable = null!;
    /// <summary>Wire field parentField.</summary>
    public string parentField = null!;
    /// <summary>Wire field kind.</summary>
    public string kind = null!;
}
`,

  EntityTableCoordsFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ schema: string; tableName: string }</c> — mutable fields, object-literal population.</summary>
public sealed class EntityTableCoordsFrame
{
    /// <summary>Wire field schema.</summary>
    public string schema = null!;
    /// <summary>Wire field tableName.</summary>
    public string tableName = null!;
}
`,
  ExtScanRowFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ entity_uuid: string; value: unknown }</c> — mutable fields, object-literal population.</summary>
public sealed class ExtScanRowFrame
{
    /// <summary>Wire field entity_uuid.</summary>
    public string entity_uuid = null!;
    /// <summary>Wire field value.</summary>
    public object? value;
}
`,
  RamIndexEntryFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ uuid: string; value: unknown }</c> — mutable fields, object-literal population.</summary>
public sealed class RamIndexEntryFrame
{
    /// <summary>Wire field uuid.</summary>
    public string uuid = null!;
    /// <summary>Wire field value.</summary>
    public object? value;
}
`,
  EntitySchemaMeta: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ tableSchema?: string; tableName?: string }</c> — mutable fields, object-literal population.</summary>
public sealed class EntitySchemaMeta
{
    /// <summary>Wire field tableSchema.</summary>
    public string? tableSchema;
    /// <summary>Wire field tableName.</summary>
    public string? tableName;
}
`,
  SchemaDomainViolationDetails: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ entity?: string; schema?: string; allowed?: string[] }</c> — mutable fields, object-literal population.</summary>
public sealed class SchemaDomainViolationDetails
{
    /// <summary>Wire field entity.</summary>
    public string? entity;
    /// <summary>Wire field schema.</summary>
    public string? schema;
    /// <summary>Wire field allowed.</summary>
    public global::System.Collections.Generic.List<string>? allowed;
}
`,
  SqlColumnRef: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ sqlName: string; propertyKey: string }</c> — mutable fields, object-literal population.</summary>
public sealed class SqlColumnRef
{
    /// <summary>Wire field sqlName.</summary>
    public string sqlName = null!;
    /// <summary>Wire field propertyKey.</summary>
    public string propertyKey = null!;
}
`,
  SqlLiteralPair: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ sqlName: string; value: string | null }</c> — mutable fields, object-literal population.</summary>
public sealed class SqlLiteralPair
{
    /// <summary>Wire field sqlName.</summary>
    public string sqlName = null!;
    /// <summary>Wire field value.</summary>
    public string? value;
}
`,
  AsSqlFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ as: string; sql: string }</c> — mutable fields, object-literal population.</summary>
public sealed class AsSqlFrame
{
    /// <summary>Wire field as.</summary>
    public string @as = null!;
    /// <summary>Wire field sql.</summary>
    public string sql = null!;
}
`,
  JoinOptionsFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ castRightTo?: string; castLeftTo?: string; rightExpr?: string }</c> — mutable fields, object-literal population.</summary>
public sealed class JoinOptionsFrame
{
    /// <summary>Wire field castRightTo.</summary>
    public string? castRightTo;
    /// <summary>Wire field castLeftTo.</summary>
    public string? castLeftTo;
    /// <summary>Wire field rightExpr.</summary>
    public string? rightExpr;
}
`,
  JoinOptionsInputFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ castRightTo?: string; castLeftTo?: string; rightExpr?: string; alias?: string; display?: AsSqlFrame; projections?: AsSqlFrame[] }</c> — mutable fields, object-literal population.</summary>
public sealed class JoinOptionsInputFrame
{
    /// <summary>Wire field castRightTo.</summary>
    public string? castRightTo;
    /// <summary>Wire field castLeftTo.</summary>
    public string? castLeftTo;
    /// <summary>Wire field rightExpr.</summary>
    public string? rightExpr;
    /// <summary>Wire field alias.</summary>
    public string? alias;
    /// <summary>Wire field display.</summary>
    public AsSqlFrame? display;
    /// <summary>Wire field projections.</summary>
    public global::System.Collections.Generic.List<AsSqlFrame>? projections;
}
`,
  ReturningClauseFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ clause: string; visibleKeys: string[]; rowKeyToSqlName: Map&lt;string, string&gt; }</c> — mutable fields, object-literal population.</summary>
public sealed class ReturningClauseFrame
{
    /// <summary>Wire field clause.</summary>
    public string clause = null!;
    /// <summary>Wire field visibleKeys.</summary>
    public global::System.Collections.Generic.List<string> visibleKeys = null!;
    /// <summary>Wire field rowKeyToSqlName.</summary>
    public global::System.Collections.Generic.Dictionary<string, string> rowKeyToSqlName = null!;
}
`,
  ReturningRowFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ visibleKeys: string[]; rowKeyToSqlName: Map&lt;string, string&gt; }</c> — mutable fields, object-literal population.</summary>
public sealed class ReturningRowFrame
{
    /// <summary>Wire field visibleKeys.</summary>
    public global::System.Collections.Generic.List<string> visibleKeys = null!;
    /// <summary>Wire field rowKeyToSqlName.</summary>
    public global::System.Collections.Generic.Dictionary<string, string> rowKeyToSqlName = null!;
}
`,
  VersionExtractionFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ expectedVersion: bigint; remainingPayload: Record&lt;string, unknown&gt; }</c> — mutable fields, object-literal population.</summary>
public sealed class VersionExtractionFrame
{
    /// <summary>Wire field expectedVersion.</summary>
    public global::System.Numerics.BigInteger expectedVersion;
    /// <summary>Wire field remainingPayload.</summary>
    public global::System.Collections.Generic.Dictionary<string, object?> remainingPayload = null!;
}
`,
  SeqGroupFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ dir: SequenceDirective | null; idxs: number[] }</c> — mutable fields, object-literal population.</summary>
public sealed class SeqGroupFrame
{
    /// <summary>Frame field dir — the flattened SequenceDirective carrier lives in PrimeBrick.Core (sequence.ts converted); cross-assembly qualified exactly like the type-position registry mirror.</summary>
    public global::PrimeBrick.Core.SequenceDirective? dir;
    /// <summary>Frame field idxs.</summary>
    public global::System.Collections.Generic.List<int> idxs = null!;
}
`,
  SeqPartitionFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ partition_key: string; in_use: bigint; max_value: bigint | null }</c> — snake_case wire names verbatim (D-CS5), mutable fields.</summary>
public sealed class SeqPartitionFrame
{
    /// <summary>Wire field partition_key.</summary>
    public string partition_key = null!;
    /// <summary>Wire field in_use.</summary>
    public global::System.Numerics.BigInteger in_use;
    /// <summary>Wire field max_value — nullable bigint.</summary>
    public global::System.Numerics.BigInteger? max_value;
}
`,
  RevivedLinkFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ from_uuid: string; to_uuid: string; name: string }</c> — snake_case wire names verbatim (D-CS5), mutable fields.</summary>
public sealed class RevivedLinkFrame
{
    /// <summary>Wire field from_uuid.</summary>
    public string from_uuid = null!;
    /// <summary>Wire field to_uuid.</summary>
    public string to_uuid = null!;
    /// <summary>Wire field name.</summary>
    public string name = null!;
}
`,
  EqualityLiteralFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ sqlName: string; literalSql: string }</c> — mutable fields, object-literal population.</summary>
public sealed class EqualityLiteralFrame
{
    /// <summary>Frame field sqlName.</summary>
    public string sqlName = null!;
    /// <summary>Frame field literalSql.</summary>
    public string literalSql = null!;
}
`,
  KeyRefFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ sqlName: string; ref: string }</c> — mutable fields, object-literal population.</summary>
public sealed class KeyRefFrame
{
    /// <summary>Frame field sqlName.</summary>
    public string sqlName = null!;
    /// <summary>Frame field ref.</summary>
    public string @ref = null!;
}
`,
  ConflictPredicateFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ name: string; sql: string; keyRefs: { sqlName: string; ref: string }[] }</c> — nested frame array, mutable fields.</summary>
public sealed class ConflictPredicateFrame
{
    /// <summary>Frame field name.</summary>
    public string name = null!;
    /// <summary>Frame field sql.</summary>
    public string sql = null!;
    /// <summary>Frame field keyRefs.</summary>
    public global::System.Collections.Generic.List<KeyRefFrame> keyRefs = null!;
}
`,
  TableNameOverrideFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ tableName?: string }</c> — mutable fields.</summary>
public sealed class TableNameOverrideFrame
{
    /// <summary>Frame field tableName.</summary>
    public string? tableName;
}
`,
  TimeoutOverrideFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ timeoutMs?: number }</c> — mutable fields.</summary>
public sealed class TimeoutOverrideFrame
{
    /// <summary>Frame field timeoutMs.</summary>
    public int? timeoutMs;
}
`,
  AuditActorPageFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ page?: number; page_size?: number; search?: string }</c> — snake_case wire names verbatim (D-CS5), mutable fields.</summary>
public sealed class AuditActorPageFrame
{
    /// <summary>Frame field page.</summary>
    public int? page;
    /// <summary>Wire field page_size.</summary>
    public int? page_size;
    /// <summary>Frame field search.</summary>
    public string? search;
}
`,
  ActorFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ actor: string }</c> — mutable fields.</summary>
public sealed class ActorFrame
{
    /// <summary>Frame field actor.</summary>
    public string actor = null!;
}
`,
  UuidFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ uuid: string }</c> — mutable fields.</summary>
public sealed class UuidFrame
{
    /// <summary>Frame field uuid.</summary>
    public string uuid = null!;
}
`,
  SeqAllocateSpec: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ sequence_uuid: string; period_key: string; partition_key: string; count: number; step: bigint; start: bigint; actor: string }</c> — snake_case wire names verbatim (D-CS5), mutable fields.</summary>
public sealed class SeqAllocateSpec
{
    /// <summary>Wire field sequence_uuid.</summary>
    public string sequence_uuid = null!;
    /// <summary>Wire field period_key.</summary>
    public string period_key = null!;
    /// <summary>Wire field partition_key.</summary>
    public string partition_key = null!;
    /// <summary>Frame field count.</summary>
    public int count;
    /// <summary>Frame field step.</summary>
    public global::System.Numerics.BigInteger step;
    /// <summary>Frame field start.</summary>
    public global::System.Numerics.BigInteger start;
    /// <summary>Frame field actor.</summary>
    public string actor = null!;
}
`,
  SeqSetSpec: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ seq: { uuid: string }; next: bigint; sez?: string | null; sez2?: string | null; sez3?: string | null; at?: Date; actor: string }</c> — nested frame member, mutable fields.</summary>
public sealed class SeqSetSpec
{
    /// <summary>Frame field seq — nested uuid frame.</summary>
    public UuidFrame seq = null!;
    /// <summary>Frame field next.</summary>
    public global::System.Numerics.BigInteger next;
    /// <summary>Frame field sez.</summary>
    public string? sez;
    /// <summary>Frame field sez2.</summary>
    public string? sez2;
    /// <summary>Frame field sez3.</summary>
    public string? sez3;
    /// <summary>Frame field at.</summary>
    public global::System.DateTimeOffset? at;
    /// <summary>Frame field actor.</summary>
    public string actor = null!;
}
`,
  SeqAnalyzeSpec: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ seq: { uuid: string }; table?: string; column?: string; sez?: string | null; sez2?: string | null; sez3?: string | null; at?: Date }</c> — nested frame member, mutable fields.</summary>
public sealed class SeqAnalyzeSpec
{
    /// <summary>Frame field seq — nested uuid frame.</summary>
    public UuidFrame seq = null!;
    /// <summary>Frame field table.</summary>
    public string? table;
    /// <summary>Frame field column.</summary>
    public string? column;
    /// <summary>Frame field sez.</summary>
    public string? sez;
    /// <summary>Frame field sez2.</summary>
    public string? sez2;
    /// <summary>Frame field sez3.</summary>
    public string? sez3;
    /// <summary>Frame field at.</summary>
    public global::System.DateTimeOffset? at;
}
`,
  SeqReviveSpec: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ actor: string; now?: Date; only_uuid?: string }</c> — snake_case wire names verbatim (D-CS5), mutable fields.</summary>
public sealed class SeqReviveSpec
{
    /// <summary>Frame field actor.</summary>
    public string actor = null!;
    /// <summary>Frame field now.</summary>
    public global::System.DateTimeOffset? now;
    /// <summary>Wire field only_uuid.</summary>
    public string? only_uuid;
}
`,
  SeqAxesUpdateSpec: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ uuid: string; version: bigint; every?: string | null; grace?: string | null; expire_at: Date | null; switch_at: Date | null; bumpVersion: boolean; actor: string }</c> — snake_case wire names verbatim (D-CS5), mutable fields.</summary>
public sealed class SeqAxesUpdateSpec
{
    /// <summary>Frame field uuid.</summary>
    public string uuid = null!;
    /// <summary>Frame field version.</summary>
    public global::System.Numerics.BigInteger version;
    /// <summary>Frame field every — undefined axis untouched, null revive off.</summary>
    public string? every;
    /// <summary>Frame field grace — undefined axis untouched, null immediate switch at expire.</summary>
    public string? grace;
    /// <summary>Wire field expire_at.</summary>
    public global::System.DateTimeOffset? expire_at;
    /// <summary>Wire field switch_at.</summary>
    public global::System.DateTimeOffset? switch_at;
    /// <summary>Frame field bumpVersion.</summary>
    public bool bumpVersion;
    /// <summary>Frame field actor.</summary>
    public string actor = null!;
}
`,
  TruncateOptionsFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ restartIdentity?: boolean; cascade?: boolean }</c> — mutable fields.</summary>
public sealed class TruncateOptionsFrame
{
    /// <summary>Frame field restartIdentity.</summary>
    public bool? restartIdentity;
    /// <summary>Frame field cascade.</summary>
    public bool? cascade;
}
`,
  SeqAllocationFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ first: bigint; last: bigint }</c> — mutable fields.</summary>
public sealed class SeqAllocationFrame
{
    /// <summary>Frame field first.</summary>
    public global::System.Numerics.BigInteger first;
    /// <summary>Frame field last.</summary>
    public global::System.Numerics.BigInteger last;
}
`,
  SeqCounterRowFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ counter_uuid: string; period_key: string; partition_key: string; counter: bigint }</c> — snake_case wire names verbatim (D-CS5), mutable fields.</summary>
public sealed class SeqCounterRowFrame
{
    /// <summary>Wire field counter_uuid.</summary>
    public string counter_uuid = null!;
    /// <summary>Wire field period_key.</summary>
    public string period_key = null!;
    /// <summary>Wire field partition_key.</summary>
    public string partition_key = null!;
    /// <summary>Frame field counter.</summary>
    public global::System.Numerics.BigInteger counter;
}
`,
  SeqReviveResultFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ revived: Array&lt;{ from_uuid: string; to_uuid: string; name: string }&gt;; switched: string[] }</c> — nested frame array, mutable fields.</summary>
public sealed class SeqReviveResultFrame
{
    /// <summary>Frame field revived.</summary>
    public global::System.Collections.Generic.List<RevivedLinkFrame> revived = null!;
    /// <summary>Frame field switched.</summary>
    public global::System.Collections.Generic.List<string> switched = null!;
}
`,
  AuditActorItemFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ value: string; label: string; group: number }</c> — mutable fields.</summary>
public sealed class AuditActorItemFrame
{
    /// <summary>Frame field value.</summary>
    public string value = null!;
    /// <summary>Frame field label.</summary>
    public string label = null!;
    /// <summary>Frame field group.</summary>
    public int group;
}
`,
  AuditActorListFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ items: { value: string; label: string; group: number }[]; total: bigint }</c> — nested frame array, mutable fields.</summary>
public sealed class AuditActorListFrame
{
    /// <summary>Frame field items.</summary>
    public global::System.Collections.Generic.List<AuditActorItemFrame> items = null!;
    /// <summary>Frame field total.</summary>
    public global::System.Numerics.BigInteger total;
}
`,
  SeqAnalysisFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ table: string; column: string; in_use: bigint; max_value: bigint | null; suggested_start: bigint; next_proposed: string | null; next_in_use: boolean; conflicts_above: bigint | null; partitions: { partition_key: string; in_use: bigint; max_value: bigint | null }[]; ambiguous: string[] }</c> — snake_case wire names verbatim (D-CS5), nested frame array, mutable fields.</summary>
public sealed class SeqAnalysisFrame
{
    /// <summary>Frame field table.</summary>
    public string table = null!;
    /// <summary>Frame field column.</summary>
    public string column = null!;
    /// <summary>Wire field in_use.</summary>
    public global::System.Numerics.BigInteger in_use;
    /// <summary>Wire field max_value — nullable bigint.</summary>
    public global::System.Numerics.BigInteger? max_value;
    /// <summary>Wire field suggested_start.</summary>
    public global::System.Numerics.BigInteger suggested_start;
    /// <summary>Wire field next_proposed.</summary>
    public string? next_proposed;
    /// <summary>Wire field next_in_use.</summary>
    public bool next_in_use;
    /// <summary>Wire field conflicts_above — nullable bigint.</summary>
    public global::System.Numerics.BigInteger? conflicts_above;
    /// <summary>Frame field partitions.</summary>
    public global::System.Collections.Generic.List<SeqPartitionFrame> partitions = null!;
    /// <summary>Frame field ambiguous.</summary>
    public global::System.Collections.Generic.List<string> ambiguous = null!;
}
`,
  BulkConflictPredicateFrame: `/// <summary>Frame carrier converted from the reference anonymous type <c>{ name: string; sql: string; keys: string[] }</c> — mutable fields, object-literal population.</summary>
public sealed class BulkConflictPredicateFrame
{
    /// <summary>Frame field name.</summary>
    public string name = null!;
    /// <summary>Frame field sql.</summary>
    public string sql = null!;
    /// <summary>Frame field keys.</summary>
    public global::System.Collections.Generic.List<string> keys = null!;
}
`,
};


/**
 * Object-shaped exported type aliases convert as carriers — identical shape
 * to the public-interface carriers (mutable-field classes): the alias is a
 * type position, the carrier is the runtime shape. Bounded: type-literal
 * aliases only, everything else loud.
 */
export function convertTypeAliasCarrier(
  alias: import("ts-morph").TypeAliasDeclaration,
  memberMapper: (typeText: string, optional: boolean) => string = mapPublicMemberType,
): string {
  const name = alias.getName();
  const typeNode = alias.getTypeNode();
  // intersection of object shapes — the structural union of the members,
  // lossless flattening. Bounded: exactly `AliasRef<...> & TypeLiteral`
  // where the referenced alias is itself an object-literal carrier in the
  // same module; everything else loud.
  let literal: import("ts-morph").TypeLiteralNode;
  let extraMembers: import("ts-morph").TypeElementTypes[] = [];
  if (typeNode && typeNode.getKind() === SyntaxKind.IntersectionType) {
    const parts = (typeNode as import("ts-morph").IntersectionTypeNode).getTypeNodes();
    const lit = parts.find((p) => p.getKind() === SyntaxKind.TypeLiteral);
    const refs = parts.filter((p) => p.getKind() !== SyntaxKind.TypeLiteral);
    if (!lit || refs.length !== 1) {
      throw new Error(`type alias ${name} intersection outside the bounded shape (one reference + one literal)`);
    }
    const rawRefText = (refs[0]?.getText() ?? "").trim();
    // Omit<Iface, "keys"> & TypeLiteral — the compile-time subtraction is
    // pure type theater over the SAME flat field set: the carrier flattens
    // to the interface members minus the omitted keys plus the literal
    // members (which re-type the omitted positions exactly — the round-15
    // SequenceRowSpecRaw family: pattern arrives text, exits parsed, the
    // raw phase carries the string exactly like the reference).
    const omitMatch = /^Omit<(\w+),\s*([^>]+)>$/.exec(rawRefText);
    if (omitMatch) {
      const iface = alias.getSourceFile().getInterface(omitMatch[1]!);
      if (!iface) {
        throw new Error(`type alias ${name} Omit reference '${omitMatch[1]}' is not an interface sibling in the module`);
      }
      const omitKeys = new Set(
        omitMatch[2]!.split("|").map((s) => s.trim().replace(/^"|"$/g, "")).filter((s) => s.length > 0),
      );
      const kept = iface.getProperties().filter((pr) => !omitKeys.has(pr.getName()));
      extraMembers = [...kept, ...(lit as import("ts-morph").TypeLiteralNode).getMembers()];
      literal = lit as import("ts-morph").TypeLiteralNode;
    } else {
    const refText = rawRefText.replace(/<[^>]*>$/, "");
    const sibling = alias.getSourceFile().getTypeAlias(refText);
    const siblingNode = sibling?.getTypeNode();
    if (!siblingNode || siblingNode.getKind() !== SyntaxKind.TypeLiteral) {
      throw new Error(`type alias ${name} intersection reference '${refText}' is not an object-literal sibling carrier`);
    }
    extraMembers = [...(siblingNode as import("ts-morph").TypeLiteralNode).getMembers(), ...(lit as import("ts-morph").TypeLiteralNode).getMembers()];
    literal = lit as import("ts-morph").TypeLiteralNode;
    }
  } else if (!typeNode || typeNode.getKind() !== SyntaxKind.TypeLiteral) {
    throw new Error(`type alias ${name} is not an object literal shape — outside the carrier idiom`);
  } else {
    literal = typeNode as import("ts-morph").TypeLiteralNode;
  }
  if (extraMembers.length === 0) extraMembers = [...literal.getMembers()];
  // round-15 wave-G inc-7 wide-carrier doctrine (the options-algebra closure,
  // TIC ledger 2026-12-29): the reference runtime contract for write options
  // is the OPEN BAG — proven by the five `(options as AuditableWriteOptions)
  // .actor` as-cast sites re-reading the same object (repository.ts:562,2168,
  // 3488,3937,4102) and by consumer literals with arbitrary member
  // combinations (write-once-freeze.test.ts:212 `{actor, matchBy}` — no
  // single-inheritance hierarchy can model those). The honest mirror is ONE
  // wide carrier: WriteOptions gains the measured algebra delta members
  // resolved from the REAL sibling declarations in the same module (never
  // hand-written types). Every injected member is OPTIONAL in the wide bag —
  // actor's type-level requiredness is compile-time theater in the reference
  // itself: the runtime contract is enforced by assertWriteActor
  // (repository.ts:366-369), mirrored exactly. Bounded: the alias named
  // exactly WriteOptions whose module carries the measured siblings — any
  // other shape falls through untouched.
  const forcedOptional = new Set<string>();
  if (name === "WriteOptions") {
    const sf = alias.getSourceFile();
    const siblingNames = ["AuditableWriteOptions", "MatchByOptions", "UpsertOptions", "BulkOptions"];
    const present = new Set(extraMembers.map((m) => (m as import("ts-morph").PropertySignature).getName?.() ?? ""));
    for (const sibName of siblingNames) {
      const sib = sf.getTypeAlias(sibName);
      const sibNode = sib?.getTypeNode();
      if (!sibNode) continue;
      let sibLiteral: import("ts-morph").TypeLiteralNode | undefined;
      if (sibNode.getKind() === SyntaxKind.TypeLiteral) {
        sibLiteral = sibNode as import("ts-morph").TypeLiteralNode;
      } else if (sibNode.getKind() === SyntaxKind.IntersectionType) {
        sibLiteral = (sibNode as import("ts-morph").IntersectionTypeNode).getTypeNodes()
          .find((p) => p.getKind() === SyntaxKind.TypeLiteral) as import("ts-morph").TypeLiteralNode | undefined;
      }
      if (!sibLiteral) continue;
      for (const sm of sibLiteral.getMembers()) {
        if (sm.getKind() !== SyntaxKind.PropertySignature) continue;
        const smName = (sm as import("ts-morph").PropertySignature).getName();
        if (present.has(smName)) continue;
        present.add(smName);
        extraMembers.push(sm);
        forcedOptional.add(smName);
      }
    }
  }
  const lines: string[] = [];
  const jsdoc = alias.getJsDocs()[0]?.getDescription().trim();
  if (jsdoc) {
    lines.push("/// <summary>");
    for (const l of jsdoc.split("\n")) {
      const clean = l.trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      if (clean) lines.push(`/// ${clean}`);
    }
    lines.push("/// </summary>");
  } else {
    lines.push(`/// <summary>Carrier converted from the reference type alias ${name}.</summary>`);
  }
  const typeParams = alias.getTypeParameters().map((tp) => tp.getName());
  const genericSuffix = typeParams.length > 0 ? `<${typeParams.join(", ")}>` : "";
  const constrained = alias.getTypeParameters().filter((tp) => { const c = tp.getConstraint()?.getText(); return c !== undefined && c.trim() === "object"; }).map((tp) => tp.getName());
  lines.push(`public sealed class ${name}${genericSuffix}${constrained.map((n) => ` where ${n} : notnull`).join("")}\n{\n`);

  for (const memberItem of extraMembers) {
    if (memberItem.getKind() !== SyntaxKind.PropertySignature) {
      throw new Error(`type alias ${name} member kind ${memberItem.getKindName()} outside the carrier shape`);
    }
    const prop = memberItem as import("ts-morph").PropertySignature;
    const propName = prop.getName();
    const fieldName = propName; // verbatim — carrier data members never rename (D-CS5)
    const typeText = prop.getTypeNode()?.getText() ?? "unknown";
    const optional = prop.hasQuestionToken() || forcedOptional.has(propName);
    const mapped = memberMapper(typeText, optional);
    const needsNullForgiving = !optional && isReferenceMapped(mapped) && !mapped.endsWith("?");
    // bare type-parameter fields (the carrier's own generics) — null is not a
    // universally valid zero (the compile gate CS0403-verified: the parameter
    // could instantiate as a value type); default! carries the same
    // object-initializer-population semantics type-correctly.
    const zeroInit = typeParams.includes(mapped) ? " = default!;" : needsNullForgiving ? " = null!;" : ";";
    lines.push(`    /// <summary>Wire field ${propName}.</summary>\n`);
    lines.push(`    public ${mapped} ${csIdent(fieldName)}${zeroInit}\n`);
  }
  lines.push("}\n");
  return lines.join("\n");
}


/**
 * round-15 wave-G increment-4 — inline-intersection signature carrier.
 * The reference write-path signatures carry INLINE intersections of object-
 * shaped aliases (`(WriteOptions | AuditableWriteOptions) &
 * MatchByOptions<TEntity>`) — no alias declaration exists to convert, so the
 * carrier synthesizes here from the resolved member declarations. The
 * flattening is lossless by construction (intersection of flat field sets IS
 * the union of the fields — TypeScript rejects conflicting members at the
 * type level, so no override semantics exist to mirror). Naming is the
 * deterministic concatenation the shared analysis produces — never improvised.
 * Member types map through the SAME mapper as the alias carriers — the keyof
 * one-or-many union erases to object? by the ratified evaporation rule
 * (mapDalMemberType: the union admits runtime discrimination only, exactly
 * like the reference typeof normalization).
 */
export function convertInlineIntersectionCarrier(
  carrierName: string,
  memberDecls: readonly (import("ts-morph").TypeAliasDeclaration | import("ts-morph").InterfaceDeclaration)[],
  memberMapper: (typeText: string, optional: boolean) => string = mapPublicMemberType,
): string {
  // merge fields in member order; name collisions collapse to the later
  // member (unreachable in the bounded family — intersections with genuinely
  // conflicting fields are type errors in the reference itself).
  const fields = new Map<string, { readonly typeText: string; readonly optional: boolean }>();
  for (const decl of memberDecls) {
    if (decl.getKind() === SyntaxKind.TypeAliasDeclaration) {
      const aliased = (decl as import("ts-morph").TypeAliasDeclaration).getTypeNode();
      if (!aliased || aliased.getKind() !== SyntaxKind.TypeLiteral) {
        throw new Error(`inline-intersection member ${decl.getSymbol()?.getName()} is not an object-literal alias — outside the bounded shape`);
      }
      for (const m of (aliased as import("ts-morph").TypeLiteralNode).getMembers()) {
        if (m.getKind() !== SyntaxKind.PropertySignature) continue;
        const prop = m as import("ts-morph").PropertySignature;
        fields.set(prop.getName(), { typeText: prop.getTypeNode()?.getText() ?? "unknown", optional: prop.hasQuestionToken() });
      }
    } else {
      for (const prop of (decl as import("ts-morph").InterfaceDeclaration).getProperties()) {
        fields.set(prop.getName(), { typeText: prop.getTypeNode()?.getText() ?? "unknown", optional: prop.hasQuestionToken() });
      }
    }
  }
  const lines: string[] = [];
  lines.push(`/// <summary>Flattened carrier of the reference inline intersection — the write-path options signature family (round-15 wave-G inc-4).</summary>`);
  lines.push(`public sealed class ${carrierName}\n{\n`);
  for (const [propName, info] of fields) {
    const mapped = memberMapper(info.typeText, info.optional);
    const needsNullForgiving = !info.optional && isReferenceMapped(mapped) && !mapped.endsWith("?");
    const zeroInit = needsNullForgiving ? " = null!;" : ";";
    lines.push(`    /// <summary>Wire field ${propName}.</summary>\n`);
    lines.push(`    public ${mapped} ${csIdent(propName)}${zeroInit}\n`);
  }
  lines.push("}\n");
  return lines.join("\n");
}

/**
 * Discriminated-union flattened carrier — closed unions of object-literal
 * cases (the FilterExpr/SortingExpr/FieldProjector family). DESIGN LEDGERED:
 * the runtime truth in the reference is a plain object with a tag — TS union
 * narrowing is compile-time theater over runtime tag checks; python's green
 * oracle port mirrors the same shapes as flat tag-first tuples. The flattened
 * carrier is the behaviorally exact mirror: every case field becomes a
 * nullable member (absent-in-case IS the runtime truth), the kind
 * discriminator stays a plain string field, construction converts verbatim.
 * Cost measured in coverage: compile-time case precision — regeneration is
 * cheap if the sealed-record direction is ever preferred (§6.4 tension,
 * surfaced to the user).
 * Fields typed differently across cases flatten to object? — the honest
 * common representation; kind-directed consumption casts are consumption-side
 * machinery (the query-builder conversion batch).
 * Bounded: cases are TypeLiterals, or same-module type references whose
 * target is itself an object-literal alias (members inlined, generic args
 * stripped — GroupByOperand's FieldRef case). Anything else loud.
 */
export interface UnionMemberMerge { types: Set<string>; inCases: number; question: boolean }
export interface UnionAnalysis {
  readonly merged: Map<string, UnionMemberMerge>;
  readonly order: readonly string[];
  readonly caseCount: number;
}

/** the union-case member merge — the single analysis feeding BOTH the carrier
 *  emission AND the round-7 nullability registry (never two tables: the same
 *  merge decides what the carrier carries and what the extraction asserts). */
export function analyzeUnionMembers(alias: import("ts-morph").TypeAliasDeclaration): UnionAnalysis {
  const name = alias.getName();
  const typeNode = alias.getTypeNode();
  if (!typeNode || typeNode.getKind() !== SyntaxKind.UnionType) {
    throw new Error(`union carrier ${name} is not a union type`);
  }
  const cases = (typeNode as import("ts-morph").UnionTypeNode).getTypeNodes();
  const merged = new Map<string, UnionMemberMerge>();
  const order: string[] = [];
  let caseCount = 0;
  for (const c of cases) {
    let members: readonly import("ts-morph").TypeElementTypes[] = [];
    let substitution: Map<string, string> | undefined;
    if (c.getKind() === SyntaxKind.TypeLiteral) {
      members = (c as import("ts-morph").TypeLiteralNode).getMembers();
    } else if (c.getKind() === SyntaxKind.TypeReference) {
      const caseText = c.getText();
      const refText = caseText.replace(/<[^>]*>$/, "").trim();
      const sibling = alias.getSourceFile().getTypeAlias(refText);
      const siblingNode = sibling?.getTypeNode();
      if (!siblingNode || siblingNode.getKind() !== SyntaxKind.TypeLiteral) {
        throw new Error(`union carrier ${name} case reference '${refText}' is not an object-literal sibling alias`);
      }
      members = (siblingNode as import("ts-morph").TypeLiteralNode).getMembers();
      // generic-argument substitution — the inlined members speak the sibling's
      // type parameters (FieldRef's K) which mean nothing inside the flattened
      // non-generic carrier. The case reference carries the actual arguments
      // (FieldRef<any, any>): substitute positionally, exact whole-text matches
      // only — compound positions (K[] et al.) never occur in the converted
      // family and stay loud through the member mapper's object? fallback.
      const argsMatch = caseText.match(/<([^>]*)>$/);
      if (argsMatch && sibling) {
        const caseArgs = argsMatch[1]!.split(",").map((a) => a.trim());
        const sibParams = sibling.getTypeParameters().map((tp) => tp.getName());
        substitution = new Map();
        for (let si = 0; si < sibParams.length; si++) {
          if (caseArgs[si] !== undefined) {
            let arg = caseArgs[si]!;
            // round-15 W-F increment-9 — string-constraint fill at substitution
            // time: an evaporated argument (`any`/`unknown`) in a position whose
            // constraint is string-ish fills `string` exactly, never object? —
            // keys are always strings at runtime in this codebase (the ratified
            // PropertyKey collapse, same doctrine as the W-F generic-carrier
            // positions registry). Measured: GroupByOperand inlines the
            // FieldRef<any, any> case and `key` flattened to object? while the
            // K constraint (`keyof TEntity & string`) guarantees string-ness —
            // QueryBuilder.cs:805 CS1503 census. The constraint is a static
            // fact of the sibling declaration — type-directed, never a guess.
            if (arg === "any" || arg === "unknown") {
              const cnode = sibling.getTypeParameters()[si]?.getConstraint();
              const stringish = cnode !== undefined && (
                cnode.getKind() === SyntaxKind.StringKeyword
                || (cnode.getKind() === SyntaxKind.IntersectionType
                  && (cnode as import("ts-morph").IntersectionTypeNode).getTypeNodes().some((cn) => cn.getKind() === SyntaxKind.StringKeyword))
              );
              if (stringish) arg = "string";
            }
            substitution.set(sibParams[si]!, arg);
          }
        }
      }
    } else {
      throw new Error(`union carrier ${name} case kind ${c.getKindName()} outside the bounded shape (literal or sibling-carrier reference)`);
    }
    caseCount++;
    for (const m of members) {
      if (m.getKind() !== SyntaxKind.PropertySignature) {
        throw new Error(`union carrier ${name} member kind ${m.getKindName()} outside the carrier shape`);
      }
      const prop = m as import("ts-morph").PropertySignature;
      const pn = prop.getName();
      let tt = (prop.getTypeNode()?.getText() ?? "unknown").replace(/\/\*\*[^]*?\*\//g, " ").replace(/\s+/g, " ").trim();
      // sibling-carrier generic substitution — exact whole-text matches only:
      // the member type IS the type parameter in the converted family (K key).
      if (substitution !== undefined && substitution.has(tt)) tt = substitution.get(tt)!;
      const cur = merged.get(pn);
      if (cur) {
        cur.types.add(tt);
        cur.inCases++;
        cur.question = cur.question || prop.hasQuestionToken();
      } else {
        merged.set(pn, { types: new Set([tt]), inCases: 1, question: prop.hasQuestionToken() });
        order.push(pn);
      }
    }
  }
  return { merged, order, caseCount };
}

export function convertUnionFlattenedCarrier(
  alias: import("ts-morph").TypeAliasDeclaration,
  memberMapper: (typeText: string, optional: boolean) => string = mapPublicMemberType,
): string {
  const name = alias.getName();
  const { merged, order, caseCount } = analyzeUnionMembers(alias);
  const lines: string[] = [];
  const jsdoc = alias.getJsDocs()[0]?.getDescription().trim();
  if (jsdoc) {
    lines.push("/// <summary>");
    for (const l of jsdoc.split("\n")) {
      const clean = l.trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      if (clean) lines.push(`/// ${clean}`);
    }
    lines.push("/// </summary>");
  } else {
    lines.push(`/// <summary>Flattened discriminated-union carrier converted from the reference type alias ${name} — every case field nullable, kind tag verbatim (behaviorally exact mirror of the runtime object shape).</summary>`);
  }
  const typeParams = alias.getTypeParameters().map((tp) => tp.getName());
  const genericSuffix = typeParams.length > 0 ? `<${typeParams.join(", ")}>` : "";
  lines.push(`public sealed class ${name}${genericSuffix}\n{\n`);
  for (const pn of order) {
    const info = merged.get(pn)!;
    // type resolution: single distinct type keeps it; conflicting types across
    // cases flatten to object? — the honest common representation. kind tags
    // are string-literal types per case — the literal union widens to string.
    const distinctTypes = [...info.types];
    let mapped: string;
    if (distinctTypes.length === 1) {
      const tt = distinctTypes[0]!;
      mapped = /^".*"$/.test(tt) ? "string" : memberMapper(tt, true).replace(/\?$/, "");
    } else if (distinctTypes.every((tt) => /^".*"$/.test(tt) || isStringUnionAlias(tt))) {
      // differing string literals across cases (the kind discriminator) — or
      // distinct string-literal-union ALIASES whose members are all strings at
      // runtime (the date-token/time-token family — round-5 M4): the value is
      // a string in every case either way — widen, never flatten to object.
      mapped = "string";
    } else {
      // divergent-case flatten — nullability-NEUTRAL base (wave-2v): the `?`
      // belongs to the nullability decision below, never hardcoded here — a
      // field present in every case and never null-valued is non-nullable
      // object in the exact mirror of the reference union nullability
      // (SequenceDirective.seq measured: three cases, zero null members).
      mapped = "object";
    }
    // nullability mirrors the runtime truth exactly: a field present in EVERY
    // case and never optional always carries a value at runtime (whichever case
    // the object is) — non-nullable. Absent-in-some-case or question-optional →
    // nullable. Type divergence across cases affects the TYPE mapping (widen/
    // flatten), never nullability — the widened kind tag is a genuine string in
    // every case.
    // null-valued members carry nullability too (wave-2v): a case typing the
    // field `X | null` or `X | undefined` means a PRESENT field can still hold
    // the null value at runtime — the presence analysis alone never sees it.
    const nullValued = distinctTypes.some((tt) => /\bnull\b|\bundefined\b/.test(tt));
    const nullable = info.question || info.inCases < caseCount || nullValued;
    const finalType = nullable && !mapped.endsWith("?") && mapped !== "object?" ? mapped + "?" : mapped;
    // wire-carrier honesty: non-nullable reference fields get = null! — the
    // same idiom as the interface carriers (object-literal construction
    // populates always; the reference never enforces population either).
    const needsNullForgiving = !nullable && isReferenceMapped(finalType) && !finalType.endsWith("?");
    lines.push(`    /// <summary>Union case field ${pn}.</summary>\n`);
    lines.push(`    public ${finalType} ${csIdent(pn)}${needsNullForgiving ? " = null!;" : ";"}\n`);
  }
  lines.push("}\n");
  return lines.join("\n");
}

/**
 * Internal-machinery member mapper (dal types module — NOT wire carriers):
 * `number` narrows to int per the T2 internal precedent, verbatim cross-module
 * type names resolve by name (compile-deferred while the web lands), keyof
 * positions evaporate to string (compile-time-only even in TS — behaviorally
 * lossless), string-literal union aliases map to string (literals verbatim at
 * use sites — behavioral mirror exact), multi-unions object-type with the
 * coverage detail carrying the honesty note.
 */
export function mapDalMemberType(typeText: string, optional: boolean): string {
  const t = typeText.replace(/\/\*\*[^]*?\*\//g, " ").replace(/\s+/g, " ").replace(/;\s*\}/g, " }").trim();
  const opt = (x: string) => (optional && !x.endsWith("?") && x !== "object?" ? x + "?" : x);
  // transparent-alias mirrors apply in member positions exactly like in
  // standalone type positions — the alias is compile-time-only regardless
  // of where it appears (the round-15 W-B SequencePattern family: the
  // cross-assembly qualified owner reaches carrier members through the
  // same registry, never a parallel table).
  const dm = aliasedTypeMirror(t);
  if (dm !== undefined) return opt(dm);
  // inline string-literal unions — same collapse as the registered-alias
  // family: the member position carries string exactly (the ext-json Scope
  // discriminator shape measured in the round-15 W-A census).
  if (/^"[^"]*"(\s*\|\s*"[^"]*")+$/.test(t)) return opt("string");
  // JS Set iteration order is contractual — OrderedSet everywhere (the
  // primitive interface mapper carried this case; the internal-interface
  // carrier consolidation round-15 W-A generalizes it here).
  if (t === "Set<string>") return opt("OrderedSet<string>");
  switch (t) {
    case "string": return opt("string");
    case "number": return opt("int");
    // round-16 CS-W67 inc-3 — nullable numerics in member positions mirror
    // long? exactly like every other channel (the ratified epoch-ms doctrine
    // of convert-stmt typeNodeToCs: value payloads never index machinery,
    // uniform widening needs zero flow analysis). The member channel bypassed
    // the doctrine through the generalized oracle (number → double there):
    // same annotation `number | null`, two mirrors — the BulkBeginFrame.
    // deadline incoherence measured in the probe (double? => long? x22).
    case "number | null": return "long?";
    case "number | undefined": return "long?";
    case "number | null | undefined": return "long?";
    case "boolean": return opt("bool");
    case "unknown": return "object?";
    case "unknown[]": return opt("global::System.Collections.Generic.List<object?>");
    case "any": return "object?";
    case "bigint": return opt("global::System.Numerics.BigInteger");
    case "Date": return opt("global::System.DateTimeOffset");
    case "PropertyKey": return "string"; // SQL-named collapse — same ratified rule as the transpile table
    case "EntityEventsConfig": return "object?"; // false | frame mixed union — manifest-excluded compile-time-only type; positions collapse (batch-11 ratification, transpile table twin)
    case "EntityClass": return opt("global::System.Type");
    case "Function": return opt("global::System.Type");
    case "string | symbol": return opt("string");
    case "string[]": case "readonly string[]": case "ReadonlyArray<string>":
      return opt("global::System.Collections.Generic.List<string>");
    // string-literal union aliases + string enum — type positions are string;
    // the literals/const-members at use sites convert verbatim (D-W5 mirror).
    case "WithDeletedRecords": case "OnConflictMode": case "VectorDistanceOp": case "AuditAction": case "SqlOperator": case "SqlSortDirection": case "SqlJoinType": case "SqlExpressionOperand":
    case "IndexMethod": case "ForeignKeyAction": case "ColumnDefault": case "PgColumnType":
    case "AuditableFieldType": case "DeletableFieldType": case "CloneFieldType": case "SynchronizableFieldType":
      return opt("string");
    case "JsType": return opt("object");
    case "TEntity": return "TEntity";
    case "TEntity[]": return opt("global::System.Collections.Generic.List<TEntity>");
    default: break;
  }
  // keyof evaporation — a key-name is a string at runtime, the keyof
  // constraint is compile-time-only even in the reference.
  if (/keyof\s+\w+\s*&\s*string/.test(t)) {
    if (t.includes("[]") || t.startsWith("ReadonlyArray") || t.includes("|")) {
      // `(keyof T & string)[]` or the one-or-many union — array positions
      // become string lists; the union itself collapses to object below.
      if (t === `(keyof TEntity & string)[]`) return opt("global::System.Collections.Generic.List<string>");
      return "object?"; // one-or-many union — behavioral mirror exact, precision loss coverage-noted
    }
    return opt("string");
  }
  // import-type references strip to the bare name — same normalizeTypeShape
  // precedent as the wire carriers (MG1).
  const importStripped = t.replace(/^import\("[^"]*"\)\./, "");
  // import-qualified collapse — the strip must not resurrect the excluded
  // compile-time-only type as a verbatim reference (no such carrier exists
  // in the mirror world — the batch-11 exclusion ratification).
  if (importStripped === "EntityEventsConfig") return "object?";
  // union-element arrays — `(string | IndexSpecColumn)[]`: the element
  // collapses to object? exactly like every union position (the ratified
  // collapse doctrine) but the COLLECTION shape is never part of the
  // collapse — iteration/.map/.length are the reference semantics the
  // bodies use. Twin rule of the transpile-table entry — same doctrine,
  // member-narrowing context.
  if (importStripped.endsWith("[]")) {
    const elem = importStripped.slice(0, -2).trim();
    if (elem.startsWith("(") && elem.endsWith(")") && elem.includes(" | ")) {
      return opt("global::System.Collections.Generic.List<object?>");
    }
  }
  // the generalized oracle precedes the verbatim passthrough — union
  // aliases, transparent type mirrors, Required/Partial compositions all
  // resolve through the SAME registry chain the generalized table consults
  // (never two tables): a member typed SequenceReviveUnit is a string, one
  // typed by a transparent alias carries the expansion mirror — verbatim
  // emission of those names is a type that does not exist (the round-4
  // frame-carrier census family).
  {
    const generalizedHit = mapType(t);
    if (generalizedHit !== null && generalizedHit !== t) return opt(generalizedHit);
  }
  if (/^[A-Z]\w*$/.test(importStripped)) return opt(importStripped);
  // Omit<X, keys> — compile-time-only field subtraction with zero runtime
  // presence: the runtime shape is identical to X (the omitted fields are
  // simply never populated — the draft-envelope idiom). The mirror is X
  // itself; compile-time precision loss coverage-noted. MUST precede the
  // generic-application branch — Omit is an uppercase-led generic head too.
  {
    const omitMatch = importStripped.match(/^Omit<([A-Z]\w*),\s*.+>$/);
    if (omitMatch) return opt(mapDalMemberType(omitMatch[1]!, false).replace(/\?$/, ""));
  }
  // Array<T> generic-head spelling in member position — same recursion
  // doctrine as Record (round-15 wave-G inc-7: the ColumnState entries/
  // pendingWrites carriers in ram-index — `Array<{ uuid; value }>`). The
  // element resolves recursive through this same table: frame shapes hit
  // the curated registry, unknown/any collapse object?. The nullable suffix
  // strips inside the generic argument — nullability is the LIST member's
  // own property, never the element annotation's accident.
  if (importStripped.startsWith("Array<") && importStripped.endsWith(">")) {
    const arrInner = importStripped.slice("Array<".length, -1).trim();
    // the element nullability is the INNER mapping's own truth — unknown
    // elements carry object? exactly (JS arrays admit null members), frame
    // elements never do. Never stripped.
    const arrMapped = mapDalMemberType(arrInner, false);
    return opt(`global::System.Collections.Generic.List<${arrMapped}>`);
  }
  // Record<K, V> recursion — MUST precede the generic-application branch:
  // Record is an uppercase-led generic head too, and verbatim re-emission is
  // a type that does not exist in the mirror world (the batch-11 census
  // leak). Depth-aware top-level comma — nested generic arguments carry
  // commas of their own. The recursion reproduces every previously curated
  // output exactly: unknown/any values → object?, nullable inners keep
  // their nullability, frame shapes resolve to their carriers.
  if (importStripped.startsWith("Record<") && importStripped.endsWith(">")) {
    const innerArgs = importStripped.slice("Record<".length, -1);
    let depth = 0; let commaAt = -1;
    for (let ci = 0; ci < innerArgs.length; ci++) {
      const ch = innerArgs[ci];
      if (ch === "<") depth++;
      else if (ch === ">") depth--;
      else if (ch === "," && depth === 0) { commaAt = ci; break; }
    }
    if (commaAt > 0) {
      const k = mapDalMemberType(innerArgs.slice(0, commaAt).trim(), false).replace(/\?$/, "");
      // value nullability mirrors the reference exactly — TS Record values
      // are non-null when V is non-null, and the mirror must not widen:
      // the missing-key tolerance lives in the READ path (MapGetOrNull
      // returns V? regardless), never in the stored-value type. The
      // historical forced-true widened every value nullable — a pure
      // precision loss that turned the batch-12 meta construction into
      // generic-nullability mismatches (CS8619) and phantom dereference
      // errors (CS8602) at every enumeration. Nullable inners keep their
      // own nullability through the recursion; non-null inners stay exact.
      const v = mapDalMemberType(innerArgs.slice(commaAt + 1).trim(), false);
      return opt(`global::System.Collections.Generic.Dictionary<${k}, ${v}>`);
    }
  }
  // Set<K> member positions — OrderedSet<K> insertion-ordered mirror.
  if (importStripped.startsWith("Set<") || importStripped.startsWith("ReadonlySet<")) {
    const sinner = importStripped.slice(importStripped.indexOf("<") + 1, -1).trim();
    const sv = sinner === "PropertyKey" ? "string" : mapDalMemberType(sinner, false).replace(/\?$/, "");
    return opt(`OrderedSet<${sv}>`);
  }
  // Map<K, V> member positions — recursive depth-aware fold: the verbatim
  // gapp branch below would emit the TS container name as-is (no such C#
  // type); the dictionary mirror is the exact collection contract.
  if (importStripped.startsWith("Map<") || importStripped.startsWith("WeakMap<") || importStripped.startsWith("ReadonlyMap<")) {
    const innerArgs = importStripped.slice(importStripped.indexOf("<") + 1, -1);
    let mdepth = 0; let mcommaAt = -1;
    for (let ci = 0; ci < innerArgs.length; ci++) {
      const ch = innerArgs[ci];
      if (ch === "<") mdepth++;
      else if (ch === ">") mdepth--;
      else if (ch === "," && mdepth === 0) { mcommaAt = ci; break; }
    }
    if (mcommaAt > 0) {
      const k = mapDalMemberType(innerArgs.slice(0, mcommaAt).trim(), false).replace(/\?$/, "");
      const v = mapDalMemberType(innerArgs.slice(mcommaAt + 1).trim(), false).replace(/\?$/, "");
      return opt(`global::System.Collections.Generic.Dictionary<${k}, ${v}>`);
    }
  }
  // generic applications on cross-module names — verbatim name, args recursive.
  const gapp = importStripped.match(/^([A-Z]\w*)<(.+)>$/);
  if (gapp) {
    const args = (gapp[2] ?? "").split(",").map((a) => {
      const inner = a.trim();
      if (inner === "any" || inner === "unknown") return "object?";
      return mapDalMemberType(inner, true).replace(/\?$/, "");
    });
    return opt(`${gapp[1]}<${args.join(", ")}>`);
  }
  // nullable single unions — `X | null` over reference shapes.
  if (t.endsWith(" | null") && !t.slice(0, -7).includes(" | ")) {
    return mapDalMemberType(t.slice(0, -7).trim(), true);
  }
  if (t === "bigint | null") return "global::System.Numerics.BigInteger?";
  if (t === "Date | null") return "global::System.DateTimeOffset?";
  // curated mega-frames — exact-shape registry keys (probe-exact). Matches
  // MUST precede the union collapse: frame shapes carry inline literal unions.
  if (t === COLUMN_META_SHAPE) return opt("EntityPersistenceColumnMeta");
  if (t === "{ sqlName: string; order: number; sort?: \"asc\" | \"desc\"; nulls?: \"first\" | \"last\" }") return opt("IndexGroupColFrame");
  if (t === "{ cols: { sqlName: string; order: number; sort?: \"asc\" | \"desc\"; nulls?: \"first\" | \"last\" }[]; using: IndexMethod; opclass?: string; where?: string; with?: Record<string, string | number> }") return opt("IndexGroupFrame");
  if (t === "{ sqlName: string; sort?: \"asc\" | \"desc\"; nulls?: \"first\" | \"last\" }") return opt("IndexSpecColFrame");
  if (t === "{ ownerTable: string; parentField: string }") return opt("ReasonVocabularyOfFrame");
  if (t === "{ propertyKey: string; sqlName: string; expr: string; pgType?: string; nullable?: boolean }") return opt("CalculatedMetaFrame");
  if (t === "{ column: string; interval: string; keepTable: boolean; premake?: number }") return opt("PartitionDeclFrame");
  if (t === "{ column: string; duration: string }") return opt("RetentionDeclFrame");
  if (t === "{ parentTable: string; parentSchema: string; refColumn: string; parentRefColumn: string }") return opt("PartitionChildOfDeclFrame");
  if (t === "{ name: string; columns: string[]; using: IndexMethod; opclass?: string; where?: string; sort?: (\"asc\" | \"desc\")[]; nulls?: (\"first\" | \"last\")[]; with?: Record<string, string | number>; expressions?: string[]; isUnique?: boolean }") return opt("IndexDeclFrame");
  if (t === "{ column: string; refSchema: string; refTable: string; refColumn: string; onDelete: ForeignKeyAction; onUpdate: ForeignKeyAction; name: string }") return opt("ForeignKeyDeclFrame");
  if (t === "{ name: string; order: number }") return opt("UniqueMembershipFrame");
  if (t === "{ duration: string }") return opt("RetentionOptsFrame");
  if (t === "{ target: () => EntityClass; opts: ForeignKeyOptions }") return opt("ForeignKeyRegistrationFrame");
  // dynamic frame-registry lookup (round-15 W-D) — nested inline object
  // shapes materialize as their own carriers exactly like the signature-
  // position family (the SelectQueryInput.vectorOrder/lexical census: members
  // of converted type-alias literals whose shapes fell to object? and forced
  // the tree-probe cast at every access — CS0030/CS1061 cascade). The text
  // is already whitespace/comment-normalized at function entry identically
  // to the registry keys — the lookup is the SAME registry the construction
  // sites consult, never a parallel table. MUST precede the union collapse:
  // frame shapes carry inline literal unions (op: "<=>" | …) that would
  // otherwise hit the `" | "` fallthrough first.
  if (t.startsWith("{")) {
    const dynFrame = frameShapeCarrier(t);
    if (dynFrame !== undefined) return opt(dynFrame.carrierName);
  }
  // Record<string, frame> recursion — the indexed-access-resolved columns
  // meta is the family head: typed dictionaries, never object? collapse.
  if (t.startsWith("Record<string, {") && t.endsWith("}>")) {
    const innerFrame = mapDalMemberType(t.slice("Record<string, ".length, -2), true).replace(/\?$/, "");
    return opt(`global::System.Collections.Generic.Dictionary<string, ${innerFrame}>`);
  }
  // frame arrays — `{shape}[]` — the suffix sits outside the braces; the
  // space-guarded array branch below cannot see them (frames have spaces).
  if (t.endsWith("}[]")) {
    const innerFrame2 = mapDalMemberType(t.slice(0, -2), true).replace(/\?$/, "");
    return opt(`global::System.Collections.Generic.List<${innerFrame2}>`);
  }
  // multi-unions of value shapes (bigint|string ids, Date|DalNow sentinel
  // union) — object-typed: the runtime values flow through untouched (exact
  // behavioral mirror); the compile-time precision loss is coverage-noted.
  // inline string-literal unions — `"asc" | "desc"` (optionally parenthesized)
  // are string at runtime exactly; the exhaustiveness precision loss is
  // compile-time-only even in the reference. MUST precede the object collapse.
  {
    const stripped = t.replace(/^\((.+)\)$/, "$1");
    const parts = stripped.split(" | ");
    if (parts.length > 1 && parts.every((p) => /^"[^"]*"$/.test(p.trim()))) return opt("string");
  }
  if (t.includes(" | ")) return "object?";
  if (t === "Record<string, string | null>") return "global::System.Collections.Generic.Dictionary<string, string?>";
  if (t.startsWith("Record<string,")) return "global::System.Collections.Generic.Dictionary<string, object?>";
  // array recursion over mapped inners.
  if (t.endsWith("[]") && !t.slice(0, -2).includes(" ")) {
    const inner = mapDalMemberType(t.slice(0, -2), true).replace(/\?$/, "");
    return opt(`global::System.Collections.Generic.List<${inner}>`);
  }
  if (t.startsWith("ReadonlyArray<") || t.startsWith("readonly ")) {
    const inner = t.startsWith("readonly ") ? t.slice(9, -2) : t.slice(14, -1);
    return opt(`global::System.Collections.Generic.List<${mapDalMemberType(inner.trim(), true).replace(/\?$/, "")}>`);
  }
  // anything else — inline frames and exotic shapes stay loud by falling to
  // object with the coverage detail, never silently precise.
  return "object?";
}

/**
 * String-valued enums convert as static const-string classes — the values
 * ARE strings at runtime (audit action written to the audit row verbatim),
 * member accesses (`AuditAction.INSERT`) and comparisons convert verbatim,
 * zero behavioral divergence. Numeric enums stay loud — no mirror analysis
 * ratified for them.
 */
export function convertStringEnum(enumDecl: import("ts-morph").EnumDeclaration): string {
  const name = enumDecl.getName();
  const lines: string[] = [];
  lines.push(`/// <summary>String-valued enum converted from the reference — static const string members, verbatim values.</summary>`);
  lines.push(`public static class ${name}\n{\n`);
  for (const member of enumDecl.getMembers()) {
    const value = member.getValue();
    if (typeof value !== "string") {
      throw new Error(`enum ${name} member ${member.getName()} is not string-valued — outside the const-class idiom`);
    }
    lines.push(`    /// <summary>Enum member ${member.getName()} — verbatim string value.</summary>`);
    lines.push(`    public const string ${member.getName()} = "${value}";\n`);
  }
  lines.push("}\n");
  return lines.join("\n");
}

/**
 * Behavioral port interfaces (AuditPort/LoggerPort shape — method-only) emit
 * as C# interfaces verbatim: reference member names never rename (D-CS5),
 * variadic `...args` mirrors to `params object?[]`, Promise<void> → Task.
 */
/** ONE TABLE — the port method signature mapping, shared verbatim between the
 *  interface declaration emission (convertPortInterface) and the behavioral
 *  object-literal implementation synthesis (wave-2n M2): the implementation
 *  member must match the interface member byte-exact, never a second
 *  interpretation of the same reference shape. */
export function portMethodSignature(method: import("ts-morph").MethodSignature): { readonly csReturn: string; readonly parts: string[] } {
  const returnText = method.getReturnTypeNode()?.getText() ?? "void";
  let csReturn: string;
  if (returnText === "Promise<void>") csReturn = "global::System.Threading.Tasks.Task";
  else if (/^Promise<.+>$/.test(returnText)) {
    const inner = returnText.slice(8, -1);
    csReturn = `global::System.Threading.Tasks.Task<${mapDalMemberType(inner, true).replace(/\?$/, "")}>`;
  } else if (returnText === "void") csReturn = "void";
  else csReturn = mapDalMemberType(returnText, true).replace(/\?$/, "");
  const parts: string[] = [];
  for (const param of method.getParameters()) {
    const pname = param.getName();
    const escaped = /^params$|^ref$|^out$|^in$|^event$/.test(pname) ? `@${pname}` : pname;
    const ptype = param.getTypeNode()?.getText() ?? "unknown";
    if (param.getDotDotDotToken() !== undefined) {
      parts.push(`params object?[] ${escaped}`);
    } else {
      const mapped = mapDalMemberType(ptype, param.hasQuestionToken());
      parts.push(`${mapped} ${escaped}`);
    }
  }
  return { csReturn, parts };
}

export function convertPortInterface(iface: import("ts-morph").InterfaceDeclaration): string {
  const name = iface.getName();
  const lines: string[] = [];
  lines.push(`/// <summary>Port interface converted from the reference — verbatim member names, behavioral contract.</summary>`);
  lines.push(`public interface ${name}\n{\n`);
  for (const memberItem of iface.getMembers()) {
    if (memberItem.getKind() !== SyntaxKind.MethodSignature) {
      throw new Error(`port interface ${name} carries a non-method member — outside the port idiom`);
    }
    const method = memberItem as import("ts-morph").MethodSignature;
    const sig = portMethodSignature(method);
    const csReturn = sig.csReturn;
    const parts = sig.parts;
    const mJsdoc = method.getJsDocs()[0]?.getDescription().trim();
    if (mJsdoc) {
      lines.push(`    /// <summary>`);
      for (const jl of mJsdoc.split("\n")) {
        const clean = jl.trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        if (clean) lines.push(`    /// ${clean}`);
      }
      lines.push(`    /// </summary>`);
    } else {
      lines.push(`    /// <summary>Port member ${method.getName()} — behavioral contract member converted verbatim.</summary>`);
    }
    lines.push(`    ${csReturn} ${method.getName()}(${parts.join(", ")});\n`);
  }
  lines.push("}\n");
  return lines.join("\n");
}

/** Regex exec mirror — scan-gated support: JS re.exec(text) returns null on
 *  no-match; Regex.Match NEVER returns null (it returns an unsuccessful
 *  Match), so the direct map would invert the no-match semantics silently.
 *  Emitted scan-driven, dead support impossible by construction. */
export const REGEX_EXEC_TYPE = `/// <summary>Regex exec mirror — JS exec semantics: null on no-match, never an unsuccessful-Match object (the unsuccessful Match would flow through the reference's null checks as a truthy value, silently inverting every no-match path).</summary>
public static class RegexExec
{
    /// <summary>exec mirror — the match on success, null on no-match exactly like JavaScript.</summary>
    public static global::System.Text.RegularExpressions.Match? Exec(this global::System.Text.RegularExpressions.Regex re, string input)
    {
        var m = re.Match(input);
        return m.Success ? m : null;
    }

    /// <summary>match-indexer mirror — JS match[n] capture-group access. Exact participation semantics: null match, out-of-range index, or a NONPARTICIPATING group yield null (JS undefined — the ?? fall-through trigger); bare Groups[n].Value would yield empty-string for nonparticipating groups and never fall through — the measured silent behavioral lie. A participating empty capture yields empty-string exactly like JS.</summary>
    public static string? MatchGroup(this global::System.Text.RegularExpressions.Match? m, int n)
    {
        if (m is null) return null;
        if (n < 0 || n >= m.Groups.Count) return null;
        var g = m.Groups[n];
        return g.Success ? g.Value : null;
    }
}
`;
