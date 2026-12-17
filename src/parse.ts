/**
 * Minimal ts-morph parse (§10.3.4) — fills the v0 IR from one TS source file.
 * Scope honesty: top-level functions and interfaces only; classes, enums,
 * type aliases, const arrows and everything else lands in `unsupported` —
 * the coverage report counts them, so skeleton coverage is measured never assumed.
 */
import { Project, SyntaxKind } from "ts-morph";
import type { IrModule, IrFunction, IrInterface, IrUnsupported } from "./ir.js";

export function parseToIr(sourcePath: string, sourceText: string): IrModule {
  const project = new Project({ useInMemoryFileSystem: true });
  const sf = project.createSourceFile(sourcePath, sourceText);

  const functions: IrFunction[] = sf.getFunctions().map((fn) => ({
    kind: "function" as const,
    name: fn.getName() ?? "<anonymous>",
    exported: fn.isExported(),
    parameters: fn.getParameters().map((p) => ({
      name: p.getName(),
      typeText: p.getTypeNode()?.getText() ?? "unknown",
      optional: p.isOptional(),
    })),
    returnTypeText: fn.getReturnTypeNode()?.getText() ?? "inferred",
    bodyText: fn.getBodyText() ?? "",
  }));

  const interfaces: IrInterface[] = sf.getInterfaces().map((i) => ({
    kind: "interface" as const,
    name: i.getName(),
    exported: i.isExported(),
    properties: i.getProperties().map((p) => ({
      name: p.getName(),
      typeText: p.getTypeNode()?.getText() ?? "unknown",
      optional: p.hasQuestionToken(),
      readonly: p.isReadonly(),
    })),
  }));

  const modeled = new Set<number>();
  for (const fn of sf.getFunctions()) modeled.add(fn.getStart());
  for (const i of sf.getInterfaces()) modeled.add(i.getStart());

  const unsupported: IrUnsupported[] = [];
  for (const st of sf.getStatements()) {
    if (modeled.has(st.getStart())) continue;
    if (st.getKind() === SyntaxKind.ImportDeclaration || st.getKind() === SyntaxKind.ExportDeclaration) continue;
    const named = st as { getName?: () => string | undefined };
    unsupported.push({
      kind: st.getKindName(),
      name: typeof named.getName === "function" ? (named.getName() ?? "<unnamed>") : "<unnamed>",
    });
  }

  return { sourcePath, functions, interfaces, unsupported };
}
