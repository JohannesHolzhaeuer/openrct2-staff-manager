import type { GameContext, GameObjects } from "../src/game";

export interface RecordedAction {
	action: string;
	args: { [key: string]: unknown };
}

// A GameContext that never actually schedules anything: timers are collected
// so a test can decide exactly when (and whether) each deferred step runs.
// This is what makes the tick-batching logic assertable - the production code
// hands work to setTimeout, and the test drives the clock by hand.
export class FakeContext implements GameContext {
	readonly actions: RecordedAction[] = [];
	readonly settings = new Map<string, unknown>();
	subscriptions = 0;
	actionSubscriptions = 0;
	mapSubscriptions = 0;
	disposals = 0;
	// The most recently subscribed action.execute callback, so tests can
	// simulate a game action firing without a real event bus.
	actionExecuteCallback: ((event: GameActionEventArgs) => void) | undefined = undefined;
	mapChangedCallback: (() => void) | undefined = undefined;

	// Pending timer callbacks keyed by handle, in scheduling order.
	private timers = new Map<number, () => void>();
	private nextHandle = 1;
	// Result handed to every executeAction callback; override to simulate a
	// failing game action.
	actionResult: GameActionResult = {};
	// When true, action callbacks (and roster changes) are held until
	// runPendingActionCallbacks, allowing realistic delayed-hire tests.
	deferActions = false;
	private deferredActions: (() => void)[] = [];

	// Optional hook invoked whenever a "staffhire" action is executed, so tests
	// can simulate the OpenRCT2 roster actually growing after the action
	// succeeds (otherwise the code paths that look up the freshly hired member
	// - e.g. queueAutoHire's teleport - can never find one). Receives the
	// action's args and returns the id of the newly hired staff member.
	onStaffHire: ((args: { [key: string]: unknown }) => number) | undefined = undefined;

	// Delays passed to setTimeout, in order. Asserted by tests that care the
	// batching never schedules with a delay of 0.
	readonly delays: number[] = [];

	setTimeout(callback: () => void, delay: number): number {
		this.delays.push(delay);
		const handle = this.nextHandle++;
		this.timers.set(handle, callback);
		return handle;
	}

	clearTimeout(handle: number): void {
		this.timers.delete(handle);
	}

	executeAction(action: string, args: object, callback: (result: GameActionResult) => void): void {
		this.actions.push({ action: action, args: args as { [key: string]: unknown } });
		const complete = (): void => {
			let peep: number | undefined = undefined;
			if ("staffhire" === action && this.onStaffHire) {
				peep = this.onStaffHire(args as { [key: string]: unknown });
			}
			const result = peep === undefined ? this.actionResult : { ...this.actionResult, peep: peep };
			callback(result);
		};
		if (this.deferActions) {
			this.deferredActions.push(complete);
		} else {
			complete();
		}
	}

	subscribe(
		_hook: "action.execute" | "map.changed",
		callback: ((event: GameActionEventArgs) => void) | (() => void),
	): IDisposable {
		this.subscriptions++;
		if ("action.execute" === _hook) {
			this.actionSubscriptions++;
			this.actionExecuteCallback = callback as (event: GameActionEventArgs) => void;
		} else {
			this.mapSubscriptions++;
			this.mapChangedCallback = callback as () => void;
		}
		return {
			dispose: (): void => {
				this.disposals++;
			},
		};
	}

	getSetting<T>(key: string, fallback: T): T {
		if (this.settings.has(key)) {
			return this.settings.get(key) as T;
		}
		return fallback;
	}

	setSetting(key: string, value: unknown): void {
		this.settings.set(key, value);
	}

	get pendingTimers(): number {
		return this.timers.size;
	}

	get pendingActionCallbacks(): number {
		return this.deferredActions.length;
	}

	runPendingActionCallbacks(): void {
		const callbacks = this.deferredActions;
		this.deferredActions = [];
		for (const callback of callbacks) {
			callback();
		}
	}

	runAllActionCallbacks(maxPasses = 1000): void {
		let passes = 0;
		while (0 < this.deferredActions.length) {
			if (++passes > maxPasses) {
				throw new Error("deferred action queue did not drain");
			}
			this.runPendingActionCallbacks();
		}
	}

	// Runs every currently pending timer once. Callbacks that schedule further
	// work are NOT run in the same pass, so each call represents one tick.
	runPendingTimers(): void {
		const due = [...this.timers.entries()];
		this.timers.clear();
		for (const [, callback] of due) {
			callback();
		}
	}

	// Drains the timer queue, tick by tick, until no work remains. Guarded so a
	// runaway reschedule fails the test instead of hanging it.
	runAllTimers(maxTicks = 1000): number {
		let ticks = 0;
		while (0 < this.timers.size) {
			if (++ticks > maxTicks) {
				throw new Error(`timer queue did not drain within ${maxTicks} ticks`);
			}
			this.runPendingTimers();
		}
		return ticks;
	}

	actionsOfType(action: string): RecordedAction[] {
		return this.actions.filter((a) => a.action === action);
	}
}

// Loaded-object fixtures for the replaceable object manager. `getAllObjects`
// returns every identifier (in order), and `getObject` looks up individual
// small scenery by index. The optional `flags` map lets tests mark specific
// small-scenery objects as "can be watered" (SMALL_SCENERY_FLAG_CAN_BE_WATERED).
export const fakeObjects = function fakeObjects(
	identifiers: string[],
	options: { smallSceneryFlags?: { [index: number]: number } } = {},
): GameObjects {
	const smallSceneryFlags = options.smallSceneryFlags ?? {};
	return {
		getAllObjects(_type: "peep_animations" | "terrain_surface"): LoadedObject[] {
			return identifiers.map(
				(identifier, index) => ({ index, identifier }) as unknown as LoadedObject,
			);
		},
		getObject(_type: "small_scenery", index: number): SmallSceneryObject {
			return {
				index: index,
				identifier: `small_scenery_${index}`,
				flags: smallSceneryFlags[index] ?? 0,
			} as unknown as SmallSceneryObject;
		},
	};
};
