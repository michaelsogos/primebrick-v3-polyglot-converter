/**
 * go-emit — the go emission path of the polyglot converter
 * (arch-polyglot-go-microservices.md GO-W03, D-W03-1). Structural mirror of
 * the rust emission path (rs-emit.ts) — the two fragment-first lanes share
 * the input channel doctrine, the weave mechanics and the coverage honesty,
 * never the emitted bytes:
 *
 * THE MECHANICAL TIER DOES NOT EXIST FOR GO YET. The cs pipeline converts
 * most bodies T1/T2 (type-directed mechanical transpilation, thousands of
 * lines of machinery built over dozens of batches) and reserves T3 fragments
 * for the conversion-resistant residuals. The honest starting point for the
 * go lane is the rust one, for the same structural reason: the value the
 * doctrine actually sacralizes is independent of the conversion tier —
 *
 *   - the fragment ledger keyed by structural hash of TS source text:
 *     source or pipeline drift invalidates the hash, the symbol goes
 *     unresolved and the pipeline STOPS — it never improvises silently;
 *   - the byte-identical verify gate: regeneration diff means the source
 *     changed, the pipeline changed, or a hand-edit happened;
 *   - honest coverage accounting: every module symbol is fragment /
 *     excluded-with-motivation / unresolved — nothing is dropped silently.
 *
 * FRAGMENT GRANULARITY — go items, not method bodies. Go shares the rust
 * topology that matters here: items are free-standing at package scope, no
 * class container exists, and the signature itself carries the semantic
 * port (`(Value, error)` multiple-return channels, the typed closed value
 * model). The go fragment is therefore the COMPLETE item — doc comments,
 * signature, body — woven at file scope, and it may carry additional
 * file-scope helper items when the port factors shared machinery out of
 * the reference body (the parser state machine of the ext-json port is the
 * canonical case) — the bundling is documented in the entry motivation, and
 * the hash still anchors the semantic owner.
 *
 * The mechanical tier for go — if it ever pays for itself — will grow
 * inside this same lane as a pre-fragment attempt exactly like the cs
 * order, never as a parallel pipeline (D-W03-1).
 *
 * Duplication honesty: the weave logic below mirrors rs-emit.ts nearly
 * verbatim — same inventory scan, same sort, same fail-closed accounting.
 * The mirror is deliberate, exactly like the ambient-type computation the
 * rs lane mirrored from cs: the abstraction, if a fourth fragment-lane
 * ever arrives, will be evident in the diff of two proven lanes — never
 * invented upfront over one.
 */
import fs from "node:fs";
import path from "node:path";
import { Project } from "ts-morph";
import type { ConversionTarget } from "./manifest.js";
import { analyzeModule } from "./transpile.js";
import { fingerprintSource } from "./skeleton-emit.js";
import { structuralHash, lookupFragment, loadLedgerForLang } from "./fragments.js";
import type { GenerationFailure, GenerationResult, SymbolCoverage } from "./generate-core.js";
import { GO_SUPPORT_SECTION } from "./go-support-emit.js";

/**
 * The go pipeline version — SEPARATE from the cs and rs ones by construction.
 * The structural hash input includes the pipeline version, so sharing the
 * constant would couple the lanes falsely: a cs or rs pipeline evolution
 * must never invalidate go fragments, and vice versa. Bump this when the go
 * emission shape itself changes — that is exactly what invalidation is for.
 */
export const GO_PIPELINE_VERSION = "0.1.0-go-w03";

/** reference-repo key → sibling checkout resolution — same input doctrine as the other lanes. */
const REFERENCE_REPOS_GO: Record<string, string> = {
  core: "primebrick-v3-core",
  decimal: "primebrick-decimal",
  dal: "primebrick-dal-v3",
  sdk: "primebrick-v3-sdk",
};

const TARGET_REPOS_GO: Record<string, string> = {
  "core-go": "primebrick-v3-core-go",
  "dal-go": "primebrick-v3-dal-go",
  "sdk-go": "primebrick-v3-sdk-go",
};

function resolveSiblingGo(converterRoot: string, repoName: string): string {
  return path.resolve(converterRoot, "..", repoName);
}

/**
 * Run the go generation for one target. Pure: returns the text — writing
 * is the caller's decision, exactly like the other lanes (generate writes,
 * verify compares, never mixed).
 */
