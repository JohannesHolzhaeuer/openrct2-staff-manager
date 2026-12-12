// Masking MC/DC analysis and 100% gate.
//
// Merges every worker's NDJSON shard of observed decision tuples and checks,
// for each leaf condition of each instrumented decision, the DO-178C-accepted
// "masking" MC/DC rule for short-circuit operators: condition `i` is covered
// when two evaluations of the decision differ in outcome while condition `i`
// has opposite values and every other condition either has the same value in
// both evaluations or was masked (not evaluated) in at least one of them.
// Single-condition decisions need both outcomes, like decision coverage.
//
// Exits non-zero (via process.exitCode) when any non-excluded condition lacks
// its independence pair, and writes mcdc-coverage.json as the audit artifact.
// Set MCDC_CONTEXT=1 to also print the surrounding source of every failing
// decision — handy while closing coverage gaps.

import * as path from "node:path";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { extractDecisions, stripBom } from "./pipeline.ts";
import { type McdcDecision } from "./extract.ts";

/** One observed evaluation: conditions by index, absent = masked/unevaluated. */
interface Tuple {
	values: (number | undefined)[];
	outcome: 0 | 1;
}

interface ConditionReport {
	index: number;
	text: string;
	satisfied: boolean;
	/** Witness pair proving independence (for satisfied conditions). */
	witness?: [Tuple, Tuple];
	/** Observed tuples involving this condition (for failing conditions). */
	observed?: Tuple[];
	/** Short diagnosis for failing conditions. */
	reason?: string;
}

interface DecisionReport {
	id: string;
	file: string;
	line: number;
	kind: string;
	text: string;
	leafCount: number;
	status: "pass" | "fail" | "excluded";
	/** Why the decision is excluded from the gate, when it is. */
	note?: string;
	conditions: ConditionReport[];
}

export interface AnalysisResult {
	pass: boolean;
	summary: {
		files: number;
		decisions: number;
		conditions: number;
		coveredConditions: number;
		excludedDecisions: number;
		percent: number;
	};
}

const collectSourceFiles = (root: string): string[] => {
	const files: string[] = [];
	const walk = (dir: string): void => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				walk(full);
			} else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
				const relative = path.relative(root, full).split(path.sep).join("/");
				if (!relative.startsWith("src/i18n/")) {
					files.push(relative);
				}
			}
		}
	};
	walk(path.join(root, "src"));
	return files.toSorted();
};

const readTuples = (outDir: string): Map<string, Tuple[]> => {
	const merged = new Map<string, Tuple[]>();
	if (!existsSync(outDir)) {
		return merged;
	}
	for (const entry of readdirSync(outDir)) {
		if (entry.endsWith(".ndjson")) {
			const lines = readFileSync(path.join(outDir, entry), "utf8").split("\n");
			for (const line of lines) {
				const trimmed = line.trim();
				if (trimmed.length > 0) {
					const parsed = JSON.parse(trimmed) as { d: string; v: (number | undefined)[]; o: number };
					const list = merged.get(parsed.d) ?? [];
					list.push({ values: parsed.v, outcome: parsed.o === 1 ? 1 : 0 });
					merged.set(parsed.d, list);
				}
			}
		}
	}
	return merged;
};

const symbolOf = (value: number | undefined): string => {
	if (value === 1) {
		return "T";
	}
	if (value === 0) {
		return "F";
	}
	return "·";
};

const formatValues = (values: (number | undefined)[]): string => {
	return values.map((value) => symbolOf(value)).join(",");
};

const dedupeAndPad = (decision: McdcDecision, raw: Tuple[]): Tuple[] => {
	const seen = new Set<string>();
	const tuples: Tuple[] = [];
	for (const tuple of raw) {
		const values: (number | undefined)[] = [];
		for (let i = 0; i < decision.leafCount; i++) {
			const value = tuple.values[i];
			values.push(value === 1 || value === 0 ? value : undefined);
		}
		const key = `${values.map((v) => symbolOf(v)).join(",")}|${tuple.outcome}`;
		if (!seen.has(key)) {
			seen.add(key);
			tuples.push({ values, outcome: tuple.outcome });
		}
	}
	return tuples;
};

