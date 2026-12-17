/**
 * Shared manifest loading for generate/verify — the fail-closed contract lives here
 * so the two commands can never drift apart (§10.3: "generate/verify fail-closed
 * se il mapping manca").
 */
import fs from "node:fs";
import path from "node:path";
import { validateManifest, type ConversionManifest } from "./manifest.js";

export type ManifestLoad =
  | { readonly state: "loaded"; readonly manifest: ConversionManifest }
  | { readonly state: "no-targets" }
  | { readonly state: "invalid"; readonly errors: readonly string[] };

export function loadManifest(root: string): ManifestLoad {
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
  if (v.manifest.targets.length === 0) return { state: "no-targets" };
  return { state: "loaded", manifest: v.manifest };
}

/** The exact fail-closed contract phrase — §10.3 exit spec quotes it verbatim. */
export const NO_TARGETS_MESSAGE = "no conversion targets";