export function generateTargetGo(converterRoot: string, target: ConversionTarget): GenerationResult | GenerationFailure {
  const errors: string[] = [];
  const refRepoName = REFERENCE_REPOS_GO[target.referenceRepo];
  if (!refRepoName) return { target, errors: [`unknown referenceRepo '${target.referenceRepo}'`] };
  const targetRepoName = TARGET_REPOS_GO[target.targetRepo];
  if (!targetRepoName) return { target, errors: [`unknown targetRepo '${target.targetRepo}'`] };

  const sourcePath = path.join(resolveSiblingGo(converterRoot, refRepoName), target.source);
  if (!fs.existsSync(sourcePath)) return { target, errors: [`source not found: ${sourcePath}`] };
  const sourceText = fs.readFileSync(sourcePath, "utf8");
  const fingerprint = fingerprintSource(sourceText);

  // real-filesystem parsing — the exact mirror of the cs/rs input channel:
  // the fingerprinted bytes stay the authoritative text, and the type
  // environment is computed from the reference repo's node_modules so the
  // channel can never silently degrade when the mechanical tier arrives.
  // Duplicated boilerplate, not logic — see the rs-emit.ts mirror note.
  const refRoot = resolveSiblingGo(converterRoot, refRepoName);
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
      target: 99, // ESNext — superset-safe, mirrors the cs/rs channel
      strict: true,
      skipLibCheck: true,
      moduleResolution: 99 as never, // NodeNext
      typeRoots: [atTypesDir, nmRoot],
      types: ambientTypes,
    },
  });
  const sf = project.createSourceFile(sourcePath, sourceText, { overwrite: true });
  const analysis = analyzeModule(sf);

  const ledger = loadLedgerForLang(converterRoot, "go");
  const coverageSymbols: SymbolCoverage[] = [];
  const exclusions = target.exclusions ?? {};

  // ── the unified source-order weave (mirror of the rs RS-W03 weave) ───
  // Every declarable symbol of the module is accounted exactly once, in TS
  // source order — the emission order IS the reference layout, the most
  // honest deterministic order there is. The mechanism is uniform across
  // kinds because go items are free-standing: a fragment is complete item
  // text woven at file scope regardless of whether the source symbol is a
  // function, a const, an interface, a class or a type alias. A fragment may
  // carry additional file-scope helper items when the port factors shared
  // machinery out of the reference body — the bundling is documented in the
  // entry motivation, and the hash still anchors the semantic owner. Symbols
  // whose semantics genuinely evaporate in the port (type-level sizes,
  // host-engine bindings, runtime machinery) are excluded with motivation —
  // anything else is unresolved and the pipeline stops.
  interface Weavable {
    readonly name: string;
    readonly position: number;
    readonly hashText: string;
    readonly kind: string;
  }
  const weavables: Weavable[] = [];
  for (const fn of analysis.exportedFunctions) {
    weavables.push({ name: fn.getName() ?? "<anonymous>", position: fn.getStart(), hashText: fn.getText(), kind: "exported function" });
  }
  for (const fn of analysis.internalFunctions) {
    weavables.push({ name: fn.getName() ?? "<anonymous>", position: fn.getStart(), hashText: fn.getText(), kind: "internal function" });
  }
  for (const c of analysis.moduleConsts) {
    if (!c.declarationText) continue;
    weavables.push({ name: c.name, position: c.position ?? 0, hashText: c.declarationText, kind: "module const" });
  }
  for (const iface of analysis.interfaces) {
    weavables.push({ name: iface.getName(), position: iface.getStart(), hashText: iface.getText(), kind: "interface" });
  }
  for (const cls of analysis.classes) {
    weavables.push({ name: cls.getName() ?? "<anonymous>", position: cls.getStart(), hashText: cls.getText(), kind: "class" });
  }
  for (const alias of analysis.typeAliases) {
    weavables.push({ name: alias.getName(), position: alias.getStart(), hashText: alias.getText(), kind: "type alias" });
  }
  weavables.sort((a, b) => a.position - b.position);

  const wovenItems: { readonly placement: string; readonly itemText: string }[] = [];
  for (const w of weavables) {
    const exclusion = exclusions[w.name];
    if (exclusion) {
      coverageSymbols.push({ name: w.name, status: "excluded", detail: exclusion });
      continue;
    }
    const placement = target.symbols?.[w.name];
    if (!placement) {
      coverageSymbols.push({ name: w.name, status: "unresolved", detail: "no manifest placement — §6.4 requires the mapping be declared" });
      continue;
    }
    const hash = structuralHash(w.hashText, w.name, GO_PIPELINE_VERSION);
    const hit = lookupFragment(converterRoot, ledger, hash);
    if (!hit) {
      coverageSymbols.push({
        name: w.name,
        status: "unresolved",
        detail: `no go fragment ledger entry for structural hash ${hash} (${w.kind}) — the go lane is fragment-first by design (go-emit.ts header): the item is ported as a reviewed T3 fragment or the pipeline stops`,
      });
      continue;
    }
    wovenItems.push({ placement, itemText: hit.bodyText });
    coverageSymbols.push({ name: w.name, status: "fragment", detail: `T3 fragment woven — go-ledger hash ${hash} — ${hit.entry.motivation.split(".")[0]}` });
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
  // Go note: the banner is comment text, so it may precede the package
  // clause — the clause itself is manifest-owned preamble data (the module
  // head carries the package documentation and the import block, which no
  // mechanical derivation can invent — admission-pinned module bindings
  // included — exactly like the rust use block).
  const banner = [
    "// <auto-generated> by primebrick-v3-polyglot-converter — never hand-edit",
    `// pipeline-version: ${GO_PIPELINE_VERSION}`,
    `// source-sha256: ${fingerprint}`,
    "// regeneration contract: byte-identical verify gate — a diff means the source changed, the pipeline changed, or a hand-edit happened. There is no fourth case.",
  ].join("\n");

  // the module head is manifest-owned data (package documentation, the
  // package clause and the import block, blank lines as empty strings) —
  // mirrored byte-exactly, never derived.
  const moduleDoc = (target.preamble ?? []).join("\n");

  const weaveMarker = "// ════════════════════════ converted items — T3 fragment weave ════════════════════════";

  const sections: string[] = [banner, moduleDoc];
  if (target.supportOwner === true) sections.push(GO_SUPPORT_SECTION);
  sections.push(weaveMarker);
  for (const item of wovenItems) sections.push(item.itemText);

  const emittedText = sections.map((s) => s.replace(/\n+$/, "")).join("\n\n") + "\n";
  const outputPath = path.join(resolveSiblingGo(converterRoot, targetRepoName), target.targetFile);
  return {
    target,
    emittedText,
    outputPath,
    coverage: { source: target.source, targetFile: target.targetFile, symbols: coverageSymbols },
  };
}