/**
 * True when the tuple pair qualifies for condition `index`: the pair differs
 * in outcome, the condition itself has opposite values in the pair, and every
 * other condition is either equal in both tuples or masked in at least one.
 */
const independencePair = (decision: McdcDecision, pair: [Tuple, Tuple], index: number): boolean => {
	const first = pair[0];
	const second = pair[1];
	if (first.values[index] === second.values[index]) {
		return false;
	}
	if (first.outcome === second.outcome) {
		return false;
	}
	for (let j = 0; j < decision.leafCount; j++) {
		if (j !== index) {
			const left = first.values[j];
			const right = second.values[j];
			const masked = left === undefined || right === undefined;
			if (!masked && left !== right) {
				return false;
			}
		}
	}
	return true;
};

/**
 * Masking MC/DC check for one condition: some tuple pair differs in outcome,
 * the condition itself has opposite values in the pair, and every other
 * condition is either equal in both tuples or masked in at least one.
 */
const conditionSatisfied = (
	decision: McdcDecision,
	tuples: Tuple[],
	index: number,
): [Tuple, Tuple] | undefined => {
	const evaluated = tuples.filter((tuple) => tuple.values[index] !== undefined);
	if (evaluated.length === 0) {
		return undefined;
	}
	if (decision.leafCount === 1) {
		const truthy = evaluated.find((tuple) => tuple.outcome === 1 && tuple.values[0] === 1);
		const falsy = evaluated.find((tuple) => tuple.outcome === 0 && tuple.values[0] === 0);
		if (truthy && falsy) {
			return [truthy, falsy];
		}
		return undefined;
	}
	for (let a = 0; a < evaluated.length; a++) {
		const first = evaluated[a];
		for (let b = a + 1; b < evaluated.length; b++) {
			const second = evaluated[b];
			if (independencePair(decision, [first, second], index)) {
				return first.outcome === 1 ? [first, second] : [second, first];
			}
		}
	}
	return undefined;
};

/** Prints the source around every failing decision when MCDC_CONTEXT=1. */
const printFailingContext = (repoRoot: string, failing: DecisionReport[]): void => {
	if (process.env.MCDC_CONTEXT !== "1") {
		return;
	}
	for (const report of failing) {
		const source = stripBom(readFileSync(path.join(repoRoot, report.file), "utf8"));
		const lines = source.split("\n");
		const from = Math.max(0, report.line - 5);
		const to = Math.min(lines.length, report.line + 4);
		console.log(
			`\n=== ${report.file}:${report.line} [${report.kind}, ${report.leafCount}c] ${report.text}`,
		);
		for (let i = from; i < to; i++) {
			console.log(`  ${String(i + 1).padStart(4)} | ${lines[i]}`);
		}
	}
};

