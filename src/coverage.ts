/**
 * coverage — the measured-not-assumed report (§10.3.4: "coverage report vuoto
 * ma valido"). Emits JSON on stdout: { schemaVersion, generated, targets } —
 * empty targets until the manifest carries slices. Stable shape from day one
 * so downstream matrix tooling never reparses.
 */
import { loadManifest } from "./shared.js";

const load = loadManifest(process.cwd());
const report = {
  schemaVersion: 1,
  generated: new Date().toISOString(),
  targets: load.state === "loaded" ? load.manifest.targets : [],
};
process.stdout.write(JSON.stringify(report, null, 2) + "\n");
