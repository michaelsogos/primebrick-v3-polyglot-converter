/**
 * generate-core — the shared generation pipeline behind generate/verify/
 * coverage (§6.2/§6.7). The three commands are views over ONE generation
 * function, so they can never drift apart: verify regenerates what generate
 * writes; coverage reports what generation resolved.
 */
import fs from "node:fs";
import path from "node:path";
import { Project } from "ts-morph";
import type { ConversionManifest, ConversionTarget } from "./manifest.js";
import { analyzeModule, mapType } from "./transpile.js";
import { emitSkeleton, fingerprintSource, type MemberEmission } from "./skeleton-emit.js";
import { convertFunctionBody, restructureClosures, internalSignature } from "./convert-module.js";
import { ConversionUnsupported } from "./convert-expr.js";
import { convertInterfaceToClass, EXT_JSON_OBJECT_TYPE, EXT_JSON_EXCEPTION_TYPE, ENGINE_HELPERS, INT_BOX_TYPE } from "./support-emit.js";
import { emitStatements } from "./csharp-emit.js";
import { structuralHash, loadLedger, lookupFragment } from "./fragments.js";

export const PIPELINE_VERSION = "0.1.0-w01";

/** reference-repo key → sibling checkout resolution (§6.2 input). */
const REFERENCE_REPOS: Record<string, string> = {
  core: "primebrick-v3-core",
  decimal: "primebrick-decimal",
  dal: "primebrick-dal-v3",
  sdk: "primebrick-v3-sdk",
};

const TARGET_REPOS: Record<string, string> = {
  "core-cs": "primebrick-v3-core-cs",
  "dal-cs": "primebrick-v3-dal-cs",
  "sdk-cs": "primebrick-v3-sdk-cs",
};

export interface SymbolCoverage {
  readonly name: string;
  readonly status: "converted" | "fragment" | "shell-native" | "excluded" | "unresolved";
  readonly detail?: string;
}

export interface TargetCoverage {
  readonly source: string;
  readonly targetFile: string;
  readonly symbols: readonly SymbolCoverage[];
}

export interface GenerationResult {
  readonly target: ConversionTarget;
  readonly csharpText: string;
  readonly outputPath: string;
  readonly coverage: TargetCoverage;
}

export interface GenerationFailure {
  readonly target: ConversionTarget;
  readonly errors: readonly string[];
}

function resolveSibling(converterRoot: string, repoName: string): string {
  return path.resolve(converterRoot, "..", repoName);
}

/**
 * Run the full generation for one target. Pure: returns the text — writing
 * is the caller's decision (generate writes, verify compares, never mixed).
 */
