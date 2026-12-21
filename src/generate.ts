/**
 * generate — writes the conversion output into the target repos (§6.2/§6.3).
 * The output is pipeline-owned: Generated/ is entirely regenerable, and the
 * verify gate exists to prove nobody hand-edits it. Coverage-report.json is
 * rewritten on every run — the machine-readable truth of what converted.
 */
import fs from "node:fs";
import path from "node:path";
import { loadManifest, NO_TARGETS_MESSAGE, parseLangArg } from "./shared.js";
import { generateAll } from "./generate-core.js";

const root = process.cwd();
const langArg = parseLangArg(process.argv.slice(2));
if (!langArg.ok) {
  console.error(`generate: FAIL-CLOSED — ${langArg.error}`);
  process.exit(1);
}
const lang = langArg.lang;
const load = loadManifest(root, lang);

// The emission pipeline is cs-only today — the rs emitter is RS-W02 scope
// (arch-polyglot-rust-microservices.md §10.4). If rs targets are ever declared
// before it exists, running the cs emitter on them would be a silent wrong
// output — the only unacceptable outcome. Fail closed first.
if (lang !== "cs" && load.state === "loaded") {
  console.error(`generate: FAIL-CLOSED — lang '${lang}' emission is not implemented yet (RS-W02 scope) — refusing to run the cs emitter on ${lang} targets`);
  process.exit(1);
}

if (load.state === "no-targets") {
  console.error(`generate: FAIL-CLOSED — ${NO_TARGETS_MESSAGE}: conversion-manifest.json missing, empty or targetless`);
  process.exit(1);
}
if (load.state === "invalid") {
  console.error("generate: FAIL-CLOSED — manifest invalid:");
  for (const e of load.errors) console.error(`  ${e}`);
  process.exit(1);
}

const { results, failures } = generateAll(root, load.manifest);
for (const f of failures) {
  console.error(`generate: target ${f.target.source} failed:`);
  for (const e of f.errors) console.error(`  ${e}`);
}
if (failures.length > 0) process.exit(1);

for (const r of results) {
  fs.mkdirSync(path.dirname(r.outputPath), { recursive: true });
  fs.writeFileSync(r.outputPath, r.csharpText);
  console.log(`generate: wrote ${r.outputPath} (${r.csharpText.length} bytes)`);
}

const coverageReport = {
  pipelineVersion: results[0] ? "0.1.0-w01" : "unknown",
  generatedAt: "deterministic — never a timestamp", // the report is regeneration input; timestamps would poison byte-comparison habits downstream
  targets: results.map((r) => r.coverage),
};
fs.writeFileSync(path.join(root, "coverage-report.json"), JSON.stringify(coverageReport, null, 2) + "\n");
console.log(`generate: coverage-report.json written — ${coverageReport.targets.length} target(s)`);
