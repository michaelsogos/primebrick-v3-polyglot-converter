/**
 * fragments — the T3 fragment ledger (§6.5/§6.6).
 *
 * T3 fragments are LLM-synthesized bodies for conversion-resistant residuals
 * — small, well-delimited, woven into the deterministic skeleton. The ledger
 * makes them SHRINKING and deterministic: every accepted fragment is keyed
 * by the structural hash of the TS function text + pipeline version. Source
 * or pipeline drift invalidates the hash → the symbol goes unresolved and
 * the pipeline stops. It never improvises silently.
 *
 * The fragment cannot add classes, methods, imports or change the signature:
 * it is exactly the method body statements, woven verbatim.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export interface FragmentEntry {
  readonly module: string;
  readonly symbol: string;
  readonly fragmentFile: string;
  readonly motivation: string;
  readonly pipelineVersion: string;
}

export interface FragmentLedger {
  readonly entries: Readonly<Record<string, FragmentEntry>>;
}

export function structuralHash(functionText: string, symbol: string, pipelineVersion: string): string {
  return createHash("sha256").update(`${pipelineVersion}\n${symbol}\n${functionText}`, "utf8").digest("hex").slice(0, 16);
}

export function loadLedger(converterRoot: string): FragmentLedger {
  const p = path.join(converterRoot, "fragment-ledger.json");
  if (!fs.existsSync(p)) return { entries: {} };
  return { entries: (JSON.parse(fs.readFileSync(p, "utf8")) as { entries: Record<string, FragmentEntry> }).entries ?? {} };
}

/** ledger lookup — the fragment body text or null. Never throws: absence is data. */
export function lookupFragment(converterRoot: string, ledger: FragmentLedger, hash: string): { readonly bodyText: string; readonly entry: FragmentEntry } | null {
  const entry = ledger.entries[hash];
  if (!entry) return null;
  const fragmentPath = path.join(converterRoot, entry.fragmentFile);
  if (!fs.existsSync(fragmentPath)) return null;
  return { bodyText: fs.readFileSync(fragmentPath, "utf8"), entry };
}

/**
 * Lane-aware ledger loading (RS-W02) — the rust lane keeps its own ledger
 * file so the two lanes evolve independently: same structural-hash formula,
 * separate namespaces. The cs file keeps its original name — backward
 * compatibility is byte-exact. A hash collision across lanes is impossible
 * to exploit wrongly because each lane only ever reads its own file.
 */
export function loadLedgerForLang(converterRoot: string, lang: "cs" | "rs" | "go"): FragmentLedger {
  if (lang === "cs") return loadLedger(converterRoot);
  // the lane ledger file names are the lane namespaces — cs keeps the original
  // unsuffixed file (backward compatibility byte-exact), every other lane
  // carries its suffix. A hash collision across lanes is impossible to exploit
  // wrongly because each lane only ever reads its own file.
  const p = path.join(converterRoot, `fragment-ledger-${lang}.json`);
  if (!fs.existsSync(p)) return { entries: {} };
  return { entries: (JSON.parse(fs.readFileSync(p, "utf8")) as { entries: Record<string, FragmentEntry> }).entries ?? {} };
}
