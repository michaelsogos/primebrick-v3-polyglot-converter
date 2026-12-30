/**
 * csharp-emit — the deterministic emission layer (§6.3 SKELETON/BODIES).
 * Precedence-aware C# text emission over a light target tree. No type
 * checking here — transforms upstream own correctness; this layer owns
 * byte-exact deterministic formatting: indentation, spacing, parenthesization.
 *
 * Design rule: emission NEVER improvises semantics. Every node carries the
 * exact shape the transform decided; parentheses are added by precedence
 * rules alone, never dropped "because they look redundant".
 */

import { CS_KEYWORDS } from "./transpile.js";

/** member-position identifier emission — keywords escape verbatim with @ (the identifier IS the same; @ is the escape mechanism, never a rename). */
function csMember(name: string): string {
  return CS_KEYWORDS.has(name) ? `@${name}` : name;
}

export type CsExpr =
  | { readonly kind: "raw"; readonly text: string } // transform-owned verbatim emission (literals already in C# form)
  | { readonly kind: "str"; readonly value: string } // emitter-escaped string literal
  | { readonly kind: "charlit"; readonly value: string } // single char — C# char literal, emitter-escaped
  | { readonly kind: "nullforgive"; readonly operand: CsExpr } // postfix ! — TS non-null assertion mirror
  | { readonly kind: "interp"; readonly parts: readonly (string | CsExpr)[] }
  | { readonly kind: "ident"; readonly name: string }
  | { readonly kind: "this" }
  | { readonly kind: "member"; readonly obj: CsExpr; readonly name: string }
  | { readonly kind: "condmember"; readonly obj: CsExpr; readonly name: string } // x?.y — TS null-conditional exact mirror
  | { readonly kind: "index"; readonly obj: CsExpr; readonly index: CsExpr }
  | { readonly kind: "condindex"; readonly obj: CsExpr; readonly index: CsExpr } // x?.[k] — TS null-conditional element access exact mirror
  | { readonly kind: "call"; readonly target: CsExpr; readonly args: readonly CsExpr[] }
  | { readonly kind: "new"; readonly typeName: string; readonly args: readonly CsExpr[] }
  | { readonly kind: "arraynew"; readonly typeName: string; readonly len: CsExpr }
  | { readonly kind: "newtarget"; readonly args: readonly CsExpr[] } // target-typed new()
  | { readonly kind: "bin"; readonly op: string; readonly left: CsExpr; readonly right: CsExpr }
  | { readonly kind: "un"; readonly op: string; readonly operand: CsExpr; readonly postfix: boolean }
  | { readonly kind: "ternary"; readonly cond: CsExpr; readonly then: CsExpr; readonly else: CsExpr }
  | { readonly kind: "assign"; readonly op: string; readonly target: CsExpr; readonly value: CsExpr }
  | { readonly kind: "is"; readonly expr: CsExpr; readonly pattern: string }
  | { readonly kind: "cast"; readonly typeName: string; readonly expr: CsExpr }
  | { readonly kind: "listinit"; readonly items: readonly CsExpr[] } // [a, b] collection expression
  | { readonly kind: "newarray"; readonly elementType: string; readonly items: readonly CsExpr[] } // new T[] { a, b } — target-explicit, compiles in inference-dead positions (foreach et al. — the CS9176 family)
  | { readonly kind: "objinit"; readonly typeName: string; readonly entries: readonly (readonly [string, CsExpr])[] } // new T { Key = v }
  | { readonly kind: "extobjinit"; readonly entries: readonly (readonly [string | CsExpr, CsExpr])[] } // new ExtJsonObject { ["k"] = v } — tree materialization; CsExpr keys are the computed-key form [keyExpr] = v (round-15 wave-G inc-7)
  | { readonly kind: "dictinit"; readonly entries: readonly (readonly [string, CsExpr])[]; readonly valueType?: string } // new Dictionary<string,object?> { ["k"] = v } — record-frame materialization; valueType narrows when the target annotation is exact (Record<string,string> et al.)
  | { readonly kind: "lambda"; readonly parameters: readonly string[]; readonly body?: CsExpr; readonly bodyStmts?: readonly CsStmt[]; readonly isAsync?: boolean }
  | { readonly kind: "spread"; readonly operand: CsExpr } // `.. x` inside collection expressions — the C# 12 exact mirror of TS spread
  | { readonly kind: "switchexpr"; readonly expr: CsExpr; readonly arms: readonly (readonly [CsExpr | null, CsExpr])[] } // x switch { pat => v, _ => d } — null pattern is the discard arm (the exact JS undefined-for-unknown-key mirror at keyof-indexing sites)
  | { readonly kind: "await"; readonly operand: CsExpr }; // await x — the exact mirror over Task

