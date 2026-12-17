/**
 * generate — skeleton stage runner (§6.3). v0 contract: fail-closed when the
 * manifest carries no targets; real generation lands with CS-W01 ext-json.
 * Fail-closed is the HONEST state, not an error of the tool: it means the
 * pipeline is idle-by-declaration, never silently producing nothing.
 */
import { loadManifest, NO_TARGETS_MESSAGE } from "./shared.js";

const root = process.cwd();
const load = loadManifest(root);

if (load.state === "no-targets") {
  console.error(`generate: FAIL-CLOSED — ${NO_TARGETS_MESSAGE}: conversion-manifest.json missing, empty or targetless; targets land in CS-W01`);
  process.exit(1);
}
if (load.state === "invalid") {
  console.error("generate: FAIL-CLOSED — manifest invalid:");
  for (const e of load.errors) console.error(`  ${e}`);
  process.exit(1);
}

// v0 skeleton stops here — populated manifests are a CS-W01 concern; reaching
// this branch today means someone authored targets ahead of the slice and the
// honest answer is that stages are not implemented yet.
console.error(`generate: FAIL-CLOSED — ${load.manifest.targets.length} target(s) declared but generation stages are not implemented before CS-W01`);
process.exit(1);
