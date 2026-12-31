/**
 * convert-module — the conversion orchestrator (§6.3 BODIES stage).
 * Per-function conversion with the declared restructuring idioms:
 *
 *   T2-closures  nested arrow-const closures capturing mutable state →
 *                a state-bearing private class: captured vars become fields,
 *                closures become methods, the tail becomes Run(). Ratified
 *                in §10.4 for the validateStrict tokenizer shape.
 *   T3-fragments conversion-resistant residuals → fragment ledger weave,
 *                keyed by structural hash — deterministic after acceptance,
 *                loud unresolved on invalidation. Never improvised.
 *
 * Honesty contract: ConversionUnsupported anywhere in a function body →
 * the symbol is unresolved; the skeleton seam carries the reason verbatim.
 */
import type { FunctionDeclaration, Statement } from "ts-morph";
import { SyntaxKind } from "ts-morph";
import type { CsStmt } from "./csharp-emit.js";
import { emitStatements } from "./csharp-emit.js";
import { convertStatements } from "./convert-stmt.js";
import { ConversionUnsupported, convertExpr, type ConversionContext, registerParamNumKinds } from "./convert-expr.js";
import { emitExpr } from "./csharp-emit.js";
import { typeNodeToCs } from "./convert-stmt.js";
import { pascal, csIdent, resolveTypeViaChecker, resolveStructuralText, normalizeTypeText } from "./transpile.js";

export interface ConvertedFunction {
  readonly name: string;
  readonly kind: "converted" | "fragment" | "unresolved";
  readonly detail?: string;
  /** Emitted body for exported/internal methods — null when unresolved. */
  readonly body: readonly CsStmt[] | null;
  /** Auxiliary type emissions the conversion required (state classes). */
  readonly auxTypes: readonly string[];
  /** Internal method text for non-exported functions (emitted verbatim). */
  readonly internalMethodText?: string;
}

/** conversion extras — cross-cutting module knowledge threaded into every ctx. */
export interface ConversionExtras {
  readonly importedSymbols?: ReadonlyMap<string, string>;
  readonly interfaceMembers?: ReadonlyMap<string, readonly string[]>;
  readonly genericCarriers?: ReadonlyMap<string, number>;
  /** round-5 identity registries — see ConversionContext docs. */
  readonly unionCaseTypes?: readonly object[];
  readonly frameTypes?: readonly object[];
  readonly frameTypeNames?: ReadonlyMap<object, string>;
  readonly unionCaseOwners?: ReadonlyMap<object, string>;
  /** round-6 numeric narrowing — see ConversionContext docs. */
  readonly numericNarrowing?: boolean;
  readonly moduleConstKinds?: ReadonlyMap<string, import("./convert-expr.js").NumKind>;
  /** round-7 — union-carrier member nullability facts, keyed owner.member —
   *  the SAME merge the carrier emission consumes, never a second table. */
  readonly unionMemberNullable?: ReadonlyMap<string, boolean>;
  readonly unionMemberCollapsed?: ReadonlyMap<string, boolean>;
  readonly dataObjectConsts?: ReadonlySet<string>;
  /** round-15 W-F increment-4 — the module ops-class owner name, threaded
   *  into every ctx for module-level symbol qualification. */
  readonly moduleOpsClass?: string;
}