/** C# operator precedence — the emission contract for parenthesization. */
const PREC: Record<string, number> = {
  "?": 1, "??": 2, "||": 3, "&&": 4, "|": 5, "^": 6, "&": 7,
  "==": 8, "!=": 8, "<": 9, ">": 9, "<=": 9, ">=": 9, "is": 9,
  "<<": 10, ">>": 10, "+": 11, "-": 11, "*": 12, "/": 12, "%": 12,
};

function precOf(e: CsExpr): number {
  switch (e.kind) {
    case "assign": return 0;
    case "ternary": return 1;
    case "switchexpr": return 1; // ternary-level — parenthesized whenever nested, the switch-expression grammar never binds tighter
    case "bin": return PREC[e.op] ?? 11;
    case "is": return 9;
    case "un": return 13;
    case "cast": return 13;
    case "await": return 13; // unary-level — await binds like a unary operator
    case "lambda": return 0;
    default: return 14; // primaries: literals, idents, member/index/call/new
  }
}

function emitStr(value: string): string {
  // exact escaping for C# regular literals — quotes, backslashes, control
  // chars; non-ASCII emitted verbatim (the wire contract requires it).
  let out = '"';
  for (const ch of value) {
    const c = ch.codePointAt(0)!;
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (c < 32) out += "\\u" + c.toString(16).padStart(4, "0");
    else out += ch;
  }
  return out + '"';
}

