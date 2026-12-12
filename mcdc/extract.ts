// Decision/condition extraction for MC/DC instrumentation.
//
// Parses TypeScript sources with oxc-parser and finds every boolean decision:
// the tests of if/while/do-while/for statements and conditional expressions,
// plus value-position `&&`/`||` chains. Each decision is flattened into its
// ordered leaf conditions: `&&`/`||` split into operands, `!`-prefixed operands
// stay atomic, and anything else (including `??`, calls, comparisons) is one
// leaf. The same module backs the Vitest instrumentation plugin and the
// coverage gate so decision ids and condition indices stay stable between both.

import { parseSync } from "oxc-parser";

export type McdcDecisionKind = "if" | "loop" | "ternary" | "value";

export interface McdcSpan {
	start: number;
	end: number;
}

export interface McdcDecision {
	/** `${file}#${index}` — stable between instrumentation and analysis. */
	id: string;
	/** Repo-relative POSIX path the id is keyed on. */
	file: string;
	/** Per-file index in ascending rootStart order. */
	index: number;
	kind: McdcDecisionKind;
	rootStart: number;
	rootEnd: number;
	/** 1-based line of the decision root. */
	line: number;
	/** Single-line collapsed source text of the decision root. */
	text: string;
	leafCount: number;
	/** Byte ranges of each leaf condition, in source order. */
	leaves: McdcSpan[];
	/** Single-line collapsed source text of each leaf condition. */
	leafTexts: string[];
	/**
	 * True when the decision cannot be instrumented safely (contains `await` or
	 * `yield`: the single recorder stack cannot track interleaved evaluations)
	 * or when the repo's own `v8 ignore` markers document it as deliberately
	 * unreachable. Skipped decisions are left untouched and excluded from the
	 * gate, mirroring how the existing v8 coverage thresholds treat them.
	 */
	skipped: boolean;
	/** Why the decision is skipped, when it is. */
	skipReason?: "async" | "v8-ignore";
}

interface AstNode extends McdcSpan {
	type: string;
	[key: string]: unknown;
}

/** How a node was reached from its parent: `parent[key] === node`. */
interface ParentEntry {
	node: AstNode;
	key: string;
}

interface DecisionSpec {
	kind: McdcDecisionKind;
	leaves: AstNode[];
}

type DecisionPartial = Omit<McdcDecision, "id" | "index" | "file">;

interface ExtractContext {
	decisions: DecisionPartial[];
	asyncSpans: AstNode[];
}

/** Strips a leading BOM so extraction offsets match the bytes on disk. */
export const stripBom = (code: string): string => {
	return code.startsWith("\uFEFF") ? code.slice(1) : code;
};

const asNode = (value: unknown): AstNode | undefined => {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return undefined;
	}
	const node = value as { type?: unknown; start?: unknown; end?: unknown };
	if (typeof node.type !== "string") {
		return undefined;
	}
	if (typeof node.start !== "number" || typeof node.end !== "number") {
		return undefined;
	}
	return node as AstNode;
};

const stripParens = (node: AstNode): AstNode => {
	let current = node;
	while (current.type === "ParenthesizedExpression") {
		const inner = asNode(current.expression);
		if (!inner) {
			break;
		}
		current = inner;
	}
	return current;
};

const isBooleanOperator = (node: AstNode): boolean => {
	return node.type === "LogicalExpression" && (node.operator === "&&" || node.operator === "||");
};

const operatorOf = (node: AstNode): string => {
	return typeof node.operator === "string" ? node.operator : "";
};

/** True when stripping `!`/parens from `node` bottom-ends in a `&&`/`||` chain. */
const isLogicalCore = (node: AstNode): boolean => {
	let current = stripParens(node);
	while (true) {
		if (isBooleanOperator(current)) {
			return true;
		}
		if (current.type !== "UnaryExpression" || operatorOf(current) !== "!") {
			return false;
		}
		const inner = asNode(current.argument);
		if (!inner) {
			return false;
		}
		current = stripParens(inner);
	}
};