export const analyzeMcdc = (repoRoot: string): AnalysisResult => {
	const files = collectSourceFiles(repoRoot);
	const decisions: McdcDecision[] = [];
	for (const relative of files) {
		const source = stripBom(readFileSync(path.join(repoRoot, relative), "utf8"));
		decisions.push(...extractDecisions(relative, source));
	}
	const tuplesById = readTuples(path.join(repoRoot, "mcdc-out"));

	const reports: DecisionReport[] = [];
	for (const decision of decisions) {
		if (decision.skipped) {
			reports.push({
				id: decision.id,
				file: decision.file,
				line: decision.line,
				kind: decision.kind,
				text: decision.text,
				leafCount: decision.leafCount,
				status: "excluded",
				note: decision.skipReason,
				conditions: [],
			});
		} else {
			const tuples = dedupeAndPad(decision, tuplesById.get(decision.id) ?? []);
			const conditions: ConditionReport[] = [];
			for (let index = 0; index < decision.leafCount; index++) {
				const witness = conditionSatisfied(decision, tuples, index);
				const report: ConditionReport = {
					index,
					text: decision.leafTexts[index] ?? "",
					satisfied: witness !== undefined,
				};
				if (witness) {
					report.witness = witness;
				} else if (tuples.length === 0) {
					report.reason = "decision never executed";
				} else if (tuples.every((tuple) => tuple.values[index] === undefined)) {
					report.reason = "condition never evaluated (always masked)";
				} else {
					report.reason = "no masking pair found";
					report.observed = tuples.filter((tuple) => tuple.values[index] !== undefined).slice(0, 8);
				}
				conditions.push(report);
			}
			reports.push({
				id: decision.id,
				file: decision.file,
				line: decision.line,
				kind: decision.kind,
				text: decision.text,
				leafCount: decision.leafCount,
				status: conditions.every((condition) => condition.satisfied) ? "pass" : "fail",
				conditions,
			});
		}
	}

	const counted = reports.filter((report) => report.status !== "excluded");
	const totalConditions = counted.reduce((sum, report) => sum + report.leafCount, 0);
	const coveredConditions = counted.reduce(
		(sum, report) => sum + report.conditions.filter((condition) => condition.satisfied).length,
		0,
	);
	const pass = counted.every((report) => report.status === "pass");
	const percent =
		totalConditions === 0 ? 100 : Math.round((coveredConditions / totalConditions) * 1000) / 10;

	console.log("MC/DC coverage (masking, short-circuit aware)");
	console.log(`  files:        ${files.length}`);
	console.log(
		`  decisions:    ${counted.length} (${reports.length - counted.length} excluded: async/yield, v8 ignore)`,
	);
	console.log(`  conditions:   ${totalConditions}`);
	console.log(`  satisfied:    ${coveredConditions} (${percent}%)`);
	if (pass) {
		console.log("  PASS — every condition has an independence pair");
	} else {
		const failing = counted.filter((report) => report.status === "fail");
		console.log(`  FAIL — ${failing.length} decision(s) with uncovered conditions:`);
		for (const report of failing) {
			const uncovered = report.conditions.filter((condition) => !condition.satisfied);
			const detail = uncovered
				.map((condition) => `#${condition.index} "${condition.text}"`)
				.join(", ");
			console.log(
				`  ✗ ${report.file}:${report.line} [${report.kind}, ${report.leafCount} conditions] ${report.text}`,
			);
			console.log(`      uncovered: ${detail}`);
			for (const condition of uncovered) {
				if (condition.reason === "no masking pair found" && condition.observed) {
					const shown = condition.observed
						.map((tuple) => `[${formatValues(tuple.values)}]→${tuple.outcome === 1 ? "T" : "F"}`)
						.join("  ");
					console.log(`        #${condition.index} observed: ${shown}`);
				} else {
					console.log(`        #${condition.index}: ${condition.reason}`);
				}
			}
		}
		printFailingContext(
			repoRoot,
			counted.filter((report) => report.status === "fail"),
		);
	}

	const summary: AnalysisResult["summary"] = {
		files: files.length,
		decisions: counted.length,
		conditions: totalConditions,
		coveredConditions,
		excludedDecisions: reports.length - counted.length,
		percent,
	};
	const artifact = {
		summary: { ...summary, pass },
		decisions: reports.map((report) => ({
			...report,
			conditions: report.conditions.map((condition) => ({
				...condition,
				observed: condition.observed?.map((tuple) => ({
					values: tuple.values,
					outcome: tuple.outcome,
				})),
			})),
		})),
	};
	writeFileSync(
		path.join(repoRoot, "mcdc-coverage.json"),
		`${JSON.stringify(artifact, undefined, "\t")}\n`,
	);
	console.log("  report:      mcdc-coverage.json");
	return { pass, summary };
};
