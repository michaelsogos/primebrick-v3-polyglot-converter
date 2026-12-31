/**
 * generate — writes the conversion output into the target repos (§6.2/§6.3).
 * The output is pipeline-owned: Generated/ is entirely regenerable, and the
 * verify gate exists to prove nobody hand-edits it. Coverage-report.json is
 * rewritten on every run — the machine-readable truth of what converted.
 */
import fs from "node:fs";
import path from "node:path";
import { coverageReportFile, loadManifest, NO_TARGETS_MESSAGE, parseLangArg } from "./shared.js";
import { generateAll, PIPELINE_VERSION } from "./generate-core.js";
import { RS_PIPELINE_VERSION } from "./rs-emit.js";
import { GO_PIPELINE_VERSION } from "./go-emit.js";

const root = process.cwd();
const langArg = parseLangArg(process.argv.slice(2));
if (!langArg.ok) {
  console.error(`generate: FAIL-CLOSED — ${langArg.error}`);
  process.exit(1);
}
const lang = langArg.lang;
const load = loadManifest(root, lang);

if (load.state === "no-targets") {
  console.error(`generate: FAIL-CLOSED — ${NO_TARGETS_MESSAGE}: conversion-manifest.json missing, empty or targetless`);
  process.exit(1);
}
if (load.state === "invalid") {
  console.error("generate: FAIL-CLOSED — manifest invalid:");
  for (const e of load.errors) console.error(`  ${e}`);
  process.exit(1);
}

const { results, failures, nativeCoverages } = generateAll(root, load.manifest);
for (const f of failures) {
  console.error(`generate: target ${f.target.source} failed:`);
  for (const e of f.errors) console.error(`  ${e}`);
}
if (failures.length > 0) process.exit(1);

for (const r of results) {
  fs.mkdirSync(path.dirname(r.outputPath), { recursive: true });
  fs.writeFileSync(r.outputPath, r.emittedText);
  console.log(`generate: wrote ${r.outputPath} (${r.emittedText.length} bytes)`);
}

const coverageReport = {
  pipelineVersion: results[0] ? (lang === "rs" ? RS_PIPELINE_VERSION : lang === "go" ? GO_PIPELINE_VERSION : PIPELINE_VERSION) : "unknown",
  generatedAt: "deterministic — never a timestamp", // the report is regeneration input; timestamps would poison byte-comparison habits downstream
  targets: [...results.map((r) => r.coverage), ...nativeCoverages],
};
fs.writeFileSync(path.join(root, coverageReportFile(lang)), JSON.stringify(coverageReport, null, 2) + "\n");
console.log(`generate: ${coverageReportFile(lang)} written — ${coverageReport.targets.length} target(s)`);
