// Source instrumentation for MC/DC recording.
//
// Rewrites every extracted decision so that each leaf condition is observed
// when it is actually evaluated, while the evaluation order, short-circuit
// behaviour and values of the original expression stay bit-for-bit intact:
//
//   if (a && b)          ->  if (__mcdcBegin("f#1"),
//                                 __mcdcDecision("f#1",
//                                     __mcdcCondition("f#1",0,(a)) &&
//                                     __mcdcCondition("f#1",1,(b))))
//
// Nested decisions inside leaf positions (call arguments, ternary branches,
// `??` operands) are instrumented recursively; `??` operands are never split
// (nullish selection is branch-coverage territory), and decisions containing
// `await`/`yield` are left untouched by the extractor.

import type { McdcDecision, McdcSpan } from "./extract.ts";

export interface InstrumentationResult {
	code: string;
	instrumented: number;
	skipped: number;
}

interface Edit {
	start: number;
	end: number;
	text: string;
}

/** Applies non-overlapping edits in ascending order. */
const spliceEdits = (source: string, edits: Edit[]): string => {
	const sorted = edits.toSorted((a, b) => a.start - b.start || a.end - b.end);
	let out = "";
	let pos = 0;
	for (const edit of sorted) {
		if (edit.start < pos) {
			throw new Error(`mcdc: overlapping instrumentation edits at ${edit.start}..${edit.end}`);
		}
		out += source.slice(pos, edit.start) + edit.text;
		pos = edit.end;
	}
	return out + source.slice(pos);
};

export const instrumentSource = (
	source: string,
	decisions: McdcDecision[],
): InstrumentationResult => {
	const active = decisions.filter((decision) => !decision.skipped);
	const memo = new Map<number, string>();

	/**
	 * Outermost active decisions fully contained in `range`, excluding the
	 * decision being processed — for single-condition decisions the root and
	 * the leaf share a range, so the exclusion is what breaks the recursion.
	 */
	const decisionsWithin = (range: McdcSpan, exclude: McdcDecision): McdcDecision[] => {
		const within = active.filter(
			(decision) =>
				decision !== exclude && decision.rootStart >= range.start && decision.rootEnd <= range.end,
		);
		return within.filter(
			(decision) =>
				!within.some(
					(other) =>
						other !== decision &&
						other.rootStart <= decision.rootStart &&
						decision.rootEnd <= other.rootEnd,
				),
		);
	};

	const rootReplacement = (decision: McdcDecision): string => {
		const cached = memo.get(decision.index);
		if (cached !== undefined) {
			return cached;
		}
		const idq = JSON.stringify(decision.id);
		const leafEdits: Edit[] = decision.leaves.map((leaf, conditionIndex) => {
			const leafText = spliceEdits(
				source.slice(leaf.start, leaf.end),
				decisionsWithin(leaf, decision).map((nested) => ({
					start: nested.rootStart - leaf.start,
					end: nested.rootEnd - leaf.start,
					text: rootReplacement(nested),
				})),
			);
			return {
				start: leaf.start,
				end: leaf.end,
				text: `__mcdcCondition(${idq},${conditionIndex},(${leafText}))`,
			};
		});
		const rootText = spliceEdits(
			source.slice(decision.rootStart, decision.rootEnd),
			leafEdits.map((edit) => ({
				start: edit.start - decision.rootStart,
				end: edit.end - decision.rootStart,
				text: edit.text,
			})),
		);
		const replacement = `(__mcdcBegin(${idq}), __mcdcDecision(${idq}, ${rootText}))`;
		memo.set(decision.index, replacement);
		return replacement;
	};

	const topLevel = active.filter(
		(decision) =>
			!active.some(
				(other) =>
					other !== decision &&
					other.rootStart <= decision.rootStart &&
					decision.rootEnd <= other.rootEnd,
			),
	);
	if (topLevel.length === 0) {
		return { code: source, instrumented: 0, skipped: decisions.length - active.length };
	}
	const code = spliceEdits(
		source,
		topLevel.map((decision) => ({
			start: decision.rootStart,
			end: decision.rootEnd,
			text: rootReplacement(decision),
		})),
	);
	return { code, instrumented: topLevel.length, skipped: decisions.length - active.length };
};