export function buildCtx(allInternal: ReadonlySet<string>, moduleConsts: ReadonlySet<string>, closureMethods: ReadonlySet<string>, interfaceNames: ReadonlySet<string> = new Set(), extras: ConversionExtras = {}): ConversionContext {
  return { internalFunctions: allInternal, moduleConsts, closureMethods, interfaceNames, scopes: [], renameCounters: new Map(), ...(extras.importedSymbols ? { importedSymbols: extras.importedSymbols } : {}), ...(extras.interfaceMembers ? { interfaceMembers: extras.interfaceMembers } : {}), ...(extras.genericCarriers ? { genericCarriers: extras.genericCarriers } : {}), ...(extras.unionCaseTypes ? { unionCaseTypes: extras.unionCaseTypes } : {}), ...(extras.frameTypes ? { frameTypes: extras.frameTypes } : {}), ...(extras.frameTypeNames ? { frameTypeNames: extras.frameTypeNames } : {}), ...(extras.unionCaseOwners ? { unionCaseOwners: extras.unionCaseOwners } : {}), ...(extras.numericNarrowing ? { numericNarrowing: extras.numericNarrowing } : {}), ...(extras.moduleConstKinds ? { moduleConstKinds: extras.moduleConstKinds } : {}), ...(extras.unionMemberNullable ? { unionMemberNullable: extras.unionMemberNullable } : {}), ...(extras.unionMemberCollapsed ? { unionMemberCollapsed: extras.unionMemberCollapsed } : {}), ...(extras.dataObjectConsts ? { dataObjectConsts: extras.dataObjectConsts } : {}), ...(extras.moduleOpsClass !== undefined ? { moduleOpsClass: extras.moduleOpsClass } : {}) };
}

// ── T2-closures restructuring ───────────────────────────────────────────────

interface ClosureDecl {
  readonly name: string;
  readonly params: readonly { readonly name: string; readonly csType: string }[];
  readonly bodyStatements: readonly Statement[];
  readonly declStatement: Statement;
}

function isClosureVariableStatement(stmt: Statement): boolean {
  if (stmt.getKind() !== SyntaxKind.VariableStatement) return false;
  const vs = stmt as import("ts-morph").VariableStatement;
  const decls = vs.getDeclarations();
  return decls.length > 0 && decls.every((d) => d.getInitializer()?.getKind() === SyntaxKind.ArrowFunction);
}

/**
 * The closure restructuring idiom. Shape contract (loud on deviation):
 * leading variable statements partition into plain decls (→ state fields)
 * and arrow-const decls (→ state methods); the first non-variable statement
 * opens the Run() tail. Params of the outer function become ctor-assigned
 * fields. Methods reference captured state as plain identifiers — instance
 * field resolution makes the conversion transparent, never rewritten.
 */