export function emitExpr(e: CsExpr, parentPrec = 0): string {
  let text: string;
  switch (e.kind) {
    case "raw": return e.text;
    case "str": return emitStr(e.value);
    case "charlit": {
      const ch = e.value;
      if (ch === "'") return `'\\''`;
      if (ch === "\\") return `'\\\\'`;
      if (ch === "\n") return `'\\n'`;
      if (ch === "\r") return `'\\r'`;
      if (ch === "\t") return `'\\t'`;
      const c = ch.codePointAt(0)!;
      if (c < 32) return `'\\u${c.toString(16).padStart(4, "0")}'`;
      return `'${ch}'`;
    }
    case "nullforgive": text = `${emitExpr(e.operand, 14)}!`; break;
    case "this": return "this";
    case "ident": return e.name;
    case "interp": {
      // hole expressions are ALWAYS parenthesized: the interpolation-hole
      // lexer treats a top-level `:` as the format specifier delimiter, so
      // `global::X` inside a hole is a compile error without parens — the
      // documented workaround, semantically neutral.
      const body = e.parts
        .map((p) =>
          typeof p === "string"
            ? p
                .replace(/\\/g, "\\\\")
                .replace(/"/g, "\\\"")
                .replace(/\{/g, "{{")
                .replace(/\}/g, "}}")
                // regular interpolated strings never span lines — the
                // multiline SQL templates carry real newlines. The escape
                // is byte-exact: the content newline IS \n either way.
                .replace(/\r/g, "\\r")
                .replace(/\n/g, "\\n")
                .replace(/\t/g, "\\t")
            : `{(${emitExpr(p)})}`,
        )
        .join("");
      return `$"${body}"`;
    }
    case "member": text = `${emitExpr(e.obj, 14)}.${csMember(e.name)}`; break;
    case "condmember": text = `${emitExpr(e.obj, 14)}?.${csMember(e.name)}`; break;
    case "index": text = `${emitExpr(e.obj, 14)}[${emitExpr(e.index)}]`; break;
    case "condindex": text = `${emitExpr(e.obj, 14)}?[${emitExpr(e.index)}]`; break;
    case "call": text = `${emitExpr(e.target, 14)}(${e.args.map((a) => emitExpr(a)).join(", ")})`; break;
    case "new": text = `new ${e.typeName}(${e.args.map((a) => emitExpr(a)).join(", ")})`; break;
    case "newtarget": text = `new(${e.args.map((a) => emitExpr(a)).join(", ")})`; break;
    case "arraynew": text = `new ${e.typeName}[${emitExpr(e.len)}]`; break;
    case "bin": {
      const p = PREC[e.op] ?? 11;
      const l = emitExpr(e.left, p);
      const r = emitExpr(e.right, p + 1);
      text = `${l} ${e.op} ${r}`;
      break;
    }
    case "un":
      text = e.postfix ? `${emitExpr(e.operand, 14)}${e.op}` : `${e.op}${emitExpr(e.operand, 13)}`;
      break;
    case "ternary":
      text = `${emitExpr(e.cond, 2)} ? ${emitExpr(e.then)} : ${emitExpr(e.else, 1)}`;
      break;
    case "assign": text = `${emitExpr(e.target)} ${e.op} ${emitExpr(e.value)}`; break;
    case "is": text = `${emitExpr(e.expr, 10)} is ${e.pattern}`; break;
    case "cast": {
      // round-15 W-F increment-5 — idempotent same-type cast collapse. The
      // narrowing mirror and the pre-existing member-access/call-boundary
      // cast machinery independently restate the SAME reference proof at the
      // same site ((T)(T)x measured in the first incr-5 emission — valid but
      // noise). (T)(T)x ≡ (T)x universally — collapse at emission time, so
      // the noise can never print regardless of which machinery layered it.
      let castOperand = e.expr;
      while (castOperand.kind === "cast" && castOperand.typeName === e.typeName) castOperand = castOperand.expr;
      text = `(${e.typeName})${emitExpr(castOperand, 13)}`;
      break;
    }
    case "listinit": text = `[${e.items.map((i) => emitExpr(i)).join(", ")}]`; break;
    case "newarray": text = e.elementType.length === 0
      ? `new[] { ${e.items.map((i) => emitExpr(i)).join(", ")} }` // implicitly typed — homogeneous element inference
      : `new ${e.elementType}[] { ${e.items.map((i) => emitExpr(i)).join(", ")} }`; break;
    case "objinit": {
      const body = e.entries.map(([k, v]) => `${csMember(k)} = ${emitExpr(v)}`).join(", ");
      text = `new ${e.typeName} { ${body} }`;
      break;
    }
    case "dictinit": {
      const body = e.entries.map(([k, v]) => `[${JSON.stringify(k)}] = ${emitExpr(v)}`).join(", ");
      text = `new global::System.Collections.Generic.Dictionary<string, ${e.valueType ?? "object?"}> { ${body} }`;
      break;
    }
    case "extobjinit": {
      if (e.entries.length === 0) {
        // the empty tree literal — `new T { }` is valid but noisy; the bare
        // construction is the same object with the honest shape.
        text = "new global::PrimeBrick.Core.ExtJsonObject()";
        break;
      }
      const body = e.entries.map(([k, v]) => `[${typeof k === "string" ? JSON.stringify(k) : emitExpr(k)}] = ${emitExpr(v)}`).join(", ");
      text = `new global::PrimeBrick.Core.ExtJsonObject { ${body} }`;
      break;
    }
    case "spread": text = `.. ${emitExpr(e.operand)}`; break;
    case "switchexpr": {
      const body = e.arms.map(([pat, v]) => `${pat === null ? "_" : emitExpr(pat)} => ${emitExpr(v)}`).join(", ");
      text = `${emitExpr(e.expr, 14)} switch { ${body} }`;
      break;
    }
    case "await": text = `await ${emitExpr(e.operand, 13)}`; break;
    case "lambda": {
      const ps = e.parameters.length === 1 ? e.parameters[0]! : `(${e.parameters.join(", ")})`;
      if (e.bodyStmts !== undefined) {
        // block-bodied — C# lambdas carry statement bodies natively. The
        // emission inlines whitespace-insensitively (deterministic transform:
        // newline+indent runs collapse to single spaces) — valid C# everywhere
        // an expression lambda is legal.
        const inline = emitStatements(e.bodyStmts, { indent: "  " }, 0).replace(/\n[ \t]*/g, " ").trim();
        text = `${e.isAsync === true ? "async " : ""}${ps} => { ${inline}}`;
      } else {
        text = `${e.isAsync === true ? "async " : ""}${ps} => ${emitExpr(e.body!)}`;
      }
      break;
    }
  }
  return precOf(e) < parentPrec ? `(${text})` : text;
}

