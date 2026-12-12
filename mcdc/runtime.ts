// In-test recorder for MC/DC instrumentation.
//
// The Vitest setup file installs `__mcdcBegin`/`__mcdcCondition`/`__mcdcDecision`
// as globals; instrumented sources call them instead of importing anything, so
// the transform stays import-free and module-format agnostic.
//
// Recording model per decision evaluation:
//  - `__mcdcBegin(id)` pushes a frame for one evaluation of decision `id`.
//  - `__mcdcCondition(id, i, value)` records condition `i`'s truthiness on the
//    topmost frame of `id` and returns `value` unchanged, preserving
//    short-circuit semantics and value-position results exactly.
//  - `__mcdcDecision(id, value)` commits the frame as one observation tuple
//    `{ values, outcome }` — absent entries mean the condition was masked by
//    short-circuiting — and pops it together with any frames leaked above it
//    (abandoned by exceptions, which cannot corrupt later evaluations).
//
// Tuples are appended to a per-worker NDJSON shard; the gate merges every
// shard, so parallel workers and re-imports all contribute observations.

import * as fs from "node:fs";
import * as path from "node:path";

/** Recorded condition value: 1 = true, 0 = false; absent = masked/unevaluated. */
type ConditionValue = 0 | 1;

interface Frame {
	id: string;
	values: ConditionValue[];
}

// Upper bound keeps pathological loops from growing the shard without limit;
// distinct tuples are what the gate needs, and 4096 is far beyond any real
// decision's reachable state space here.
const MAX_TUPLES_PER_DECISION = 4096;

const frames: Frame[] = [];
const recordedCounts = new Map<string, number>();
let shardDescriptor: number | undefined = undefined;
let shardFile: string | undefined = undefined;

const openShard = (): number => {
	if (shardDescriptor === undefined) {
		const dir = path.resolve("mcdc-out");
		fs.mkdirSync(dir, { recursive: true });
		shardFile = path.join(
			dir,
			`shard-${process.pid}-${Math.random().toString(36).slice(2, 10)}.ndjson`,
		);
		shardDescriptor = fs.openSync(shardFile, "a");
	}
	return shardDescriptor;
};

const record = (id: string, values: ConditionValue[], outcome: boolean): void => {
	const count = recordedCounts.get(id) ?? 0;
	if (count < MAX_TUPLES_PER_DECISION) {
		recordedCounts.set(id, count + 1);
		fs.writeSync(openShard(), `${JSON.stringify({ d: id, v: values, o: outcome ? 1 : 0 })}\n`);
	}
};

export const mcdcBegin = (id: string): void => {
	frames.push({ id, values: [] });
};

export const mcdcCondition = (id: string, index: number, value: unknown): unknown => {
	for (let i = frames.length - 1; i >= 0; i--) {
		const frame = frames[i];
		if (frame.id === id) {
			frame.values[index] = value ? 1 : 0;
			return value;
		}
	}
	// Defensive fallback: an evaluation without a frame (impossible when every
	// site is wrapped) still records so gaps stay visible instead of vanishing.
	const frame: Frame = { id, values: [] };
	frame.values[index] = value ? 1 : 0;
	frames.push(frame);
	return value;
};

export const mcdcDecision = (id: string, value: unknown): unknown => {
	for (let i = frames.length - 1; i >= 0; i--) {
		if (frames[i].id === id) {
			record(id, frames[i].values, Boolean(value));
			// Drop this frame and anything leaked above it.
			frames.length = i;
			return value;
		}
	}
	return value;
};

export const installMcdcRecorder = (): void => {
	const globals = globalThis as Record<string, unknown>;
	if (globals.__mcdcBegin === undefined) {
		globals.__mcdcBegin = mcdcBegin;
		globals.__mcdcCondition = mcdcCondition;
		globals.__mcdcDecision = mcdcDecision;
	}
};
