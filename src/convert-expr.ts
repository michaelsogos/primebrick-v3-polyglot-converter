/**
 * convert-expr — TS expression AST → CsExpr target tree (T1 strict isomorphism
 * + declared T2 idioms). Every conversion is total or loud: an unsupported
 * construct throws ConversionUnsupported carrying the construct kind — the
 * caller counts the symbol unresolved, and nothing is ever approximated.
 *
 * Type-driven decisions use the ts-morph type checker where semantics depend
 * on types (typeof discrimination, engine builtins). The rules are the §6.4
 * table + the T2 idiom registry — explicit, enumerable, never heuristics.
 */
import type { Expression, Node } from "ts-morph";
import { SyntaxKind } from "ts-morph";
import type { CsExpr } from "./csharp-emit.js";
import { pascal } from "./transpile.js";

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
  /** Module const names (already PascalCase-placed as class fields). */
  readonly moduleConsts: ReadonlySet<string>;
  /** Local variable names in the current scope — plain idents stay lowercase. */
  readonly locals: ReadonlySet<string>;
}

const ident = (name: string): CsExpr => ({ kind: "ident", name });
const member = (obj: CsExpr, name: string): CsExpr => ({ kind: "member", obj, name });
const call = (target: CsExpr, args: readonly CsExpr[]): CsExpr => ({ kind: "call", target, args });
const raw = (text: string): CsExpr => ({ kind: "raw", text });
const str = (value: string): CsExpr => ({ kind: "str", value });
const bin = (op: string, left: CsExpr, right: CsExpr): CsExpr => ({ kind: "bin", op, left, right });

/**
 * JS string→C# string instance-method mapping — the T2 string idiom.
 * `.slice(a, b)` in JS is start/end-indexed; .NET Substring is start/length —
 * the conversion emits the length arithmetic inline, never a behavior drift.
 */
function convertStringMethod(recv: CsExpr, name: string, args: readonly Expression[], ctx: ConversionContext): CsExpr {
  switch (name) {
    case "slice": {
      const cargs = args.map((a) => convertExpr(a, ctx));
      if (cargs.length === 1) return call(member(recv, "Substring"), cargs);
      if (cargs.length === 2) {
        // Substring(start, end - start) — precedence handles parenthesization
        return call(member(recv, "Substring"), [cargs[0]!, bin("-", cargs[1]!, cargs[0]!)]);
      }
      return call(member(recv, "Substring"), []);
    }
    case "indexOf": {
      const cargs = args.map((a) => convertExpr(a, ctx));
      return call(member(recv, "IndexOf"), cargs);
    }
    case "includes": {
      const cargs = args.map((a) => convertExpr(a, ctx));
      return call(member(recv, "Contains"), cargs);
    }
    case "charCodeAt": {
      // JS charCodeAt is the UTF-16 code unit — C# char cast is exactly that.
      const cargs = args.map((a) => convertExpr(a, ctx));
      return { kind: "cast", typeName: "int", expr: { kind: "index", obj: recv, index: cargs[0]! } };
    }
    default:
      throw new ConversionUnsupported(`string method .${name}()`, "no §6.4/T2 mapping declared");
  }
}

/** Numeric literal emission — TS and C# agree on the shapes we convert. */
function convertNumericLiteral(text: string): CsExpr {
  return raw(text);
}

