import * as fs from "node:fs";
import * as path from "node:path";
import { defineConfig } from "vitest/config";
import { mcdcCoveragePlugin } from "./mcdc/plugin.ts";

process.env.NO_COLOR = "1";
process.env.CI = "1";

// Mirror the version that bundle.ts injects (see src/globals.d.ts): vitest
// applies the same define so the plugin's registerPlugin metadata reads the
// real package.json version during tests instead of a stale hardcoded value.
const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as {
	version: string;
};

// MCDC=1 (see mcdc/run.ts) instruments src/ decisions with MC/DC probes.
const mcdcEnabled = process.env.MCDC === "1";

export default defineConfig({
	define: {
		STAFF_MANAGER_VERSION: JSON.stringify(pkg.version),
	},
	plugins: mcdcEnabled ? [mcdcCoveragePlugin(process.cwd())] : undefined,
	test: {
		reporters: "dot",
		setupFiles: mcdcEnabled ? ["./mcdc/vitest-setup.ts"] : undefined,
		coverage: {
			provider: "v8",
			// "text" for the terminal summary and "lcov" so Codecov can digest
			// it (Codecov writes the PR comment/status from the uploaded report).
			reporter: ["text", "lcov"],
			include: ["src/**/*.ts"],
			exclude: ["src/i18n/**"],
			// Keep the complete suite and all reachable defensive paths covered.
			// Enforced by vitest: a below-threshold run exits non-zero and fails CI.
			thresholds: {
				lines: 100,
				statements: 100,
				functions: 100,
				branches: 100,
			},
		},
	},
});
