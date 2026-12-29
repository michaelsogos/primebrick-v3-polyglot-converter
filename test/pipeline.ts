/**
 * CS-W64 — the shared memoized pipeline fixture. The end-user fact this
 * module encodes: the conversion pipeline (31 targets, ~42s of pure CPU
 * measured cold, ~20s warm) is deterministic for fixed inputs — the verify
 * gate proves byte-identity — so running it once per suite process is
 * semantically identical to running it once per test. Before this module
 * every spec file re-ran the full pipeline inside every test: a 3-test
 * file measured 84s of which ~80s was the same generation repeated three
 * times, and the suite hit the 2400s timeout at 109/200 tests.
 *
 * Why module-level memoization is safe here, enumerated against the census:
 *  - generateAll is synchronous and pure in-memory (zero writeFile in
 *    generate-core.ts) — the memo fill is atomic in single-threaded JS and
 *    suppresses no side effect;
 *  - zero mutations on the returned results exist anywhere in the suite
 *    (grep-censused) — sharing the object graph breaks no test isolation;
 *  - bun test runs all files in ONE process with a shared module graph
 *    (measured probe: same pid, module state shared across files) — the
 *    memo therefore spans the whole suite run. If the process model ever
 *    changes the outcome degrades to per-file memoization — performance,
 *    never correctness.
 *  - the memo caches the OUTCOME including failures: the per-test
 *    assertions downstream re-evaluate on every call, so even in a broken
 *    generation every test fails exactly like today — the pipeline still
 *    runs once.
 *
 * The precedent is lane-native: syntax-validity-batch.test.ts:73 memoizes
 * its docker harvest the same way. The memo lives in the TEST layer by
 * doctrine — the production machinery (src/) never caches silently.
 */
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadManifest } from "../src/shared.js";
import { generateAll } from "../src/generate-core.js";
import type { ConversionManifest } from "../src/manifest.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

interface PipelineOutcome {
  manifest: ConversionManifest;
  results: ReturnType<typeof generateAll>["results"];
  failures: ReturnType<typeof generateAll>["failures"];
  nativeCoverages: ReturnType<typeof generateAll>["nativeCoverages"];
}

let memoized: PipelineOutcome | undefined;

/** The full conversion pipeline, executed at most once per suite process.
 *  The failure outcome is part of the memo — never thrown here — so every
 *  consuming test re-asserts it downstream with its own byte-identical
 *  message, in failure mode exactly like the unmemoized shape. */
export function generatePipeline(): PipelineOutcome {
  if (!memoized) {
    const load = loadManifest(root);
    if (load.state !== "loaded") {
      throw new Error(`manifest must load — the spec never tests a broken pipeline (state: ${load.state})`);
    }
    const { results, failures, nativeCoverages } = generateAll(root, load.manifest);
    memoized = { manifest: load.manifest, results, failures, nativeCoverages };
  }
  return memoized;
}
