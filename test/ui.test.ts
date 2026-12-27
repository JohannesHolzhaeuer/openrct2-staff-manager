import {
	DEFAULT_ENTERTAINERS_PER_AREA,
	DEFAULT_ENTERTAINERS_TILES_PER_STAFF,
	DEFAULT_GUARDS_TILES_PER_STAFF,
	DEFAULT_HANDYMEN_MOWER_TILES_PER_STAFF,
	DEFAULT_HANDYMEN_TILES_PER_STAFF,
} from "../src/config";
import { FakeContext, fakeObjects } from "./fake-context";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	autoEnabledStore,
	ducksCountStore,
	ducksEnabledStore,
	entertainersEnabledStore,
	entertainersIncludeQueueStore,
	entertainersPerAreaStore,
	entertainersTilesPerStaffStore,
	guardsEnabledStore,
	guardsTilesPerStaffStore,
	handymenAssignedStore,
	handymenEnabledStore,
	handymenHiredStore,
	handymenMowerTilesPerStaffStore,
	handymenTilesPerStaffStore,
	hasRanAdjustAndAssignStore,
	maximumDuckCountStore,
	mechanicsEnabledStore,
	parkEntranceInfoStore,
	scanInProgressStore,
	statusTextStore,
	tilesCalculatedStore,
	waterTilesPerDuckStore,
} from "../src/store";
import { fakeMap, fakeStaffWithPatrol } from "./fake-map";
import { resetAutoForTests, setAutoEnabled } from "../src/auto";
import {
	resetGameContext,
	resetGameMap,
	resetGameObjects,
	setGameContext,
	setGameMap,
	setGameObjects,
} from "../src/game";
import { resetStaffSettingsForTests } from "../src/settings";

// ui.ts builds its window purely with openrct2-flexui widget factories. The
// real factories need a live OpenRCT2 `ui` global to actually render
// anything, which does not exist under test, so the module is stubbed with
// minimal passthroughs. `store`/`compute`/`isStore` are kept functionally
// real (not just stubs) because src/store.ts's actual stores - which
// openWindow() reads/writes via refreshHiredAndAssignedStaffCounts() etc. -
// are built from these same factories, and the mock applies to every importer
// of "openrct2-flexui" in this test's module graph, not just src/ui.ts.
// Only `window(...)` is asserted on (it is what openWindow() calls .open()
// on); every other widget factory just needs to not throw while
// staffManagerWindowTemplate() builds its widget tree.
const openedWindows: unknown[] = [];

// vi.mock factories are hoisted above the top of the file, so anything they
// close over must be defined via vi.hoisted rather than as a plain const.
const { STORE_MARKER, makeStore } = vi.hoisted(() => {
	const marker = Symbol("store");
	const make = function make<T>(initial: T): {
		[k: symbol]: true;
		get(): T;
		set(value: T): void;
		subscribe(callback: (value: T) => void): () => void;
	} {
		let value = initial;
		const listeners = new Set<(value: T) => void>();
		return {
			[marker]: true,
			get: (): T => value,
			set: (next: T): void => {
				value = next;
				for (const listener of listeners) {
					listener(next);
				}
			},
			subscribe: (callback: (value: T) => void): (() => void) => {
				listeners.add(callback);
				return (): void => {
					listeners.delete(callback);
				};
			},
		};
	};
	return { STORE_MARKER: marker, makeStore: make };
});

interface FakeStore<T> {
	[k: symbol]: true;
	get(): T;
	set(value: T): void;
	subscribe(callback: (value: T) => void): () => void;
}