export function generateTarget(converterRoot: string, target: ConversionTarget): GenerationResult | GenerationFailure {
  const errors: string[] = [];
  const refRepoName = REFERENCE_REPOS[target.referenceRepo];
  if (!refRepoName) return { target, errors: [`unknown referenceRepo '${target.referenceRepo}'`] };
  const targetRepoName = TARGET_REPOS[target.targetRepo];
  if (!targetRepoName) return { target, errors: [`unknown targetRepo '${target.targetRepo}'`] };

  const sourcePath = path.join(resolveSibling(converterRoot, refRepoName), target.source);
  if (!fs.existsSync(sourcePath)) return { target, errors: [`source not found: ${sourcePath}`] };
  const sourceText = fs.readFileSync(sourcePath, "utf8");
  const fingerprint = fingerprintSource(sourceText);

  const project = new Project({ useInMemoryFileSystem: true });
  const sf = project.createSourceFile(target.source, sourceText);
  const analysis = analyzeModule(sf);

  const coverageSymbols: SymbolCoverage[] = [];
  const members: MemberEmission[] = [];

  // conversion context sets — the module shape drives every type-directed rule.
  const internalNames = new Set(analysis.internalFunctions.map((f) => f.getName() ?? "").filter((n) => n.length > 0));
  const constNames = new Set(analysis.moduleConsts.filter((c) => !c.isExternalEngineBinding).map((c) => c.name));
  const ifaceNames = new Set(analysis.interfaces.map((i) => i.getName()));
  const ledger = loadLedger(converterRoot);
  const auxTypes: string[] = [];
  const internalMethods: string[] = [];
  const bodyTextScan: string[] = [];

  // ── internal functions first — the exported bodies may depend on their
  // conversion artifacts (state classes, boxes) existing in the scan set. ──
  for (const fn of analysis.internalFunctions) {
    const name = fn.getName() ?? "<anonymous>";
    try {
      const hasClosures = (fn.getBodyOrThrow() as import("ts-morph").Block).getStatements()
        .some((s) => s.getKindName() === "VariableStatement"
          && (s as import("ts-morph").VariableStatement).getDeclarations().some((d) => d.getInitializer()?.getKindName() === "ArrowFunction"));
      if (hasClosures) {
        // T2-closures restructuring — the ratified tokenizer shape.
        const r = restructureClosures(fn, constNames, internalNames, ifaceNames);
        auxTypes.push(r.stateClassText);
        const bodyText = emitStatements(r.outerBody, { indent: "    " }, 2);
        internalMethods.push(`    ${internalSignature(fn)}\n    {\n${bodyText}    }\n`);
        bodyTextScan.push(bodyText, r.stateClassText);
        coverageSymbols.push({ name, status: "converted", detail: "T2-closures restructuring — state-bearing private class" });
      } else {
        const body = convertFunctionBody(fn, constNames, internalNames, ifaceNames);
        const bodyText = emitStatements(body, { indent: "    " }, 2);
        internalMethods.push(`    ${internalSignature(fn)}\n    {\n${bodyText}    }\n`);
        bodyTextScan.push(bodyText);
        coverageSymbols.push({ name, status: "converted" });
      }
    } catch (e) {
      if (e instanceof ConversionUnsupported) {
        coverageSymbols.push({ name, status: "unresolved", detail: e.message });
      } else throw e;
    }
  }

  for (const fn of analysis.exportedFunctions) {
    const name = fn.getName() ?? "<anonymous>";
    const placement = target.symbols?.[name];
    if (!placement) {
      coverageSymbols.push({ name, status: "unresolved", detail: "no manifest placement — §6.4 requires the mapping be declared" });
      continue;
    }
    const parameters: { name: string; csType: string; optional: boolean }[] = [];
    let paramsResolved = true;
    for (const p of fn.getParameters()) {
      const typeText = p.getTypeNode()?.getText() ?? "unknown";
      const csType = mapType(typeText);
      if (!csType) {
        coverageSymbols.push({ name, status: "unresolved", detail: `parameter '${p.getName()}' type '${typeText}' has no §6.4 mapping` });
        paramsResolved = false;
        break;
      }
      // TS optional value-typed param → C# nullable with null default — the
      // absence channel is part of the wire contract, never a bare 0/false.
      const nullable = p.isOptional() && ["double", "bool", "int", "long"].includes(csType) ? `${csType}?` : csType;
      parameters.push({ name: p.getName(), csType: nullable, optional: p.isOptional() });
    }
    if (!paramsResolved) continue;

    // return type: TS generics with defaults (extJsonParse<T = unknown>) are
    // type theater over the dynamic wire tree — the ratified value model is
    // object?; the generic is dropped, ledgered as a conversion decision.
    const returnText = fn.getReturnTypeNode()?.getText() ?? "unknown";
    const effectiveReturn = fn.getTypeParameters().length > 0 ? "unknown" : returnText;
    const returnType = mapType(effectiveReturn);
    if (!returnType) {
      coverageSymbols.push({ name, status: "unresolved", detail: `return type '${returnText}' has no §6.4 mapping` });
      continue;
    }

    // TSDoc carriage: the reference documentation IS the contract text —
    // the conversion carries it verbatim into XML doc lines.
    const docLines: string[] = [];
    const jsdocs = fn.getJsDocs();
    if (jsdocs.length > 0) {
      docLines.push("<summary>");
      const desc = jsdocs[0]!.getDescription();
      for (const line of desc.split("\n")) {
        const clean = line.trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        if (clean.length > 0) docLines.push(clean);
      }
      docLines.push("</summary>");
    }

    // body conversion — T1/T2 first; conversion-resistant residuals fall to
    // the T3 fragment ledger, keyed by structural hash. Never improvised.
    let body: MemberEmission["body"] = null;
    let rawBody: string | undefined;
    let unresolvedReason = "body conversion pending";
    try {
      body = convertFunctionBody(fn, constNames, internalNames, ifaceNames);
      bodyTextScan.push(emitStatements(body, { indent: "    " }, 2));
      coverageSymbols.push({ name, status: "converted" });
    } catch (e) {
      if (e instanceof ConversionUnsupported) {
        const hash = structuralHash(fn.getText(), name, PIPELINE_VERSION);
        const hit = lookupFragment(converterRoot, ledger, hash);
        if (hit) {
          rawBody = hit.bodyText;
          bodyTextScan.push(hit.bodyText);
          coverageSymbols.push({ name, status: "fragment", detail: `T3 fragment woven — ledger hash ${hash} — ${hit.entry.motivation.split(".")[0]}` });
        } else {
          unresolvedReason = `${e.message} — no fragment ledger entry for structural hash ${hash}`;
          coverageSymbols.push({ name, status: "unresolved", detail: unresolvedReason });
        }
      } else throw e;
    }
    members.push({ placement, parameters, returnType, body, rawBody, unresolvedReason, docLines });
  }

  // engine-binding consts — excluded by construction, counted honestly.
  for (const c of analysis.moduleConsts) {
    if (c.isExternalEngineBinding) {
      coverageSymbols.push({ name: c.name, status: "excluded", detail: "host-engine serialization binding — replaced by the target-platform serializer seam (T3 fragment candidate)" });
    }
  }

  // support-type assembly — deterministic scan of everything emitted: an
  // idiom's support lands exactly when the conversion used it. Dead support
  // code is impossible by construction.
  const scanText = bodyTextScan.join("\n") + members.map((m) => m.rawBody ?? "").join("\n");
  const supportTypes: string[] = [];
  if (scanText.includes("ExtJsonObject") || scanText.includes("__MaterializeNative")) supportTypes.push(EXT_JSON_OBJECT_TYPE);
  if (scanText.includes("ExtJsonException")) supportTypes.push(EXT_JSON_EXCEPTION_TYPE);
  const engineHelpers = scanText.includes("__MaterializeNative") || scanText.includes("__IsSafeInteger") ? ENGINE_HELPERS : undefined;
  const auxFinal = [...auxTypes];
  if (scanText.includes("IntBox")) auxFinal.unshift(INT_BOX_TYPE);
  const helperTypes: string[] = [];
  for (const iface of analysis.interfaces) {
    if (scanText.includes(iface.getName())) helperTypes.push(convertInterfaceToClass(iface));
  }

  const csharpText = emitSkeleton({
    targetNamespace: target.targetNamespace,
    sourceFingerprint: fingerprint,
    pipelineVersion: PIPELINE_VERSION,
    analysis,
    members,
    helperTypes,
    supportTypes,
    engineHelpers,
    internalMethods,
    auxTypes: auxFinal,
  });

  const outputPath = path.join(resolveSibling(converterRoot, targetRepoName), target.targetFile);
  return {
    target,
    csharpText,
    outputPath,
    coverage: { source: target.source, targetFile: target.targetFile, symbols: coverageSymbols },
  };
}

export function isFailure(r: GenerationResult | GenerationFailure): r is GenerationFailure {
  return "errors" in r;
}

export function generateAll(converterRoot: string, manifest: ConversionManifest): { results: GenerationResult[]; failures: GenerationFailure[] } {
  const results: GenerationResult[] = [];
  const failures: GenerationFailure[] = [];
  for (const target of manifest.targets) {
    const r = generateTarget(converterRoot, target);
    if (isFailure(r)) failures.push(r);
    else results.push(r);
  }
  return { results, failures };
}