export function restructureClosures(
  fn: FunctionDeclaration,
  moduleConsts: ReadonlySet<string>,
  allInternal: ReadonlySet<string>,
  interfaceNames: ReadonlySet<string> = new Set(),
  extras: ConversionExtras = {},
): { stateClassText: string; outerBody: readonly CsStmt[] } {
  const body = fn.getBodyOrThrow() as import("ts-morph").Block;
  const stmts = body.getStatements();

  // partition — leading variable statements vs the tail.
  let tailStart = -1;
  for (let idx = 0; idx < stmts.length; idx++) {
    if (stmts[idx]!.getKind() !== SyntaxKind.VariableStatement) { tailStart = idx; break; }
  }
  const leading = tailStart === -1 ? stmts : stmts.slice(0, tailStart);
  const tail = tailStart === -1 ? [] : stmts.slice(tailStart);

  const closures: ClosureDecl[] = [];
  const fieldDecls: { readonly name: string; readonly csType: string; readonly decl: import("ts-morph").VariableDeclaration }[] = [];

  for (const stmt of leading) {
    const vs = stmt as import("ts-morph").VariableStatement;
    if (isClosureVariableStatement(stmt)) {
      for (const decl of vs.getDeclarations()) {
        const arrow = decl.getInitializer() as import("ts-morph").ArrowFunction;
        const params = arrow.getParameters().map((p) => ({
          name: p.getName(),
          csType: typeNodeToCs(p.getTypeNode()?.getText() ?? "unknown"),
        }));
        const arrowBody = arrow.getBody();
        if (arrowBody.getKind() !== SyntaxKind.Block) {
          throw new ConversionUnsupported(`expression-bodied closure '${decl.getName()}'`, "the restructuring idiom covers block bodies");
        }
        closures.push({
          name: decl.getName(),
          params,
          bodyStatements: (arrowBody as import("ts-morph").Block).getStatements(),
          declStatement: stmt,
        });
      }
    } else {
      for (const decl of vs.getDeclarations()) {
        const annotation = decl.getTypeNode()?.getText();
        let csType: string;
        if (annotation) {
          csType = typeNodeToCs(annotation);
        } else {
          // inference — bounded: numeric literal/arithmetic inits narrow to int
          // under the declared idiom; anything else is loud.
          const initType = decl.getType().getText();
          if (initType === "number") csType = "int";
          else if (initType === "Intl.DateTimeFormatPart[]") {
            // the civil-extraction parts list — the Intl idiom materializes
            // the native-support mirror; the field type is exact by the same
            // token the initializer conversion is (one shape, one mirror).
            csType = "global::System.Collections.Generic.List<global::PrimeBrick.Core.IntlPart>";
          }
          else throw new ConversionUnsupported(`field inference of '${decl.getName()}: ${initType}'`, "no annotation and no declared inference rule");
        }
        fieldDecls.push({ name: decl.getName(), csType, decl });
      }
    }
  }

  const closureNames = new Set(closures.map((c) => c.name));
  const ctx = buildCtx(allInternal, moduleConsts, closureNames, interfaceNames, extras);

  // state class shape — deterministic layout: fields, ctor, methods, Run.
  const clsName = `${pascal(fn.getName() ?? "State")}State`;
  const fnParams = fn.getParameters().map((p) => ({
    name: p.getName(),
    csType: typeNodeToCs(p.getTypeNode()?.getText() ?? "unknown"),
  }));

  const out: string[] = [];
  out.push(`    internal sealed class ${clsName}\n    {\n`);

  // fields — params first, then captured locals, deterministic order.
  for (const p of fnParams) out.push(`        private readonly ${p.csType} ${csIdent(p.name)};\n`);
  for (const f of fieldDecls) out.push(`        private ${f.csType} ${csIdent(f.name)};\n`);
  out.push("\n");

  // ctor — param assignment then captured-local initializers in source order.
  const ctorParms = fnParams.map((p) => `${p.csType} ${csIdent(p.name)}`).join(", ");
  out.push(`        public ${clsName}(${ctorParms})\n        {\n`);
  for (const p of fnParams) out.push(`            this.${csIdent(p.name)} = ${csIdent(p.name)};\n`);
  for (const f of fieldDecls) {
    const init = f.decl.getInitializer();
    if (!init) throw new ConversionUnsupported(`uninitialized captured local '${f.name}'`, "field initializers must be explicit in the idiom shape");
    const cs = convertExpr(init, ctx);
    out.push(`            ${csIdent(f.name)} = ${emitExpr(cs)};\n`);
  }
  out.push(`        }\n\n`);

  // closure methods — converted bodies; captured state resolves as fields.
  for (const c of closures) {
    const parms = c.params.map((p) => `${p.csType} ${csIdent(p.name)}`).join(", ");
    // never-returning closures carry the DoesNotReturn shape — void with the
    // attribute, so definite-assignment analysis mirrors TS reachability.
    const never = c.name === "fail" || /\bnever\b/.test(
      (c.bodyStatements.length === 1 && c.bodyStatements[0]!.getKind() === SyntaxKind.ThrowStatement) ? "never" : "",
    );
    if (never) out.push(`        [global::System.Diagnostics.CodeAnalysis.DoesNotReturn]\n`);
    out.push(`        private void ${pascal(c.name)}(${parms})\n        {\n`);
    const converted = convertStatements(c.bodyStatements, ctx);
    out.push(emitStatements(converted, { indent: "    " }, 3));
    out.push(`        }\n\n`);
  }

  // Run() — the tail statements, same field-transparent context.
  out.push(`        public void Run()\n        {\n`);
  const tailConverted = convertStatements(tail, ctx);
  out.push(emitStatements(tailConverted, { indent: "    " }, 3));
  out.push(`        }\n`);

  out.push(`    }\n`);

  // outer method body — construct the state and run it.
  const paramNames = fnParams.map((p) => csIdent(p.name)).join(", ");
  const outerBody: CsStmt[] = [
    { kind: "decl", typeName: "var", name: "state", init: { kind: "new", typeName: clsName, args: fnParams.map((p) => ({ kind: "ident", name: csIdent(p.name) })) } },
    { kind: "expr", expr: { kind: "call", target: { kind: "member", obj: { kind: "ident", name: "state" }, name: "Run" }, args: [] } },
  ];
  void paramNames;
  return { stateClassText: out.join(""), outerBody };
}

