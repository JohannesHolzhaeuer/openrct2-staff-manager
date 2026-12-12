// Vitest plugin that instruments src/ decisions for MC/DC recording.
//
// Enabled only when MCDC=1 (see vitest.config.ts); it runs before vite's own
// transforms so extraction offsets refer to the on-disk source text. The
// runtime itself is injected as globals by mcdc/vitest-setup.ts.

import * as path from "node:path";
import { type McdcDecision } from "./extract.ts";
import { type Plugin } from "vite";

export const mcdcCoveragePlugin = (root: string): Plugin => {
	return {
		name: "mcdc-coverage",
		enforce: "pre",
		async transform(code, id) {
			const file = id.split("?")[0];
			if (file.includes("\0")) {
				return undefined;
			}
			const relative = path.relative(root, file).split(path.sep).join("/");
			if (!relative.startsWith("src/")) {
				return undefined;
			}
			if (relative.startsWith("src/i18n/")) {
				return undefined;
			}
			if (relative.endsWith(".d.ts")) {
				return undefined;
			}
			// Lazy: keeps the native parser out of the config bundle until needed.
			const { extractDecisions, instrumentSource, stripBom } = await import("./pipeline.ts");
			const source = stripBom(code);
			let decisions: McdcDecision[] = [];
			try {
				decisions = extractDecisions(relative, source);
			} catch {
				// Unparseable sources are skipped here; the gate parses again and
				// fails loudly so this can never silently pass.
				return undefined;
			}
			if (decisions.length === 0) {
				return undefined;
			}
			const { code: instrumented } = instrumentSource(source, decisions);
			return { code: instrumented, map: null };
		},
	};
};
