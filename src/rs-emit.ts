/**
 * rs-emit — the rust emission path of the polyglot converter
 * (arch-polyglot-rust-microservices.md §10.4/§10.5). MVP shape, honestly
 * documented:
 *
 * THE MECHANICAL TIER DOES NOT EXIST FOR RUST YET. The cs pipeline converts
 * most bodies T1/T2 (type-directed mechanical transpilation, ~5000 lines of
 * machinery built over twelve batches) and reserves T3 fragments for the
 * conversion-resistant residuals. Rust's type system is too far from
 * TypeScript's for that tier to be a first step — ownership, borrowing,
 * Result-typed errors and the closed-value-model discipline are semantic
 * decisions, not syntactic migrations. So for the rust lane the honest
 * starting point is inverted: every converted item is a T3 fragment, and
 * the machinery the pipeline guarantees from day one is the part the
 * doctrine actually sacralizes —
 *
 *   - the fragment ledger keyed by structural hash of TS source text:
 *     source or pipeline drift invalidates the hash, the symbol goes
 *     unresolved and the pipeline STOPS — it never improvises silently;
 *   - the byte-identical verify gate: regeneration diff means the source
 *     changed, the pipeline changed, or a hand-edit happened;
 *   - honest coverage accounting: every module symbol is fragment /
 *     excluded-with-motivation / unresolved — nothing is dropped silently.
 *
 * FRAGMENT GRANULARITY — rust items, not method bodies. The cs fragment is
 * exactly the method body statements because the cs skeleton owns the
 * structure (classes are mandatory containers, signatures derive
 * mechanically from TS types). Rust items are free-standing: the file IS
 * the namespace, and the signature itself carries the semantic port
 * (`text: &str`, `Result<Value, ExtJsonError>` — ownership and error
 * channels that do not exist in the TS type lattice). The rust fragment is
 * therefore the COMPLETE item — doc comments, signature, body — woven at
 * file scope. The skeleton owns what genuinely is file-level structure:
 * the banner, the module documentation, the use block, the support
 * section, the emission order.
 *
 * The mechanical tier for rust — if it ever pays for itself — will grow
 * inside this same lane as a pre-fragment attempt exactly like the cs
 * order, never as a parallel pipeline.
 */
import fs from "node:fs";
import path from "node:path";
import { Project } from "ts-morph";
import type { ConversionTarget } from "./manifest.js";
import { analyzeModule } from "./transpile.js";
import { fingerprintSource } from "./skeleton-emit.js";
import { structuralHash, lookupFragment, loadLedgerForLang } from "./fragments.js";
import type { GenerationFailure, GenerationResult, SymbolCoverage } from "./generate-core.js";
import { RS_SUPPORT_SECTION } from "./rs-support-emit.js";

/**
 * The rust pipeline version — SEPARATE from the cs one by construction.
 * The structural hash input includes the pipeline version, so sharing the
 * constant would couple the lanes falsely: a cs pipeline evolution must
 * never invalidate rust fragments, and vice versa. Bump this when the rust
 * emission shape itself changes — that is exactly what invalidation is for.
 */
export const RS_PIPELINE_VERSION = "0.1.0-rs-w02";

/** reference-repo key → sibling checkout resolution — same input doctrine as the cs lane. */
const REFERENCE_REPOS_RS: Record<string, string> = {
  core: "primebrick-v3-core",
  decimal: "primebrick-decimal",
  dal: "primebrick-dal-v3",
  sdk: "primebrick-v3-sdk",
};

const TARGET_REPOS_RS: Record<string, string> = {
  "core-rs": "primebrick-v3-core-rs",
  "dal-rs": "primebrick-v3-dal-rs",
  "sdk-rs": "primebrick-v3-sdk-rs",
};

function resolveSiblingRs(converterRoot: string, repoName: string): string {
  return path.resolve(converterRoot, "..", repoName);
}

/**
 * Run the rust generation for one target. Pure: returns the text — writing
 * is the caller's decision, exactly like the cs lane (generate writes,
 * verify compares, never mixed).
 */