// ── standard function conversion ────────────────────────────────────────────

/** Convert a function body with the standard statement pipeline. */
export function convertFunctionBody(
  fn: FunctionDeclaration,
  moduleConsts: ReadonlySet<string>,
  allInternal: ReadonlySet<string>,
  interfaceNames: ReadonlySet<string> = new Set(),
  extras: ConversionExtras = {},
): readonly CsStmt[] {
  const ctx = buildCtx(allInternal, moduleConsts, new Set(), interfaceNames, extras);
  const body = fn.getBodyOrThrow() as import("ts-morph").Block;
  const { pushScope, popScope } = requireScopes();
  pushScope(ctx, fn.getParameters().map((p) => p.getName()));
  // exported function declarations carry the floating-contract surface
  // (number -> double in the public signature); internal functions and
  // namespace members (arrow-const machinery, `private static` emission
  // through the internal table) mirror number as int. Namespace members
  // reach here structurally cast — they carry no isExported method — and
  // the absent-method fallback IS the internal kind, never a guess.
  const exportedSurface = typeof (fn as unknown as { isExported?: unknown }).isExported === "function" && fn.isExported();
  registerParamNumKinds(ctx, fn.getParameters(), exportedSurface ? "double" : "int");
  const converted = [...convertStatements(body.getStatements(), ctx)];
  popScope(ctx);
  // union-exhaustive falloff assertion (round-10) — a non-void function whose
  // terminal statement is a default-less switch falls off the end in C#
  // (string switches carry no exhaustiveness proof), while the reference
  // compiling IS the compile-time proof the falloff path is impossible
  // (TS2366 rejects a non-void function that can complete without returning).
  // The mirror asserts what the checker proved — same doctrine family as the
  // null-forgiving extraction, never a fabricated value. Bounded: default-
  // carrying switches are a different flow shape (end-of-switch genuinely
  // reachable analysis), and void functions need nothing — both untouched.
  const retText = fn.getReturnTypeNode()?.getText() ?? "";
  const isVoidish = retText === "" || retText === "void" || retText.includes("undefined") || retText.includes("Promise<void>");
  const last = converted[converted.length - 1];
  if (!isVoidish && last?.kind === "switch" && !last.cases.some((c) => c.test === null)) {
    converted.push({
      kind: "throw",
      expr: {
        kind: "new",
        typeName: "global::System.InvalidOperationException",
        args: [{ kind: "str", value: "unreachable — the switch coverage is compile-time exhaustive in the reference (TS2366); control can never fall out" }],
      },
    });
  }
  return converted;
}

/** internal function signature emission — the narrowing type table applies. */
/** parameter type + question-token nullability — the optional marker lives on
 *  the parameter declaration, never on the type node (round-7 measured root
 *  cause): an optional parameter IS nullable in the mirror exactly like the
 *  reference — callers may pass undefined and the body reads null-safely. */
function paramTypeCs(p: import("ts-morph").ParameterDeclaration): string {
  const cs = annotationToCs(p.getTypeNode());
  if (p.hasQuestionToken() && !cs.endsWith("?")) return `${cs}?`;
  return cs;
}

