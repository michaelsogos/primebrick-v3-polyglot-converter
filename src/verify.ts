/**
 * verify — the byte-identical regeneration gate (§6.7). v0 contract mirrors
 * generate exactly: fail-closed until targets exist. When stages land, verify
 * regenerates in-memory and diffs against the committed Generated/ output —
 * a drifted hand-edit is a violation, never a merge.
 */
import { loadManifest, NO_TARGETS_MESSAGE } from "./shared.js";

const root = process.cwd();
const load = loadManifest(root);

if (load.state === "no-targets") {
  console.error(`verify: FAIL-CLOSED — ${NO_TARGETS_MESSAGE}: conversion-manifest.json missing, empty or targetless; targets land in CS-W01`);
  process.exit(1);
}
if (load.state === "invalid") {
  console.error("verify: FAIL-CLOSED — manifest invalid:");
  for (const e of load.errors) console.error(`  ${e}`);
  process.exit(1);
}

console.error(`verify: FAIL-CLOSED — ${load.manifest.targets.length} target(s) declared but verification stages are not implemented before CS-W01`);
process.exit(1);