vi.mock("openrct2-flexui", () => {
	const passthrough = (config: unknown): unknown => config;
	// Widgets that accept an `onDraw` hook are built in real life by flexui to
	// hand a graphics context to the drawing closure. The test versions invoke
	// the closure immediately with a minimal fake graphics context, so the
	// drawing code inside the widget factories is exercised (and counted as
	// covered) instead of staying cold.
	const drawablePassthrough = (config: { onDraw?: (g: unknown) => void }): unknown => {
		if ("function" === typeof config.onDraw) {
			config.onDraw({ colour: 0, box: (): void => undefined, well: (): void => undefined });
		}
		return config;
	};
	return {
		Colour: { BrightGreen: 1, SaturatedRed: 2 },
		window: (config: unknown) => ({
			open: () => {
				openedWindows.push(config);
				return {
					close: (): void => {
						if (
							typeof config === "object" &&
							config !== null &&
							"onClose" in config &&
							typeof config.onClose === "function"
						) {
							config.onClose();
						}
					},
					focus: (): void => undefined,
					isOpen: (): boolean => true,
				};
			},
		}),
		box: passthrough,
		absolute: passthrough,
		horizontal: passthrough,
		vertical: passthrough,
		label: passthrough,
		button: passthrough,
		spinner: passthrough,
		checkbox: passthrough,
		toggle: passthrough,
		graphics: drawablePassthrough,
		compute: (...args: unknown[]): unknown => {
			const stores = args.filter(
				(a): a is FakeStore<unknown> => "object" === typeof a && null !== a && STORE_MARKER in a,
			);
			const fn = args.find((a): a is (...values: unknown[]) => unknown => "function" === typeof a);
			if (!fn) {
				throw new Error("compute() called without a combiner function");
			}
			const read = (): unknown => fn(...stores.map((s) => s.get()));
			return {
				[STORE_MARKER]: true,
				get: read,
				set: (): void => undefined,
				subscribe: (callback: (value: unknown) => void): (() => void) => {
					const unsubscribes = stores.map((s) => s.subscribe(() => callback(read())));
					return (): void => {
						for (const unsubscribe of unsubscribes) {
							unsubscribe();
						}
					};
				},
			};
		},
		isStore: (value: unknown): boolean =>
			"object" === typeof value && null !== value && STORE_MARKER in value,
		store: (value: unknown): FakeStore<unknown> => makeStore(value),
	};
});

interface TestGlobal {
	ui?: { width: number; height: number };
}
const testGlobal = globalThis as unknown as TestGlobal;

let ctx: FakeContext = new FakeContext();

const visitWidgets = function visitWidgets(
	root: unknown,
	visit: (widget: Record<string, unknown>) => void,
): void {
	if (Array.isArray(root)) {
		for (const child of root) {
			visitWidgets(child, visit);
		}
		return;
	}
	if (typeof root !== "object" || root === null) {
		return;
	}
	const widget = root as Record<string, unknown>;
	visit(widget);
	if ("content" in widget) {
		visitWidgets(widget.content, visit);
	}
};

const textValue = function textValue(value: unknown): unknown {
	if (
		typeof value === "object" &&
		value !== null &&
		"get" in value &&
		typeof value.get === "function"
	) {
		return value.get();
	}
	return value;
};

const findWidget = function findWidget(text: string): Record<string, unknown> | undefined {
	return findWidgets(text)[0];
};

const findWidgets = function findWidgets(text: string): Record<string, unknown>[] {
	const result: Record<string, unknown>[] = [];
	for (const window of openedWindows) {
		visitWidgets(window, (widget) => {
			if (textValue(widget.text) === text) {
				result.push(widget);
			}
		});
	}
	return result;
};

const clickButton = function clickButton(text: string): void {
	const button = findWidget(text);
	expect(button, `button ${text}`).toBeDefined();
	if (typeof button?.onClick === "function") {
		(button.onClick as () => void)();
	}
};

// A manual adjustment started with deferred action callbacks stays in flight
// (adjustRunInProgressStore remains true) until every callback completes and
// the follow-up assignment chain has finished. Timers and callbacks
// interleave, so both queues must be drained alternately.
const drainDeferredWork = function drainDeferredWork(): void {
	let passes = 0;
	while ((ctx.pendingTimers > 0 || ctx.pendingActionCallbacks > 0) && passes < 100) {
		ctx.runAllTimers();
		ctx.runAllActionCallbacks();
		passes++;
	}
	if (passes >= 100) {
		throw new Error("deferred adjustment work did not drain");
	}
};

const inFlightAdjustmentObjects = function inFlightAdjustmentObjects(): void {
	setGameObjects(fakeObjects(["rct2.peep_animations.handyman", "rct2.peep_animations.panda"]));
};

