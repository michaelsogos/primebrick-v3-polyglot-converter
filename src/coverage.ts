/**
 * coverage — the machine-readable truth of conversion state (§6.2). Runs the
 * same generation pipeline and reports per-symbol status; writes
 * coverage-report.json. Human output mirrors the machine content — never two
 * divergent truths.
 */
import fs from "node:fs";
import path from "node:path";
import { loadManifest, NO_TARGETS_MESSAGE, parseLangArg } from "./shared.js";
import { generateAll, PIPELINE_VERSION } from "./generate-core.js";

const root = process.cwd();
const langArg = parseLangArg(process.argv.slice(2));
if (!langArg.ok) {
  console.error(`coverage: FAIL-CLOSED — ${langArg.error}`);
  process.exit(1);
}
const lang = langArg.lang;
const load = loadManifest(root, lang);

// The emission pipeline is cs-only today — the rs emitter is RS-W02 scope
// (arch-polyglot-rust-microservices.md §10.4). If rs targets are ever declared
// before it exists, running the cs emitter on them would be a silent wrong
// output — the only unacceptable outcome. Fail closed first.
if (lang !== "cs" && load.state === "loaded") {
  console.error(`coverage: FAIL-CLOSED — lang '${lang}' emission is not implemented yet (RS-W02 scope) — refusing to run the cs emitter on ${lang} targets`);
  process.exit(1);
}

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
  pipelineVersion: PIPELINE_VERSION,
  targets: results.map((r) => r.coverage),
};
fs.writeFileSync(path.join(root, "coverage-report.json"), JSON.stringify(report, null, 2) + "\n");

for (const t of report.targets) {
  console.log(`coverage: ${t.source}`);
  for (const s of t.symbols) console.log(`  ${s.status.padEnd(12)} ${s.name}${s.detail ? ` — ${s.detail}` : ""}`);
}