export type CsStmt =
  | { readonly kind: "expr"; readonly expr: CsExpr }
  | { readonly kind: "decl"; readonly typeName: string | null; readonly name: string; readonly init: CsExpr | null }
  | { readonly kind: "if"; readonly cond: CsExpr; readonly then: readonly CsStmt[]; readonly else: readonly CsStmt[] | null }
  | { readonly kind: "while"; readonly cond: CsExpr; readonly body: readonly CsStmt[] }
  | { readonly kind: "for"; readonly init: readonly CsStmt[]; readonly cond: CsExpr | null; readonly inc: readonly CsExpr[]; readonly body: readonly CsStmt[] }
  | { readonly kind: "foreach"; readonly typeName: string | null; readonly name: string; readonly iterable: CsExpr; readonly body: readonly CsStmt[]; readonly isAwait?: boolean }
  | { readonly kind: "return"; readonly expr: CsExpr | null }
  | { readonly kind: "throw"; readonly expr: CsExpr }
  | { readonly kind: "break" }
  | { readonly kind: "continue" }
  | { readonly kind: "yieldreturn"; readonly expr: CsExpr }
  | { readonly kind: "try"; readonly body: readonly CsStmt[]; readonly catchBody?: readonly CsStmt[]; readonly catchVar?: string; readonly finallyBody?: readonly CsStmt[] }
  | { readonly kind: "switch"; readonly expr: CsExpr; readonly cases: readonly SwitchCase[] }
  | { readonly kind: "localfunc"; readonly name: string; readonly typeParams: readonly string[]; readonly params: readonly (readonly [string, string])[]; readonly returnType: string; readonly body: readonly CsStmt[]; readonly isAsync?: boolean }
  | { readonly kind: "block"; readonly body: readonly CsStmt[] };

/** one switch section — test null is the default clause. */
export type SwitchCase = { readonly test: CsExpr | null; readonly body: readonly CsStmt[] };

export interface EmitOptions {
  readonly indent: string;
}

export function emitStatements(stmts: readonly CsStmt[], opt: EmitOptions, level = 0): string {
  const pad = opt.indent.repeat(level);
  const out: string[] = [];
  for (const s of stmts) out.push(emitStatement(s, opt, level, pad));
  return out.join("");
}