beforeEach(() => {
	resetStaffSettingsForTests();
	hasRanAdjustAndAssignStore.set(false);
	scanInProgressStore.set(false);
	statusTextStore.set("");
	ducksEnabledStore.set(true);
	ducksCountStore.set(0);
	waterTilesPerDuckStore.set(1);
	maximumDuckCountStore.set(200);
	// Restore everything the widget-interaction tests flip, so later tests do
	// not inherit disabled groups or altered densities.
	handymenEnabledStore.set(true);
	guardsEnabledStore.set(true);
	entertainersEnabledStore.set(true);
	mechanicsEnabledStore.set(true);
	entertainersIncludeQueueStore.set(true);
	handymenTilesPerStaffStore.set(DEFAULT_HANDYMEN_TILES_PER_STAFF);
	handymenMowerTilesPerStaffStore.set(DEFAULT_HANDYMEN_MOWER_TILES_PER_STAFF);
	guardsTilesPerStaffStore.set(DEFAULT_GUARDS_TILES_PER_STAFF);
	entertainersTilesPerStaffStore.set(DEFAULT_ENTERTAINERS_TILES_PER_STAFF);
	entertainersPerAreaStore.set(DEFAULT_ENTERTAINERS_PER_AREA);
	openedWindows.length = 0;
	testGlobal.ui = { width: 800, height: 600 };
	ctx = new FakeContext();
	setGameContext(ctx);
	setGameMap(fakeMap({ x: 1, y: 1 }));
	setGameObjects(fakeObjects([]));
});

afterEach(() => {
	setAutoEnabled(false);
	resetAutoForTests();
	resetStaffSettingsForTests();
	delete testGlobal.ui;
	resetGameContext();
	resetGameMap();
	resetGameObjects();
	handymenHiredStore.set(0);
	handymenAssignedStore.set(0);
	parkEntranceInfoStore.set("");
});