/** checker-inferred return resolution for unannotated functions/methods —
 *  round-15 W-F increment-10. TypeScript inference is language semantics,
 *  not an implementation detail: a function whose body returns values IS
 *  value-returning in the reference, and emitting void is a lie that breaks
 *  the definition itself (CS0127) and cascades at every use site (CS0815
 *  void-assign, CS1579 foreach-over-void — four probe sites measured). The
 *  pattern is already ratified in the codebase — arrowConstSignature
 *  resolves `arrow.getReturnType()` — this generalizes it to the two
 *  paths that still hardcoded `?? "void"`. The inference print resolves
 *  through the same normalization + type table as annotations; the fallback
 *  is object? — never void-broken — because the evaporation doctrine
 *  (unknown ≡ object?) is the ratified degradation and the member stays
 *  emitted. Genuine voids infer void — zero diff by construction. */
export function inferUnannotatedReturnCs(fn: FunctionDeclaration | import("ts-morph").MethodDeclaration): string {
  const raw = fn.getReturnType().getText(fn);
  if (raw === "void" || raw === "undefined" || raw === "never") return "void";
  // import-qualification strip — the checker print qualifies cross-package
  // symbols with resolution-mode noise (measured in incr-7/9); the type
  // tables key on bare names.
  const stripped = raw.replace(/import\("[^"]*"(?:,\s*\{[^}]*\})?\)\./g, "").replace(/import\("[^"]*"\)\./g, "");
  const normalized = normalizeTypeText(stripped);
  // inner ` | undefined` residues — the checker print renders optional
  // members explicitly (`uniques?: X | undefined`) while the frame keys
  // carry the annotation form. Depth-aware by construction: the TOP-LEVEL
  // undefined union is the nullability signal typeNodeToCs converts to `?`
  // — stripping it would lie — while inside-braces occurrences are print
  // noise. Same measured doctrine as the incr-7 indexed-access resolution.
  let depth = 0;
  let out = "";
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i]!;
    if (ch === "{" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ")" || ch === "]") depth--;
    if (depth > 0 && normalized.startsWith(" | undefined", i)) {
      i += " | undefined".length;
      continue;
    }
    out += ch;
    i++;
  }
  try {
    return typeNodeToCs(out);
  } catch (e) {
    if (e instanceof ConversionUnsupported) return "object?";
    throw e;
  }
}

export function internalSignature(fn: FunctionDeclaration): string {
  // CS-W68 wave-2n M1 — the question-token optional marker IS the C# default:
  // `alias?: string` reference-side means the caller may omit the argument
  // entirely; the mirror carries `= null` exactly like the class channel
  // (convert-class.ts:553 — the module channel had fallen behind, never a
  // decision). Required-then-optional ordering is enforced by TS itself, so
  // the emission order is always legal C#.
  const parms = fn.getParameters().map((p) => `${paramTypeCs(p)} ${csIdent(p.getName())}${p.hasQuestionToken() ? " = null" : ""}`).join(", ");
  const retNode = fn.getReturnTypeNode();
  const ret = retNode === undefined ? inferUnannotatedReturnCs(fn) : annotationToCs(retNode);
  const asyncModifier = fn.isAsync() ? "async " : "";
  return `internal static ${asyncModifier}${ret} ${pascal(fn.getName() ?? "<anon>")}(${parms})`;
}

/** annotation → C# type with the checker fallback: the text table answers
 *  first; type-operator expressions (ReturnType<typeof X> et al.) resolve
 *  through the compiler — never a guess, never silently loud. */