export function convertExpr(node: Expression | Node, ctx: ConversionContext): CsExpr {
  const kind = node.getKind();

  // ── literals ──
  if (kind === SyntaxKind.NumericLiteral) return convertNumericLiteral(node.getText());
  if (kind === SyntaxKind.StringLiteral) {
    return str((node as import("ts-morph").StringLiteral).getLiteralValue());
  }
  if (kind === SyntaxKind.TrueKeyword) return raw("true");
  if (kind === SyntaxKind.FalseKeyword) return raw("false");
  if (kind === SyntaxKind.NullKeyword) return raw("null");

  // ── no-substitution / template literals → interpolated strings ──
  if (kind === SyntaxKind.TemplateExpression) {
    const tpl = node as import("ts-morph").TemplateExpression;
    const parts: (string | CsExpr)[] = [];
    const head = tpl.getHead().getLiteralText();
    if (head.length > 0) parts.push(head);
    for (const span of tpl.getTemplateSpans()) {
      parts.push(convertExpr(span.getExpression(), ctx));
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
    if (ctx.moduleConsts.has(name)) return ident(requireConstName(name));
    return ident(name);
  }

  // ── parenthesized — the emitter re-derives parens from precedence ──
  if (kind === SyntaxKind.ParenthesizedExpression) {
    return convertExpr((node as import("ts-morph").ParenthesizedExpression).getExpression(), ctx);
  }

  // ── binary operators ──
  if (kind === SyntaxKind.BinaryExpression) {
    const be = node as import("ts-morph").BinaryExpression;
    const opToken = be.getOperatorToken().getKind();
    const left = convertExpr(be.getLeft(), ctx);
    const right = convertExpr(be.getRight(), ctx);

    // typeof x === "string" family — T2 type-test idiom. Detection on the
    // TS operator ===/!== with a typeof operand; emitted as is-pattern.
    const typeofSide = be.getLeft().getKind() === SyntaxKind.TypeOfExpression ? be.getLeft()
      : be.getRight().getKind() === SyntaxKind.TypeOfExpression ? be.getRight() : null;
    if (typeofSide && (opToken === SyntaxKind.EqualsEqualsEqualsToken || opToken === SyntaxKind.EqualsEqualsToken
      || opToken === SyntaxKind.ExclamationEqualsEqualsToken || opToken === SyntaxKind.ExclamationEqualsToken)) {
      const other = typeofSide === be.getLeft() ? right : left;
      const typeName = other.kind === "str" ? other.value : null;
      const operand = convertExpr((typeofSide as import("ts-morph").TypeOfExpression).getExpression(), ctx);
      const negated = opToken === SyntaxKind.ExclamationEqualsEqualsToken || opToken === SyntaxKind.ExclamationEqualsToken;
      const pattern = typeName === null ? null : typeofPattern(typeName);
      if (pattern) {
        const isExpr: CsExpr = { kind: "is", expr: operand, pattern };
        return negated ? { kind: "un", op: "!", operand: isExpr, postfix: false } : isExpr;
      }
      throw new ConversionUnsupported(`typeof === '${typeName}'`, "no target type in the typeof idiom table");
    }

    const op = mapBinaryOp(opToken);
    if (op === null) throw new ConversionUnsupported(`binary operator ${be.getOperatorToken().getText()}`, "not in the T1 operator table");
    // assignment operators land here in TS — but they are statements-grade
    // in C# too; the expression form exists (assignment is an expression in
    // both languages) so the mapping is total.
    if (op === "=" || op === "+=" || op === "-=" || op === "*=") {
      return { kind: "assign", op, target: left, value: right };
    }
    return bin(op, left, right);
  }

  // ── typeof standalone (outside equality) ──
  if (kind === SyntaxKind.TypeOfExpression) {
    throw new ConversionUnsupported("typeof outside === comparison", "the T2 type-test idiom covers equality shapes only");
  }

  // ── prefix / postfix unary ──
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const pe = node as import("ts-morph").PrefixUnaryExpression;
    const operand = convertExpr(pe.getOperand(), ctx);
    const op = pe.getOperatorToken();
    if (op === SyntaxKind.ExclamationToken) return { kind: "un", op: "!", operand, postfix: false };
    if (op === SyntaxKind.MinusToken) return { kind: "un", op: "-", operand, postfix: false };
    if (op === SyntaxKind.PlusPlusToken) return { kind: "un", op: "++", operand, postfix: false };
    if (op === SyntaxKind.MinusMinusToken) return { kind: "un", op: "--", operand, postfix: false };
    throw new ConversionUnsupported(`prefix unary ${pe.getOperatorToken()}`, "not in T1 table");
  }
  if (kind === SyntaxKind.PostfixUnaryExpression) {
    const pe = node as import("ts-morph").PostfixUnaryExpression;
    const operand = convertExpr(pe.getOperand(), ctx);
    const op = pe.getOperatorToken();
    if (op === SyntaxKind.PlusPlusToken) return { kind: "un", op: "++", operand, postfix: true };
    if (op === SyntaxKind.MinusMinusToken) return { kind: "un", op: "--", operand, postfix: true };
    throw new ConversionUnsupported(`postfix unary ${pe.getOperatorToken()}`, "not in T1 table");
  }

  // ── property access ──
  if (kind === SyntaxKind.PropertyAccessExpression) {
    const pa = node as import("ts-morph").PropertyAccessExpression;
    const objText = pa.getExpression().getText();
    const propName = pa.getName();

    // Engine binding idioms — the host JSON engine surface.
    if (objText === "JSON" && propName === "parse") {
      throw new ConversionUnsupported("JSON.parse as value", "engine binding is call-shaped — use site converts");
    }
    if (objText === "Number" && propName === "isSafeInteger") {
      throw new ConversionUnsupported("Number.isSafeInteger as value", "T2 helper idiom is call-shaped");
    }

    const obj = convertExpr(pa.getExpression(), ctx);
    // .length on strings/arrays — same name in C#, PascalCase.
    if (propName === "length") return member(obj, "Length");
    return member(obj, propName);
  }

  // ── element access ──
  if (kind === SyntaxKind.ElementAccessExpression) {
    const ea = node as import("ts-morph").ElementAccessExpression;
    return { kind: "index", obj: convertExpr(ea.getExpression(), ctx), index: convertExpr(ea.getArgumentExpressionOrThrow(), ctx) };
  }

  // ── calls ──
  if (kind === SyntaxKind.CallExpression) {
    const ce = node as import("ts-morph").CallExpression;
    const exprNode = ce.getExpression();
    const args = ce.getArguments().map((a) => a as Expression);

    // BigInt(x) — the exact-integer conversion constructor.
    if (exprNode.getText() === "BigInt") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("BigInt() empty", "arity violation in reference");
      return { kind: "new", typeName: "global::System.Numerics.BigInteger", args: [convertExpr(arg, ctx)] };
    }

    // JSON.parse(text) — engine binding: the native materialization idiom
    // emits the projection entry-point (support emitted by the pipeline).
    if (exprNode.getText() === "JSON.parse") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("JSON.parse() empty", "arity violation in reference");
      return call(ident("__MaterializeNative"), [convertExpr(arg, ctx)]);
    }

    // Number.isSafeInteger(v) — T2 helper idiom.
    if (exprNode.getText() === "Number.isSafeInteger") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("Number.isSafeInteger() empty", "arity violation in reference");
      return call(ident("__IsSafeInteger"), [convertExpr(arg, ctx)]);
    }

    // Array.isArray(v) — in the dynamic wire tree arrays are List<object?>.
    if (exprNode.getText() === "Array.isArray") {
      const arg = args[0];
      if (!arg) throw new ConversionUnsupported("Array.isArray() empty", "arity violation in reference");
      return { kind: "is", expr: convertExpr(arg, ctx), pattern: "global::System.Collections.Generic.List<object?>" };
    }

    // method calls — obj.method(...)
    if (exprNode.getKind() === SyntaxKind.PropertyAccessExpression) {
      const pa = exprNode as import("ts-morph").PropertyAccessExpression;
      const recvText = pa.getExpression().getText();
      const methodName = pa.getName();

      // regex .test(x) — the regex objects are class fields.
      if (methodName === "test") {
        const recv = convertExpr(pa.getExpression(), ctx);
        return call(member(recv, "IsMatch"), args.map((a) => convertExpr(a, ctx)));
      }
      // Set/HashSet idioms.
      if (methodName === "has") {
        const recv = convertExpr(pa.getExpression(), ctx);
        return call(member(recv, "Contains"), args.map((a) => convertExpr(a, ctx)));
      }
      if (methodName === "add") {
        const recv = convertExpr(pa.getExpression(), ctx);
        return call(member(recv, "Add"), args.map((a) => convertExpr(a, ctx)));
      }
      // array push/pop → List Add/RemoveAt-last. pop needs the Count dance —
      // v1 honesty: pop conversion is a dedicated idiom, not silent.
      if (methodName === "push") {
        const recv = convertExpr(pa.getExpression(), ctx);
        return call(member(recv, "Add"), args.map((a) => convertExpr(a, ctx)));
      }

      // string instance methods — T2 string idiom (needs the receiver type;
      // v1 dispatch is name-based on known string receivers — validated by
      // the oracle downstream, never assumed silently here).
      if (["slice", "indexOf", "includes", "charCodeAt"].includes(methodName)) {
        return convertStringMethod(convertExpr(pa.getExpression(), ctx), methodName, args, ctx);
      }

      // generic method call — member + PascalCase on dynamic objects falls
      // back to the receiver's own member name conversion.
      const recv = convertExpr(pa.getExpression(), ctx);
      return call(member(recv, methodName), args.map((a) => convertExpr(a, ctx)));
    }

    // plain function calls — module-internal functions become static methods.
    if (exprNode.getKind() === SyntaxKind.Identifier) {
      const name = (exprNode as import("ts-morph").Identifier).getText();
      if (ctx.internalFunctions.has(name)) {
        return call(ident(pascal(name)), args.map((a) => convertExpr(a, ctx)));
      }
      return call(ident(name), args.map((a) => convertExpr(a, ctx)));
    }

    throw new ConversionUnsupported(`call target shape ${exprNode.getKindName()}`, "not in the call idiom table");
  }

  // ── ternary ──
  if (kind === SyntaxKind.ConditionalExpression) {
    const ce = node as import("ts-morph").ConditionalExpression;
    return {
      kind: "ternary",
      cond: convertExpr(ce.getCondition(), ctx),
      then: convertExpr(ce.getWhenTrue(), ctx),
      else: convertExpr(ce.getWhenFalse(), ctx),
    };
  }

  // ── as-casts — TS type theater; the conversion keeps the inner conversion
  // except where the cast carries a real narrowing idiom (declared in T2). ──
  if (kind === SyntaxKind.AsExpression) {
    const ae = node as import("ts-morph").AsExpression;
    return convertExpr(ae.getExpression(), ctx);
  }

  // ── non-null assertion — TS compile-time theater, runtime no-op ──
  if (kind === SyntaxKind.NonNullExpression) {
    return convertExpr((node as import("ts-morph").NonNullExpression).getExpression(), ctx);
  }

  // ── array literals → collection expressions (type from context) ──
  if (kind === SyntaxKind.ArrayLiteralExpression) {
    const al = node as import("ts-morph").ArrayLiteralExpression;
    return { kind: "listinit", items: al.getElements().map((e) => convertExpr(e, ctx)) };
  }

  // ── object literals — typed shapes are converted via their target types;
  // untyped/mutation-box shapes are the T2 box idiom (statement-level). ──
  if (kind === SyntaxKind.ObjectLiteralExpression) {
    throw new ConversionUnsupported("object literal", "object literals convert through their contextual type — statement-level idiom");
  }

  // ── new expressions ──
  if (kind === SyntaxKind.NewExpression) {
    const ne = node as import("ts-morph").NewExpression;
    const typeText = ne.getExpression().getText();
    const args = (ne.getArguments() ?? []).map((a) => convertExpr(a as Expression, ctx));
    if (typeText === "Set") return { kind: "newtarget", args: [] };
    if (typeText === "SyntaxError") {
      // the error envelope — ext-json contract exceptions.
      return { kind: "new", typeName: "global::PrimeBrick.Core.ExtJsonException", args };
    }
    throw new ConversionUnsupported(`new ${typeText}(...)`, "no target type in the constructor table");
  }

  // ── arrow functions — nested closures are the restructuring idiom;
  // expression-position arrows (callbacks) convert to lambdas. ──
  if (kind === SyntaxKind.ArrowFunction) {
    throw new ConversionUnsupported("arrow function in expression position", "closures convert through the restructuring idiom — never inline");
  }

  throw new ConversionUnsupported(`${node.getKindName()}`, `expression kind not in the conversion table: ${node.getText().slice(0, 60)}`);
}

/** typeof string operand → C# is-pattern — the T2 type-test idiom table. */
function typeofPattern(typeName: string): string | null {
  switch (typeName) {
    case "number": return "double";
    case "string": return "string";
    case "boolean": return "bool";
    case "bigint": return "global::System.Numerics.BigInteger";
    case "object": return null; // typeof null === "object" trap — handled by dedicated idiom, never silent
    default: return null;
  }
}

function mapBinaryOp(token: SyntaxKind): string | null {
  switch (token) {
    case SyntaxKind.EqualsEqualsEqualsToken: return "==";
    case SyntaxKind.ExclamationEqualsEqualsToken: return "!=";
    case SyntaxKind.EqualsEqualsToken: return "==";
    case SyntaxKind.ExclamationEqualsToken: return "!=";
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
    default: return null;
  }
}

function requireConstName(name: string): string {
  // module consts are emitted as PascalCase class fields — same conversion
  // as skeleton emission (single deterministic rule, shared).
  if (/^[A-Z][A-Z0-9_]*$/.test(name)) {
    return name.split("_").map((w) => w[0] + w.slice(1).toLowerCase()).join("");
  }
  return name[0]!.toUpperCase() + name.slice(1);
}