describe("openWindow", () => {
	it("opens the staff manager window", async () => {
		const { openWindow } = await import("../src/ui");
		openWindow();
		expect(openedWindows.length).toBe(1);
	});

	it("opens with automatic mode already enabled", async () => {
		autoEnabledStore.set(true);
		const { openWindow } = await import("../src/ui");
		openWindow();
		expect(findWidget("Automatic assignment is ON")).toBeDefined();
	});

	it("refreshes hired/assigned staff counts", async () => {
		setGameMap(
			fakeMap(
				{ x: 1, y: 1 },
				{},
				{
					staff: [fakeStaffWithPatrol(1, "handyman", 0, [{ x: 0, y: 0 }])],
				},
			),
		);

		const { openWindow } = await import("../src/ui");
		openWindow();

		expect(handymenHiredStore.get()).toBe(1);
		expect(handymenAssignedStore.get()).toBe(1);
	});

	it("reports the park entrance as not found when there is none on the map", async () => {
		const { openWindow } = await import("../src/ui");
		openWindow();

		expect(parkEntranceInfoStore.get()).not.toBe("");
	});

	it("requires confirmation before firing staff", async () => {
		setGameMap(
			fakeMap(
				{ x: 1, y: 1 },
				{},
				{
					staff: [fakeStaffWithPatrol(1, "handyman", 0, [{ x: 0, y: 0 }])],
				},
			),
		);
		const { openWindow } = await import("../src/ui");
		openWindow();
		clickButton("Adjust and assign");
		expect(openedWindows).toHaveLength(2);
		expect(ctx.actionsOfType("stafffire")).toHaveLength(0);

		// Reopening focuses the existing confirmation instead of stacking windows.
		clickButton("Adjust and assign");
		expect(openedWindows).toHaveLength(2);
		clickButton("Fire 1 and adjust");
		expect(ctx.actionsOfType("stafffire")).toHaveLength(1);
	});

	it("cancels a destructive confirmation without firing anyone", async () => {
		setGameMap(
			fakeMap(
				{ x: 1, y: 1 },
				{},
				{ staff: [fakeStaffWithPatrol(1, "handyman", 0, [{ x: 0, y: 0 }])] },
			),
		);
		const { openWindow } = await import("../src/ui");
		openWindow();
		clickButton("Adjust and assign");
		clickButton("Cancel");
		expect(ctx.actionsOfType("stafffire")).toHaveLength(0);
	});

	it("places ducks during a manual adjust and assign pass", async () => {
		const map = fakeMap(
			{ x: 1, y: 1 },
			{ "0,0": { surface: { baseHeight: 0, hasOwnership: true, waterHeight: 2 } } },
		);
		setGameMap(map);
		const { openWindow } = await import("../src/ui");
		openWindow();
		ctx.runAllTimers();
		clickButton("Adjust and assign");
		ctx.runAllTimers();

		expect(map.getAllEntities("duck")).toHaveLength(1);
		expect(ducksCountStore.get()).toBe(1);
	});

	it.each([
		{ failure: new Error("duck spawn failed"), expected: "duck spawn failed" },
		{ failure: "duck spawn unavailable", expected: "duck spawn unavailable" },
	])("reports manual duck reconciliation failures ($expected)", async ({ failure, expected }) => {
		const map = fakeMap(
			{ x: 1, y: 1 },
			{ "0,0": { surface: { baseHeight: 0, hasOwnership: true, waterHeight: 2 } } },
		);
		map.createEntity = (): Duck => {
			throw failure;
		};
		setGameMap(map);
		const { openWindow } = await import("../src/ui");
		openWindow();
		ctx.runAllTimers();
		clickButton("Adjust and assign");
		ctx.runAllTimers();

		expect(statusTextStore.get()).toContain("Duck population could not be updated");
		expect(statusTextStore.get()).toContain(expected);
	});

	it("ignores disabled staff groups in the preview and leaves their staff untouched", async () => {
		setGameMap(
			fakeMap(
				{ x: 1, y: 1 },
				{},
				{
					staff: [fakeStaffWithPatrol(1, "entertainer"), fakeStaffWithPatrol(2, "entertainer")],
				},
			),
		);
		entertainersEnabledStore.set(false);
		const { openWindow } = await import("../src/ui");
		openWindow();
		const statuses: string[] = [];
		const unsubscribe = statusTextStore.subscribe((value) => {
			statuses.push(value);
		});
		clickButton("Adjust and assign");
		unsubscribe();
		ctx.runAllTimers();

		expect(openedWindows).toHaveLength(1);
		expect(statuses.some((value) => value.includes("hire 0, fire 0"))).toBe(true);
		expect(ctx.actionsOfType("stafffire")).toHaveLength(0);
	});

	it("applies a zero-fire adjustment without a confirmation window", async () => {
		const { openWindow } = await import("../src/ui");
		openWindow();
		const statuses: string[] = [];
		const unsubscribe = statusTextStore.subscribe((value) => {
			statuses.push(value);
		});
		clickButton("Adjust and assign");
		unsubscribe();
		expect(openedWindows).toHaveLength(1);
		expect(statuses.some((value) => value.includes("hire 0, fire 0"))).toBe(true);
	});

	it("updates every enabled toggle, density spinner and queue setting", async () => {
		const { openWindow } = await import("../src/ui");
		openWindow();

		const enabledCheckboxes: Record<string, unknown>[] = [];
		visitWidgets(openedWindows[0], (widget) => {
			if ("isChecked" in widget && typeof widget.onChange === "function") {
				enabledCheckboxes.push(widget);
			}
		});
		expect(enabledCheckboxes).toHaveLength(6);
		for (const widget of enabledCheckboxes) {
			(widget.onChange as (checked: boolean) => void)(false);
		}
		expect(handymenEnabledStore.get()).toBe(false);
		expect(guardsEnabledStore.get()).toBe(false);
		expect(mechanicsEnabledStore.get()).toBe(false);
		expect(entertainersEnabledStore.get()).toBe(false);
		expect(ducksEnabledStore.get()).toBe(false);

		const spinners: Record<string, unknown>[] = [];
		visitWidgets(openedWindows[0], (widget) => {
			if (widget.minimum === 0 && widget.maximum === 999) {
				spinners.push(widget);
			}
		});
		expect(spinners).toHaveLength(6);
		for (const spinner of spinners) {
			(spinner.onChange as (value: number) => void)(37);
		}
		expect(handymenTilesPerStaffStore.get()).toBe(37);
		expect(handymenMowerTilesPerStaffStore.get()).toBe(37);
		expect(guardsTilesPerStaffStore.get()).toBe(37);
		expect(entertainersTilesPerStaffStore.get()).toBe(37);
		expect(entertainersPerAreaStore.get()).toBe(37);
		expect(waterTilesPerDuckStore.get()).toBe(37);

		const queue = findWidget("Queue");
		expect(queue?.onChange).toBeTypeOf("function");
		const onQueueChanged = queue?.onChange as (checked: boolean) => void;
		onQueueChanged(false);
		expect(entertainersIncludeQueueStore.get()).toBe(false);
	});

	it("updates the maximum duck count spinner", async () => {
		const { openWindow } = await import("../src/ui");
		openWindow();
		const maximumSpinners: Record<string, unknown>[] = [];
		visitWidgets(openedWindows[0], (widget) => {
			if (widget.minimum === 0 && widget.maximum === 6400) {
				maximumSpinners.push(widget);
			}
		});
		expect(maximumSpinners).toHaveLength(1);
		const onChange = maximumSpinners[0].onChange;
		if (typeof onChange !== "function") {
			throw new Error("Maximum duck count spinner is missing its change callback");
		}
		onChange(321);
		expect(maximumDuckCountStore.get()).toBe(321);
	});

	it("shows scan status and skips a second scan while one is active", async () => {
		tilesCalculatedStore.set(false);
		scanInProgressStore.set(true);
		const { openWindow } = await import("../src/ui");
		openWindow();
		expect(findWidget("Scanning the park...")).toBeDefined();
		statusTextStore.set("Custom status");
		expect(findWidget("Custom status")).toBeDefined();
		expect(ctx.pendingTimers).toBe(0);
	});

	it("ignores adjustment requests during busy states", async () => {
		const { openWindow } = await import("../src/ui");
		openWindow();
		scanInProgressStore.set(true);
		clickButton("Adjust and assign");
		expect(openedWindows).toHaveLength(1);
		expect(ctx.actions).toHaveLength(0);
	});

	it("re-checks the busy state after a destructive confirmation", async () => {
		setGameMap(
			fakeMap(
				{ x: 1, y: 1 },
				{},
				{ staff: [fakeStaffWithPatrol(1, "handyman", 0, [{ x: 0, y: 0 }])] },
			),
		);
		const { openWindow } = await import("../src/ui");
		openWindow();
		clickButton("Adjust and assign");
		scanInProgressStore.set(true);
		clickButton("Fire 1 and adjust");
		expect(ctx.actionsOfType("stafffire")).toHaveLength(0);
		clickButton("Cancel");
	});

	it("re-checks the adjust-in-progress guard after a destructive confirmation", async () => {
		ctx.deferActions = true;
		inFlightAdjustmentObjects();
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"5,5": { surface: { baseHeight: 0, hasOwnership: true }, footpaths: [{ baseZ: 0 }] },
					"6,5": { surface: { baseHeight: 0, hasOwnership: true }, footpaths: [{ baseZ: 0 }] },
				},
				{
					staff: [
						fakeStaffWithPatrol(1, "handyman", 0, [{ x: 5, y: 5 }]),
						fakeStaffWithPatrol(2, "handyman", 0, [{ x: 6, y: 5 }]),
					],
				},
			),
		);
		const { openWindow } = await import("../src/ui");
		openWindow();
		clickButton("Adjust and assign");
		expect(openedWindows).toHaveLength(2);
		clickButton("Fire 1 and adjust");
		expect(ctx.actionsOfType("stafffire")).toHaveLength(1);

		// The adjustment is still running (its callbacks are deferred), so the
		// stale confirmation button must not start a second pass, and a new
		// request from the main window must be dropped as well.
		const staffActions = ctx.actions.length;
		clickButton("Fire 1 and adjust");
		expect(ctx.actions.length).toBe(staffActions);
		clickButton("Adjust and assign");
		expect(ctx.actions.length).toBe(staffActions);
		expect(openedWindows).toHaveLength(2);
		drainDeferredWork();
	});

	it("ignores adjustment requests while an adjustment is already running", async () => {
		ctx.deferActions = true;
		inFlightAdjustmentObjects();
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{ "5,5": { surface: { baseHeight: 0, hasOwnership: true }, footpaths: [{ baseZ: 0 }] } },
			),
		);
		const { openWindow } = await import("../src/ui");
		openWindow();
		clickButton("Adjust and assign");
		const actionsAfterFirstRun = ctx.actions.length;
		const statusAfterFirstRun = statusTextStore.get();

		// While the first pass is still in flight, a second request must be
		// dropped before the preview is calculated or posted.
		clickButton("Adjust and assign");
		expect(ctx.actions.length).toBe(actionsAfterFirstRun);
		expect(statusTextStore.get()).toBe(statusAfterFirstRun);
		expect(openedWindows).toHaveLength(1);
		drainDeferredWork();
	});

	it("disables the adjust button while an adjustment or scan runs", async () => {
		ctx.deferActions = true;
		inFlightAdjustmentObjects();
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{ "5,5": { surface: { baseHeight: 0, hasOwnership: true }, footpaths: [{ baseZ: 0 }] } },
			),
		);
		const { openWindow } = await import("../src/ui");
		openWindow();
		const adjust = findWidget("Adjust and assign");
		const adjustDisabled = adjust?.disabled as FakeStore<boolean>;
		expect(adjustDisabled.get()).toBe(false);

		scanInProgressStore.set(true);
		expect(adjustDisabled.get()).toBe(true);
		scanInProgressStore.set(false);

		clickButton("Adjust and assign");
		expect(adjustDisabled.get()).toBe(true);
		scanInProgressStore.set(true);
		expect(adjustDisabled.get()).toBe(true);
		scanInProgressStore.set(false);
		drainDeferredWork();
		expect(adjustDisabled.get()).toBe(false);
	});

	it("keeps the auto toggle available after the first manual run completes", async () => {
		const { openWindow } = await import("../src/ui");
		openWindow();
		const toggle = findWidget("Automatic assignment is OFF");
		const toggleDisabled = toggle?.disabled as FakeStore<boolean>;
		expect(toggleDisabled.get()).toBe(true);

		hasRanAdjustAndAssignStore.set(true);
		expect(toggleDisabled.get()).toBe(false);
		autoEnabledStore.set(true);
		expect(toggleDisabled.get()).toBe(false);
		autoEnabledStore.set(false);
		expect(toggleDisabled.get()).toBe(false);
	});

	it("maps staffing differences to stat colours", async () => {
		const { differenceColor } = await import("../src/ui");
		expect(differenceColor(1)).toBe("{GREEN}");
		expect(differenceColor(-1)).toBe("{RED}");
		expect(differenceColor(0)).toBe("{BLACK}");
	});

	it("wires adjustment disabled state and auto toggle changes", async () => {
		const { openWindow } = await import("../src/ui");
		openWindow();
		const adjust = findWidget("Adjust and assign");
		const adjustDisabled = adjust?.disabled as FakeStore<boolean>;
		expect(adjustDisabled.get()).toBe(false);

		const autoToggle = findWidget("Automatic assignment is OFF");
		const onChange = autoToggle?.onChange as (pressed: boolean) => void;
		onChange(true);
		expect(autoEnabledStore.get()).toBe(true);
	});

	it("allows turning persisted auto mode off before the first manual run", async () => {
		ctx.settings.set("staffManager.autoEnabled.v1", false);
		const { openWindow } = await import("../src/ui");
		openWindow();
		autoEnabledStore.set(true);
		const on = findWidget("Automatic assignment is ON");
		const onDisabled = on?.disabled as FakeStore<boolean>;
		expect(onDisabled.get()).toBe(false);

		autoEnabledStore.set(false);
		const off = findWidget("Automatic assignment is OFF");
		const offDisabled = off?.disabled as FakeStore<boolean>;
		expect(offDisabled.get()).toBe(true);
	});
});
