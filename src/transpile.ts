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
import { SyntaxKind } from "ts-morph";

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
}

export interface ModuleConst {
  readonly name: string;
  readonly typeText: string | undefined;
  readonly initializerKind: string;
  /** mutable module state (`let`) — converts to a static backing field,
   *  never a const: the module-state idiom of schema-domain et al. */
  readonly isMutable: boolean;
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
}

export interface ImportInfo {
  readonly moduleSpecifier: string;
  readonly isExternalLibrary: boolean;
  /** Named import symbols — the cross-target resolution input (§6.5). */
  readonly namedImports: readonly string[];
}

export function analyzeModule(sf: SourceFile): ModuleAnalysis {
  const exportedFunctions: FunctionDeclaration[] = [];
  const internalFunctions: FunctionDeclaration[] = [];
  const interfaces: InterfaceDeclaration[] = [];
  const classes: ClassDeclaration[] = [];
  const moduleConsts: ModuleConst[] = [];
  const imports: ImportInfo[] = [];
  const typeAliases: TypeAliasDeclaration[] = [];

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
  for (const ta of sf.getTypeAliases()) {
    // object-shaped exported aliases convert as carriers; anything else is
    // never silently dropped — the coverage gate measures them unresolved.
    if (ta.isExported()) typeAliases.push(ta);
  }
  for (const cls of sf.getClasses()) classes.push(cls);
  for (const vs of sf.getVariableStatements()) {
    for (const decl of vs.getDeclarations()) {
      const init = decl.getInitializer();
      const initText = init?.getText() ?? "";
      const isRegex = init?.getKind() === SyntaxKind.RegularExpressionLiteral;
      moduleConsts.push({
        name: decl.getName(),
        typeText: decl.getTypeNode()?.getText(),
        initializerKind: init?.getKindName() ?? "none",
        isMutable: vs.getDeclarationKind() === "let",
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
      });
    }
  }
  return { exportedFunctions, internalFunctions, interfaces, classes, moduleConsts, imports, typeAliases };
}

// ── naming — deterministic, never improvised per call site ──────────────────

/** C# keywords needing verbatim escaping — deterministic, exhaustive. */
const CS_KEYWORDS = new Set([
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
export function mapType(typeText: string): string | null {
  const t = typeText.replace(/\s+/g, " ").trim();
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
    case "Buffer": return "byte[]";
    case "Record<string, string>": return "global::System.Collections.Generic.Dictionary<string, string>";
    case "Buffer | null": return "byte[]?";
    case "ReadonlySet<string>": case "Set<string>": return "OrderedSet<string>";
    // anonymous frames — curated registry, deterministic-named carriers.
    case "{ tableSchema?: string; tableName?: string }": return "EntitySchemaMeta";
    case "{ entity?: string; schema?: string; allowed?: string[] }": return "SchemaDomainViolationDetails";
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
      // converted-interface types — the public wire-shape class carries the same name.
      if (/^[A-Z]\w+$/.test(t)) return t;
      // single-function types — the resolver/injection port shape.
      const fnMatch = t.match(/^\((\w+): (\w+)\) => (.+)$/);
      if (fnMatch) {
        const pt = mapType(fnMatch[2]!);
        const rt = mapType(fnMatch[3]!.trim());
        if (pt && rt) return `global::System.Func<${pt}, ${rt}>`;
      }
      return null;
  }
}
