/**
 * Shared manifest loading for generate/verify — the fail-closed contract lives here
 * so the two commands can never drift apart (§10.3: "generate/verify fail-closed
 * se il mapping manca").
 */
import fs from "node:fs";
import path from "node:path";
import { validateManifest, type ConversionManifest } from "./manifest.js";

/** The conversion lanes the pipeline knows — mirrors ConversionTarget.lang. */
export type Lang = "cs" | "rs" | "go";

export type LangArg =
  | { readonly ok: true; readonly lang: Lang }
  | { readonly ok: false; readonly error: string };

/**
 * `--lang` CLI parsing — ONE implementation shared by generate/verify/coverage
 * so the three commands can never drift (the same doctrine as loadManifest).
 * No flag means "cs" — byte-identical backward compatibility. Unknown or
 * malformed arguments are rejected fail-closed: silently ignoring a typo'd
 * flag is how a cs verification masquerades as an rs one (RS-W00 RED proof:
 * before this gate `--lang rs` was ignored and the cs targets verified).
 */
export function parseLangArg(argv: readonly string[]): LangArg {
  const args = argv.filter((a) => a !== "--");
  if (args.length === 0) return { ok: true, lang: "cs" };
  // length-guarded destructuring — noUncheckedIndexedAccess never narrows
  // index access by length, so the values bind once, typed, before the tests.
  const [first, second] = args;
  if (args.length === 2 && first === "--lang") {
    if (second === "cs" || second === "rs" || second === "go") return { ok: true, lang: second };
    return { ok: false, error: `--lang must be exactly "cs", "rs" or "go" — got "${second}"` };
  }
  if (args.length === 1 && first !== undefined && first.startsWith("--lang=")) {
    const v = first.slice("--lang=".length);
    if (v === "cs" || v === "rs" || v === "go") return { ok: true, lang: v };
    return { ok: false, error: `--lang must be exactly "cs", "rs" or "go" — got "${v}"` };
  }
  return { ok: false, error: `unrecognized arguments: ${args.join(" ")} — the only accepted flag is --lang cs|rs|go` };
}

export type ManifestLoad =
  | { readonly state: "loaded"; readonly manifest: ConversionManifest }
  | { readonly state: "no-targets" }
  | { readonly state: "invalid"; readonly errors: readonly string[] };

export function loadManifest(root: string, lang: Lang = "cs"): ManifestLoad {
  const file = path.join(root, "conversion-manifest.json");
  if (!fs.existsSync(file)) return { state: "no-targets" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    return { state: "invalid", errors: [`manifest is not valid JSON: ${(e as Error).message}`] };
  }
  const v = validateManifest(parsed);
  if (!v.ok) return { state: "invalid", errors: v.errors };
  // Lane filtering — absent target.lang means "cs" (backward compatibility,
  // ratified in the manifest schema). A lane with zero declared targets is
  // exactly the fail-closed condition: never an empty success.
  const laneTargets = v.manifest.targets.filter((t) => (t.lang ?? "cs") === lang);
  if (laneTargets.length === 0) return { state: "no-targets" };
  return { state: "loaded", manifest: { ...v.manifest, targets: laneTargets } };
}

/** The exact fail-closed contract phrase — §10.3 exit spec quotes it verbatim. */
export const NO_TARGETS_MESSAGE = "no conversion targets";

/**
 * The coverage report file of a lane — one per lane, never shared: running
 * one lane's generate/coverage must never clobber the other lane's truth.
 * The cs lane keeps the original filename (backward compatibility is
 * byte-exact); the rs lane carries its suffix. (RS-W02 — the collision was
 * found empirically on the first rs generate run.)
 */
export function coverageReportFile(lang: Lang): string {
  return lang === "cs" ? "coverage-report.json" : `coverage-report-${lang}.json`;
}