/**
 * Flattens a decision tree into its leaf conditions in source order. `&&`/`||`
 * split into operands; a `!` whose operand is itself a boolean chain recurses
 * (the `!` text stays in place, only the inner leaves are probed); everything
 * else is one leaf, including `!x`, `x ?? y` and parenthesized non-logicals.
 * Parentheses around boolean chains are transparent for flattening but stay
 * in the source, so leaf ranges always point at the original text.
 */
const flattenConditions = (node: AstNode, leaves: AstNode[]): void => {
	const stripped = stripParens(node);
	if (isBooleanOperator(stripped)) {
		const left = asNode(stripped.left);
		const right = asNode(stripped.right);
		if (left && right) {
			flattenConditions(left, leaves);
			flattenConditions(right, leaves);
			return;
		}
	}
	if (stripped.type === "UnaryExpression" && operatorOf(stripped) === "!") {
		const argument = asNode(stripped.argument);
		if (argument && isLogicalCore(argument)) {
			flattenConditions(argument, leaves);
			return;
		}
	}
	leaves.push(node);
};

/**
 * Classifies a `&&`/`||` node: is it the root of its own decision, and of what
 * kind? Walk up through transparent ancestors (parentheses, `!` chains): the
 * first non-transparent ancestor decides. A boolean operand (`&&`/`||`) means
 * the node belongs to an enclosing decision; a test slot (if/while/do/for/
 * ternary) makes it that anchor's decision; anything else — call arguments,
 * ternary branches, array elements, `??` operands, statement expressions — is
 * a value-position decision of its own.
 */
const classifyLogical = (ancestry: ParentEntry[]): { root: boolean; kind: McdcDecisionKind } => {
	for (let i = ancestry.length - 1; i >= 0; i--) {
		const entry = ancestry[i];
		const parent = entry.node;
		const transparent =
			parent.type === "ParenthesizedExpression" ||
			(parent.type === "UnaryExpression" && operatorOf(parent) === "!");
		if (!transparent) {
			if (isBooleanOperator(parent)) {
				return { root: false, kind: "value" };
			}
			if (entry.key === "test") {
				if (parent.type === "IfStatement") {
					return { root: true, kind: "if" };
				}
				if (
					parent.type === "WhileStatement" ||
					parent.type === "DoWhileStatement" ||
					parent.type === "ForStatement"
				) {
					return { root: true, kind: "loop" };
				}
				if (parent.type === "ConditionalExpression") {
					return { root: true, kind: "ternary" };
				}
			}
			return { root: true, kind: "value" };
		}
	}
	return { root: true, kind: "value" };
};

const kindOfAnchor = (anchor: AstNode): McdcDecisionKind => {
	if (anchor.type === "IfStatement") {
		return "if";
	}
	if (anchor.type === "ConditionalExpression") {
		return "ternary";
	}
	return "loop";
};

const isDecisionAnchor = (node: AstNode): boolean => {
	return (
		node.type === "IfStatement" ||
		node.type === "WhileStatement" ||
		node.type === "DoWhileStatement" ||
		node.type === "ForStatement" ||
		node.type === "ConditionalExpression"
	);
};

const buildDecision = (root: AstNode, spec: DecisionSpec, source: string): DecisionPartial => {
	return {
		kind: spec.kind,
		rootStart: root.start,
		rootEnd: root.end,
		line: 0,
		text: collapse(source.slice(root.start, root.end)),
		leafCount: spec.leaves.length,
		leaves: spec.leaves.map((leaf) => ({ start: leaf.start, end: leaf.end })),
		leafTexts: spec.leaves.map((leaf) => collapse(source.slice(leaf.start, leaf.end))),
		skipped: false,
	};
};

const collapse = (text: string): string => {
	const one = text.replace(/\s+/g, " ").trim();
	return one.length > 160 ? `${one.slice(0, 157)}...` : one;
};

