/**
 * coverage — the machine-readable truth of conversion state (§6.2). Runs the
 * same generation pipeline and reports per-symbol status; writes
 * coverage-report.json. Human output mirrors the machine content — never two
 * divergent truths.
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
  console.error(`coverage: FAIL-CLOSED — ${langArg.error}`);
  process.exit(1);
}
const lang = langArg.lang;
const load = loadManifest(root, lang);

if (load.state === "no-targets") {
  console.error(`coverage: FAIL-CLOSED — ${NO_TARGETS_MESSAGE}`);
  process.exit(1);
}
if (load.state === "invalid") {
  console.error("coverage: FAIL-CLOSED — manifest invalid:");
  for (const e of load.errors) console.error(`  ${e}`);
  process.exit(1);
}

const { results, failures } = generateAll(root, load.manifest);
if (failures.length > 0) {
  for (const f of failures) console.error(`coverage: target ${f.target.source} failed: ${f.errors.join("; ")}`);
  process.exit(1);
}

const report = {
  pipelineVersion: results[0] ? (lang === "rs" ? RS_PIPELINE_VERSION : lang === "go" ? GO_PIPELINE_VERSION : PIPELINE_VERSION) : "unknown",
  generatedAt: "deterministic — never a timestamp", // same shape as generate.ts — the report is regeneration input; timestamps would poison byte-comparison habits downstream
  targets: results.map((r) => r.coverage),
};
fs.writeFileSync(path.join(root, coverageReportFile(lang)), JSON.stringify(report, null, 2) + "\n");

for (const t of report.targets) {
  console.log(`coverage: ${t.source}`);
  for (const s of t.symbols) console.log(`  ${s.status.padEnd(12)} ${s.name}${s.detail ? ` — ${s.detail}` : ""}`);
}
