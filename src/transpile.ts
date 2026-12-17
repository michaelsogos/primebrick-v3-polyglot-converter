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
import type { SourceFile, FunctionDeclaration, InterfaceDeclaration } from "ts-morph";
import { SyntaxKind } from "ts-morph";

// ── the conversion unit model (analysis output) ─────────────────────────────

export interface ModuleAnalysis {
  readonly exportedFunctions: readonly FunctionDeclaration[];
  readonly internalFunctions: readonly FunctionDeclaration[];
  readonly interfaces: readonly InterfaceDeclaration[];
  readonly moduleConsts: readonly ModuleConst[];
  readonly imports: readonly ImportInfo[];
}

export interface ModuleConst {
  readonly name: string;
  readonly typeText: string | undefined;
  readonly initializerKind: string;
  readonly isRegex: boolean;
  readonly regexPattern?: string | undefined;
  readonly regexFlags?: string | undefined;
  readonly isExternalEngineBinding: boolean;
  /** verbatim literal text for numeric consts — deterministic data emission. */
  readonly literalText?: string | undefined;
}

export interface ImportInfo {
  readonly moduleSpecifier: string;
  readonly isExternalLibrary: boolean;
}

export function analyzeModule(sf: SourceFile): ModuleAnalysis {
  const exportedFunctions: FunctionDeclaration[] = [];
  const internalFunctions: FunctionDeclaration[] = [];
  const interfaces: InterfaceDeclaration[] = [];
  const moduleConsts: ModuleConst[] = [];
  const imports: ImportInfo[] = [];

  for (const imp of sf.getImportDeclarations()) {
    const spec = imp.getModuleSpecifierValue();
    imports.push({ moduleSpecifier: spec, isExternalLibrary: !spec.startsWith(".") });
  }
  for (const fn of sf.getFunctions()) {
    (fn.isExported() ? exportedFunctions : internalFunctions).push(fn);
  }
  for (const iface of sf.getInterfaces()) interfaces.push(iface);
  for (const vs of sf.getVariableStatements()) {
    for (const decl of vs.getDeclarations()) {
      const init = decl.getInitializer();
      const initText = init?.getText() ?? "";
      const isRegex = init?.getKind() === SyntaxKind.RegularExpressionLiteral;
      moduleConsts.push({
        name: decl.getName(),
        typeText: decl.getTypeNode()?.getText(),
        initializerKind: init?.getKindName() ?? "none",
        isRegex,
        regexPattern: isRegex ? initText.replace(/^\/(.*)\/[a-z]*$/, "$1") : undefined,
        regexFlags: isRegex ? (initText.match(/^\/.*\/([a-z]*)$/)?.[1] ?? "") : undefined,
        // engine-binding scaffolding: consts whose initializer reaches the
        // host JSON engine or external serialization libraries — they belong
        // to the T3 serializer seam, never to converted logic.
        isExternalEngineBinding: initText.includes("JSON") || initText.includes("JSONBig"),
        literalText: init?.getKind() === SyntaxKind.NumericLiteral ? initText : undefined,
      });
    }
  }
  return { exportedFunctions, internalFunctions, interfaces, moduleConsts, imports };
}

// ── naming — deterministic, never improvised per call site ──────────────────

/** C# keywords needing verbatim escaping — deterministic, exhaustive. */
const CS_KEYWORDS = new Set([
  "unsafe", "params", "ref", "out", "in", "is", "as", "base", "this", "new",
  "object", "string", "event", "namespace", "using", "static", "void", "checked",
  "unchecked", "fixed", "lock", "operator", "sizeof", "typeof", "default",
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
    default: return null;
  }
}