export function generateTargetRs(converterRoot: string, target: ConversionTarget): GenerationResult | GenerationFailure {
  const errors: string[] = [];
  const refRepoName = REFERENCE_REPOS_RS[target.referenceRepo];
  if (!refRepoName) return { target, errors: [`unknown referenceRepo '${target.referenceRepo}'`] };
  const targetRepoName = TARGET_REPOS_RS[target.targetRepo];
  if (!targetRepoName) return { target, errors: [`unknown targetRepo '${target.targetRepo}'`] };

  const sourcePath = path.join(resolveSiblingRs(converterRoot, refRepoName), target.source);
  if (!fs.existsSync(sourcePath)) return { target, errors: [`source not found: ${sourcePath}`] };
  const sourceText = fs.readFileSync(sourcePath, "utf8");
  const fingerprint = fingerprintSource(sourceText);

  // real-filesystem parsing — the exact mirror of the cs input channel:
  // type definitions live in the reference repo's node_modules and the
  // fingerprinted bytes stay the authoritative text. The ambient-type
  // computation is duplicated boilerplate, not logic — the mirror is
  // commented in generate-core.ts.
  const refRoot = resolveSiblingRs(converterRoot, refRepoName);
  const nmRoot = path.join(refRoot, "node_modules");
  const atTypesDir = path.join(nmRoot, "@types");
  const ambientTypes: string[] = [];
  if (fs.existsSync(atTypesDir)) {
    for (const entry of fs.readdirSync(atTypesDir)) {
      if (!entry.startsWith(".") && !entry.startsWith("@")) ambientTypes.push(entry);
    }
  }
  if (fs.existsSync(path.join(nmRoot, "bun-types"))) ambientTypes.push("bun-types");
  const project = new Project({
    compilerOptions: {
      target: 99, // ESNext — superset-safe, mirrors the cs channel
      strict: true,
      skipLibCheck: true,
      moduleResolution: 99 as never, // NodeNext
      typeRoots: [atTypesDir, nmRoot],
      types: ambientTypes,
    },
  });
  const sf = project.createSourceFile(sourcePath, sourceText, { overwrite: true });
  const analysis = analyzeModule(sf);

  const ledger = loadLedgerForLang(converterRoot, "rs");
  const coverageSymbols: SymbolCoverage[] = [];
  const exclusions = target.exclusions ?? {};

  // ── exported functions — the fragment weave ─────────────────────────
  // Manifest declaration order is the emission order: JSON object key
  // order is insertion-stable, so the manifest owns the file layout
  // deterministically.
  const wovenItems: { readonly placement: string; readonly itemText: string }[] = [];
  for (const fn of analysis.exportedFunctions) {
    const name = fn.getName() ?? "<anonymous>";
    const exclusion = exclusions[name];
    if (exclusion) {
      coverageSymbols.push({ name, status: "excluded", detail: exclusion });
      continue;
    }
    const placement = target.symbols?.[name];
    if (!placement) {
      coverageSymbols.push({ name, status: "unresolved", detail: "no manifest placement — §6.4 requires the mapping be declared" });
      continue;
    }
    const hash = structuralHash(fn.getText(), name, RS_PIPELINE_VERSION);
    const hit = lookupFragment(converterRoot, ledger, hash);
    if (!hit) {
      coverageSymbols.push({
        name,
        status: "unresolved",
        detail: `no rust fragment ledger entry for structural hash ${hash} — the rust lane is fragment-first by design (rs-emit.ts header): the item is ported as a reviewed T3 fragment or the pipeline stops`,
      });
      continue;
    }
    wovenItems.push({ placement, itemText: hit.bodyText });
    coverageSymbols.push({ name, status: "fragment", detail: `T3 fragment woven — rust-ledger hash ${hash} — ${hit.entry.motivation.split(".")[0]}` });
  }

  // ── internal functions — accounted, never silent ────────────────────
  // The rust direct-parse architecture restructures the reference's
  // internal machinery INSIDE the exported items (nested fns) — the
  // exclusion motivation carries exactly where the semantics went.
  for (const fn of analysis.internalFunctions) {
    const name = fn.getName() ?? "<anonymous>";
    const exclusion = exclusions[name];
    if (exclusion) {
      coverageSymbols.push({ name, status: "excluded", detail: exclusion });
    } else {
      coverageSymbols.push({
        name,
        status: "unresolved",
        detail: "internal function outside the rust fragment design — weave its semantics into an item fragment and declare the exclusion with that motivation, or the pipeline stops",
      });
    }
  }

  // ── module consts, interfaces, type aliases — accounted the same way ──
  for (const c of analysis.moduleConsts) {
    const exclusion = exclusions[c.name];
    if (exclusion) {
      coverageSymbols.push({ name: c.name, status: "excluded", detail: exclusion });
    } else {
      coverageSymbols.push({
        name: c.name,
        status: "unresolved",
        detail: `module const '${c.name}' outside the rust fragment design — deterministic data consts have no mechanical tier yet; declare the exclusion or the pipeline stops`,
      });
    }
  }
  for (const iface of analysis.interfaces) {
    const name = iface.getName();
    const exclusion = exclusions[name];
    if (exclusion) {
      coverageSymbols.push({ name, status: "excluded", detail: exclusion });
    } else {
      coverageSymbols.push({
        name,
        status: "unresolved",
        detail: "interface outside the rust fragment design — scanner-state shapes are item-internal in the direct-parse architecture; declare the exclusion or the pipeline stops",
      });
    }
  }
  for (const alias of analysis.typeAliases) {
    const name = alias.getName();
    const exclusion = exclusions[name];
    if (exclusion) {
      coverageSymbols.push({ name, status: "excluded", detail: exclusion });
    } else {
      coverageSymbols.push({
        name,
        status: "unresolved",
        detail: "type alias outside the rust fragment design — declare the exclusion or the pipeline stops",
      });
    }
  }

  // fail-closed: one unresolved symbol anywhere stops the target — the
  // pipeline never emits a partial artifact masquerading as complete.
  const unresolved = coverageSymbols.filter((s) => s.status === "unresolved");
  if (unresolved.length > 0) {
    return {
      target,
      errors: unresolved.map((s) => `symbol '${s.name}' unresolved — ${s.detail}`),
    };
  }

  // ── assembly — deterministic file structure owned by the skeleton ────
  // Sections join with exactly one blank line; every section is stripped of
  // trailing newlines first, so the output shape is deterministic regardless
  // of fragment-file trailing whitespace. The file ends with one newline.
  const banner = [
    "// <auto-generated> by primebrick-v3-polyglot-converter — never hand-edit",
    `// pipeline-version: ${RS_PIPELINE_VERSION}`,
    `// source-sha256: ${fingerprint}`,
    "// regeneration contract: byte-identical verify gate — a diff means the source changed, the pipeline changed, or a hand-edit happened. There is no fourth case.",
  ].join("\n");

  const moduleDoc = [
    "//! ext-json codec — the ONLY sanctioned parse/serialize path for Primebrick",
    "//! wire payloads. Conversion of `primebrick-v3-core/src/ext-json.ts`.",
    "//!",
    "//! Rust architecture note (ledgered in the conversion manifest): the",
    "//! reference three-stage pipeline (validateStrict → JSON.parse → bigintWalk)",
    "//! exists because JavaScript materializes before typing. No native JSON",
    "//! engine exists here — serde is banned by doctrine — so validation is the",
    "//! exact port of the reference scanner (error positions byte-identical by",
    "//! construction) and materialization is a direct typed parse: each number",
    "//! token types itself by the same rule, no flags/walk alignment needed.",
    "//!",
    "//! The support section (ordered object, closed value model, contract error)",
    "//! is deterministic emitter-owned template text — the exact mirror of the",
    "//! cs lane shape, where the support types live inside the generated file.",
    "",
    "use num_bigint::BigInt;",
    "use std::fmt;",
  ].join("\n");

  const weaveMarker = "// ════════════════════════ converted items — T3 fragment weave ════════════════════════";

  const sections: string[] = [banner, moduleDoc];
  if (target.supportOwner === true) sections.push(RS_SUPPORT_SECTION);
  sections.push(weaveMarker);
  for (const item of wovenItems) sections.push(item.itemText);

  const emittedText = sections.map((s) => s.replace(/\n+$/, "")).join("\n\n") + "\n";
  const outputPath = path.join(resolveSiblingRs(converterRoot, targetRepoName), target.targetFile);
  return {
    target,
    emittedText,
    outputPath,
    coverage: { source: target.source, targetFile: target.targetFile, symbols: coverageSymbols },
  };
}
