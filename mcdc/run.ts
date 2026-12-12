// Runs the full Vitest suite with MC/DC instrumentation, then the gate.
//
// `npm run mcdc`:
//   1. clears mcdc-out/ (previous shards),
//   2. runs vitest with MCDC=1 so vitest.config.ts enables the instrumentation
//      plugin and the recorder setup file,
//   3. merges all shards, checks every decision's masking MC/DC pairs, writes
//      mcdc-coverage.json and fails when anything is below 100%.

import * as path from "node:path";
import { analyzeMcdc } from "./analyze.ts";
import { rmSync } from "node:fs";
import { spawnSync } from "node:child_process";

const repoRoot = path.resolve(import.meta.dirname, "..");
const outDir = path.join(repoRoot, "mcdc-out");

rmSync(outDir, { recursive: true, force: true });

const vitestEntry = path.join(repoRoot, "node_modules", "vitest", "vitest.mjs");
const run = spawnSync(process.execPath, [vitestEntry, "run", "--no-color"], {
	cwd: repoRoot,
	env: { ...process.env, MCDC: "1" },
	stdio: "inherit",
});

const status = run.status;
if (typeof status !== "number") {
	console.error(`mcdc: failed to launch vitest: ${run.error?.message ?? "unknown error"}`);
	process.exitCode = 1;
} else if (status > 1) {
	// vitest could not run (config/parse errors): no meaningful shards exist.
	process.exitCode = status;
} else {
	if (status !== 0) {
		console.log(`mcdc: vitest exited with ${status}; analyzing the partial coverage data`);
	}
	const analysis = analyzeMcdc(repoRoot);
	if (status !== 0) {
		process.exitCode = status;
	} else {
		process.exitCode = analysis.pass ? 0 : 1;
	}
}