function annotationToCs(typeNode: import("ts-morph").TypeNode | undefined): string {
  const text = typeNode?.getText() ?? "unknown";
  try {
    return typeNodeToCs(text);
  } catch (e) {
    if (!(e instanceof ConversionUnsupported) || typeNode === undefined) throw e;
    // resolution tiers cascade — each tier's own conversion failure falls
    // through to the next, never aborts the chain: the checker prints bare
    // `Record` for indexed-access it cannot project (loud since batch-12),
    // while the structural print carries the full parametrized shape that
    // the Record fold converts (collectUniqueMemberGroups census case).
    const resolved = resolveTypeViaChecker(typeNode);
    if (resolved !== null) {
      try {
        return typeNodeToCs(resolved);
      } catch (e2) {
        if (!(e2 instanceof ConversionUnsupported)) throw e2;
      }
    }
    // computed type-reference evaluation — ReturnType<typeof f> et al.: the
    // checker evaluates the computation fully (probe-verified: the print is
    // the canonical structural shape, byte-identical to the frame-registry
    // key after the shared normalization). This tier MUST precede the
    // structural print: that one reassembles the reference textually and the
    // uppercase-verbatim rule then leaks `ReturnType<object?>` — the silent
    // type lie the Sequence.cs census measured.
    try {
      const evaluated = typeNode.getType().getText();
      if (evaluated !== text) return typeNodeToCs(evaluated);
    } catch (e3) {
      if (!(e3 instanceof ConversionUnsupported)) throw e3;
    }
    // indexed-access / type-computation shapes — the compiler evaluates the
    // computation; the structural print re-enters the ordinary pipeline.
    const structural = resolveStructuralText(typeNode);
    if (structural !== null) return typeNodeToCs(structural);
    throw e;
  }
}

// ── arrow-function module consts — the function-value idiom ─────────────────

/** arrow-const signature — same narrowing type table as internal functions.
 *  Params must carry annotations in the bounded shape (pad2 et al. do);
 *  the return type is checker-inferred — arrows almost never annotate, and
 *  the checker resolves the expression body's type structurally. */
export function arrowConstSignature(name: string, arrow: import("ts-morph").ArrowFunction): string {
  const parms = arrow.getParameters().map((p) => {
    const ann = p.getTypeNode();
    if (!ann) {
      throw new ConversionUnsupported(`arrow const '${name}' param '${p.getName()}' unannotated`, "parameter inference over arrow-const methods is outside the bounded shape");
    }
    const cs = annotationToCs(ann);
    return `${p.hasQuestionToken() && !cs.endsWith("?") ? `${cs}?` : cs} ${csIdent(p.getName())}`;
  }).join(", ");
  const retText = arrow.getReturnType().getText();
  let ret: string;
  try {
    ret = typeNodeToCs(retText);
  } catch {
    throw new ConversionUnsupported(`arrow const '${name}' return type '${retText.slice(0, 40)}'`, "checker-inferred return type outside the internal type table");
  }
  return `internal static ${ret} ${pascal(name)}(${parms})`;
}

/** arrow-const body — expression-bodied arrows only: the single expression
 *  converts to the return statement. Block bodies are function-shaped
 *  machinery outside the bounded shape — loud, never approximated. */
export function convertArrowConstBody(
  name: string,
  arrow: import("ts-morph").ArrowFunction,
  moduleConsts: ReadonlySet<string>,
  allInternal: ReadonlySet<string>,
  interfaceNames: ReadonlySet<string> = new Set(),
  extras: ConversionExtras = {},
): readonly CsStmt[] {
  const body = arrow.getBody();
  if (body.getKind() === SyntaxKind.Block) {
    throw new ConversionUnsupported(`arrow const '${name}' block body`, "statement-bodied arrows are outside the deterministic-data-adjacent shape — convert as a function declaration or stay loud");
  }
  const ctx = buildCtx(allInternal, moduleConsts, new Set(), interfaceNames, extras);
  const { pushScope, popScope } = requireScopes();
  pushScope(ctx, arrow.getParameters().map((p) => p.getName()));
  const conv = convertExpr(body as import("ts-morph").Expression, ctx);
  popScope(ctx);
  return [{ kind: "return", expr: conv }];
}

import * as exprModule from "./convert-expr.js";
function requireScopes() { return exprModule; }