function emitStatement(s: CsStmt, opt: EmitOptions, level: number, pad: string): string {
  const inner = (body: readonly CsStmt[]) => emitStatements(body, opt, level + 1);
  switch (s.kind) {
    case "expr": return `${pad}${emitExpr(s.expr)};\n`;
    case "decl": {
      const t = s.typeName ?? "var";
      return `${pad}${t} ${s.name}${s.init ? ` = ${emitExpr(s.init)}` : ""};\n`;
    }
    case "if": {
      let text = `${pad}if (${emitExpr(s.cond)})\n${pad}{\n${inner(s.then)}${pad}}\n`;
      if (s.else) {
        if (s.else.length === 1 && s.else[0]!.kind === "if") {
          // else-if chains collapse to the canonical C# shape — deterministic.
          const chain: string[] = [];
          let cur: Extract<CsStmt, { kind: "if" }> = s.else[0] as Extract<CsStmt, { kind: "if" }>;
          for (;;) {
            chain.push(`${pad}else if (${emitExpr(cur.cond)})\n${pad}{\n${inner(cur.then)}${pad}}\n`);
            if (cur.else && cur.else.length === 1 && cur.else[0]!.kind === "if") {
              cur = cur.else[0] as Extract<CsStmt, { kind: "if" }>;
            } else {
              if (cur.else) chain.push(`${pad}else\n${pad}{\n${inner(cur.else)}${pad}}\n`);
              break;
            }
          }
          text += chain.join("");
        } else {
          text += `${pad}else\n${pad}{\n${inner(s.else)}${pad}}\n`;
        }
      }
      return text;
    }
    case "while": return `${pad}while (${emitExpr(s.cond)})\n${pad}{\n${inner(s.body)}${pad}}\n`;
    case "for": {
      const initText = s.init.map((i) => {
        if (i.kind === "decl") return `${i.typeName ?? "var"} ${i.name}${i.init ? ` = ${emitExpr(i.init)}` : ""}`;
        if (i.kind === "expr") return emitExpr(i.expr);
        throw new Error("unsupported for-init shape");
      }).join(", ");
      const incText = s.inc.map((i) => emitExpr(i)).join(", ");
      return `${pad}for (${initText}; ${s.cond ? emitExpr(s.cond) : ""}; ${incText})\n${pad}{\n${inner(s.body)}${pad}}\n`;
    }
    case "foreach": return `${pad}${s.isAwait === true ? "await " : ""}foreach (${s.typeName ?? "var"} ${s.name} in ${emitExpr(s.iterable)})\n${pad}{\n${inner(s.body)}${pad}}\n`;
    case "yieldreturn": return `${pad}yield return ${emitExpr(s.expr)};\n`;
    case "localfunc": {
      const tps = s.typeParams.length > 0 ? `<${s.typeParams.join(", ")}>` : "";
      const ps = s.params.map(([t, n]) => `${t} ${n}`).join(", ");
      return `${pad}${s.isAsync === true ? "async " : ""}${s.returnType} ${s.name}${tps}(${ps})
${pad}{
${inner(s.body)}${pad}}
`;
    }
    case "return": return `${pad}return${s.expr ? ` ${emitExpr(s.expr)}` : ""};\n`;
    case "throw": return `${pad}throw ${emitExpr(s.expr)};\n`;
    case "break": return `${pad}break;\n`;
    case "continue": return `${pad}continue;\n`;
    case "try": {
      const catchPart = s.catchBody !== undefined
        ? `\n${pad}${s.catchVar !== undefined ? `catch (global::System.Exception ${s.catchVar})` : "catch"}\n${pad}{\n${inner(s.catchBody)}${pad}}`
        : "";
      const fin = s.finallyBody !== undefined ? `\n${pad}finally\n${pad}{\n${inner(s.finallyBody)}${pad}}` : "";
      return `${pad}try\n${pad}{\n${inner(s.body)}${pad}}${catchPart}${fin}\n`;
    }
    case "switch": {
      const casePad = opt.indent.repeat(level + 1);
      const parts = s.cases.map((c) => {
        const label = c.test === null ? `${casePad}default:` : `${casePad}case ${emitExpr(c.test)}:`;
        return `${label}\n${emitStatements(c.body, opt, level + 2)}`;
      });
      return `${pad}switch (${emitExpr(s.expr)})\n${pad}{\n${parts.join("")}${pad}}\n`;
    }
    case "block": return `${pad}{\n${inner(s.body)}${pad}}\n`;
  }
}