/** 1-based line of a byte-less (UTF-16 index) offset in `source`. */
const lineOf = (lineOffsets: number[], offset: number): number => {
	let low = 0;
	let high = lineOffsets.length;
	while (low < high) {
		const mid = (low + high) >> 1;
		if (lineOffsets[mid] <= offset) {
			low = mid + 1;
		} else {
			high = mid;
		}
	}
	return low + 1;
};

export const extractDecisions = (relPath: string, source: string): McdcDecision[] => {
	const parseResult = parseSync(relPath, source, { sourceType: "module" });
	if (parseResult.errors.length > 0) {
		throw new Error(
			`mcdc: failed to parse ${relPath}: ${parseResult.errors[0]?.message ?? "unknown error"}`,
		);
	}
	const ctx: ExtractContext = { decisions: [], asyncSpans: [] };
	const walk = (value: unknown, ancestry: ParentEntry[]): void => {
		if (Array.isArray(value)) {
			for (const item of value) {
				walk(item, ancestry);
			}
			return;
		}
		const node = asNode(value);
		if (!node) {
			if (value && typeof value === "object") {
				for (const child of Object.values(value as Record<string, unknown>)) {
					walk(child, ancestry);
				}
			}
			return;
		}

		if (node.type === "AwaitExpression" || node.type === "YieldExpression") {
			ctx.asyncSpans.push(node);
		}

		if (isBooleanOperator(node)) {
			const classification = classifyLogical(ancestry);
			if (classification.root) {
				const leaves: AstNode[] = [];
				flattenConditions(node, leaves);
				ctx.decisions.push(buildDecision(node, { kind: classification.kind, leaves }, source));
			}
		} else if (isDecisionAnchor(node)) {
			const test = asNode(node.test);
			// `for (;;)` has no test. A boolean-chain test is handled by its own
			// logical root; a non-logical test (comparison, `!x`, `??` chain, call,
			// ...) becomes a single-condition decision on the stripped test.
			if (test && !isLogicalCore(stripParens(test))) {
				const stripped = stripParens(test);
				ctx.decisions.push(
					buildDecision(stripped, { kind: kindOfAnchor(node), leaves: [stripped] }, source),
				);
			}
		}

		for (const [key, child] of Object.entries(node)) {
			if (key !== "type" && key !== "start" && key !== "end") {
				walk(child, [...ancestry, { node, key }]);
			}
		}
	};
	walk(parseResult.program, []);

	const lines = source.split("\n");
	const lineOffsets: number[] = [];
	for (let i = 0; i < source.length; i++) {
		if (source.charCodeAt(i) === 10) {
			lineOffsets.push(i + 1);
		}
	}
	/**
	 * True when the repo's own `v8 ignore` markers document this decision as
	 * deliberately unreachable: either the marker sits on the line before the
	 * decision (`v8 ignore next` / `v8 ignore else`) or inside its span.
	 */
	const isV8Ignored = (rootStart: number, rootEnd: number): boolean => {
		const rootLine = lineOf(lineOffsets, rootStart);
		const endLine = lineOf(lineOffsets, rootEnd);
		for (let line = rootLine - 1; line <= endLine; line++) {
			const index = line - 1;
			const within = index >= 0 && index < lines.length;
			if (within && lines[index].includes("v8 ignore")) {
				return true;
			}
		}
		return false;
	};

	return ctx.decisions
		.toSorted((a, b) => a.rootStart - b.rootStart)
		.map((partial, index) => {
			const hasAsync = ctx.asyncSpans.some(
				(span) => span.start >= partial.rootStart && span.end <= partial.rootEnd,
			);
			const v8Ignored = isV8Ignored(partial.rootStart, partial.rootEnd);
			let skipReason: "async" | "v8-ignore" | undefined = undefined;
			if (hasAsync) {
				skipReason = "async";
			} else if (v8Ignored) {
				skipReason = "v8-ignore";
			}
			return {
				...partial,
				file: relPath,
				index,
				id: `${relPath}#${index}`,
				line: lineOf(lineOffsets, partial.rootStart),
				skipped: hasAsync || v8Ignored,
				skipReason,
			};
		});
};
