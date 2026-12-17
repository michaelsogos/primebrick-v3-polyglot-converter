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
  readonly status: "converted" | "shell-native" | "excluded" | "unresolved";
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

    // body conversion — the walking skeleton emits the honest unresolved
    // seam; T1/T2 transforms land incrementally measured by coverage.
    coverageSymbols.push({ name, status: "unresolved", detail: "body conversion engine pending — walking skeleton" });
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
    members.push({ placement, parameters, returnType, body: null, unresolvedReason: "body conversion engine pending — walking skeleton", docLines });
  }

  // engine-binding consts — excluded by construction, counted honestly.
  for (const c of analysis.moduleConsts) {
    if (c.isExternalEngineBinding) {
      coverageSymbols.push({ name: c.name, status: "excluded", detail: "host-engine serialization binding — replaced by the target-platform serializer seam (T3 fragment candidate)" });
    }
  }

  const csharpText = emitSkeleton({
    targetNamespace: target.targetNamespace,
    sourceFingerprint: fingerprint,
    pipelineVersion: PIPELINE_VERSION,
    analysis,
    members,
    helperTypes: [],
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
