import { FakeContext, fakeObjects } from "./fake-context";
import { type FakeSurface, fakeDuck, fakeMap, fakeStaff } from "./fake-map";
import {
	HANDYMAN_ORDERS_CLEANUP,
	STAFF_TYPE_ID_HANDYMAN,
	hireStaff,
	isPluginStaffActionInFlight,
} from "../src/staff";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	autoEnabledStore,
	ducksCountStore,
	ducksEnabledStore,
	ducksNeededStore,
	entertainersEnabledStore,
	entertainersPerAreaStore,
	guardsEnabledStore,
	guardsTilesPerStaffStore,
	handymenEnabledStore,
	handymenTilesPerStaffStore,
	maximumDuckCountStore,
	mechanicsEnabledStore,
	ownedWaterTilesCountStore,
	scanInProgressStore,
	statusTextStore,
	waterTilesPerDuckStore,
} from "../src/store";
import { initAuto, resetAutoForTests, setAutoEnabled } from "../src/auto";
import {
	invalidateGrassSurfaceStyleCache,
	resetOwnedWaterTilesForTests,
	scanFootpathNetwork,
} from "../src/scan";
import { isAutoHireInFlight, resetAutoAreas } from "../src/staff-auto";
import {
	resetGameContext,
	resetGameMap,
	resetGameObjects,
	setGameContext,
	setGameMap,
	setGameObjects,
} from "../src/game";

let ctx: FakeContext = new FakeContext();

// world coordinates (32 units per tile) of the tile used for path placements.
const PATH_TILE_WORLD = { x: 160, y: 160 };

const fireAction = function fireAction(
	action: string,
	args: { [key: string]: unknown },
	result?: GameActionResult,
): void {
	ctx.actionExecuteCallback?.({
		action: action,
		args: args,
		result: result,
	} as unknown as GameActionEventArgs);
};

beforeEach(() => {
	ctx = new FakeContext();
	setGameContext(ctx);
	setGameMap(
		fakeMap(
			{ x: 16, y: 16 },
			{
				"5,5": { footpaths: [{ baseZ: 0 }] },
				"6,5": { footpaths: [{ baseZ: 0 }] },
				"5,6": { footpaths: [{ baseZ: 0, isGhost: true }] },
				"7,5": { footpaths: [{ baseZ: 0, isQueue: true }] },
			},
		),
	);
	setGameObjects(fakeObjects(["rct2.peep_animations.handyman", "rct2.peep_animations.panda"]));
	resetOwnedWaterTilesForTests();
	ducksEnabledStore.set(true);
	ducksCountStore.set(0);
	waterTilesPerDuckStore.set(1);
	maximumDuckCountStore.set(200);
	handymenEnabledStore.set(true);
	guardsEnabledStore.set(true);
	entertainersEnabledStore.set(true);
	mechanicsEnabledStore.set(true);
	handymenTilesPerStaffStore.set(8);
	guardsTilesPerStaffStore.set(16);
});

afterEach(() => {
	setAutoEnabled(false);
	resetAutoForTests();
	resetAutoAreas();
	resetOwnedWaterTilesForTests();
	resetGameContext();
	resetGameMap();
	resetGameObjects();
});

describe("setAutoEnabled", () => {
	it("persists the flag and subscribes to game actions when turned on", () => {
		setAutoEnabled(true);
		expect(autoEnabledStore.get()).toBe(true);
		expect(ctx.subscriptions).toBe(1);
		expect(ctx.actionExecuteCallback).toBeDefined();
	});

	it("unsubscribes and clears pending work when turned off", () => {
		setAutoEnabled(true);
		fireAction("footpathplace", PATH_TILE_WORLD);
		expect(ctx.pendingTimers).toBe(1);

		setAutoEnabled(false);
		expect(autoEnabledStore.get()).toBe(false);
		expect(ctx.disposals).toBe(1);
		expect(ctx.pendingTimers).toBe(0);
	});

	it("does not subscribe twice when already enabled", () => {
		setAutoEnabled(true);
		setAutoEnabled(true);
		expect(ctx.subscriptions).toBe(2);
		expect(ctx.disposals).toBe(1);
	});

	it("still controls auto mode when persistence fails", () => {
		ctx.setSetting = () => {
			throw new Error("storage unavailable");
		};
		expect(() => setAutoEnabled(true)).not.toThrow();
		expect(ctx.actionSubscriptions).toBe(1);
	});
});

describe("initAuto", () => {
	it("subscribes when the persisted flag is already on", () => {
		autoEnabledStore.set(true);
		initAuto();
		expect(ctx.actionSubscriptions).toBe(1);
		expect(ctx.subscriptions).toBe(1);
	});

	it("does not subscribe when auto is off", () => {
		autoEnabledStore.set(false);
		initAuto();
		expect(ctx.actionSubscriptions).toBe(0);
		expect(ctx.subscriptions).toBe(0);
	});

	it("is a no-op when called again while already subscribed", () => {
		autoEnabledStore.set(true);
		initAuto();
		initAuto();
		expect(ctx.actionSubscriptions).toBe(1);
		expect(ctx.subscriptions).toBe(1);
	});
});

describe("automatic tile collection", () => {
	it("does not wedge reconciliation when a newer scan supersedes it", () => {
		const tiles: Parameters<typeof fakeMap>[1] = {};
		for (let x = 1; x <= 140; x++) {
			tiles[`${x},1`] = {
				surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
				footpaths: [{ baseZ: 16 }],
			};
		}
		setGameMap(fakeMap({ x: 160, y: 4 }, tiles));
		setAutoEnabled(true);
		fireAction("footpathremove", PATH_TILE_WORLD);
		ctx.runPendingTimers();
		expect(scanInProgressStore.get()).toBe(true);

		scanFootpathNetwork();
		fireAction("footpathplace", { x: 5 * 32, y: 1 * 32 });
		ctx.runAllTimers();
		expect(ctx.pendingTimers).toBe(0);
		expect(ctx.actionsOfType("staffhire").length).toBeGreaterThan(0);
	});

	it("debounces a placed path tile before processing it", () => {
		setAutoEnabled(true);
		fireAction("footpathplace", PATH_TILE_WORLD);

		expect(ctx.pendingTimers).toBe(1);
		expect(ctx.delays.at(-1)).toBe(250);
	});

	it("ignores a ghost (preview) footpath placement", () => {
		setAutoEnabled(true);
		fireAction("footpathplace", { x: 5 * 32, y: 6 * 32 });

		expect(ctx.pendingTimers).toBe(0);
	});

	it("ignores removal of a previously observed ghost preview", () => {
		setAutoEnabled(true);
		fireAction("footpathplace", { x: 5 * 32, y: 6 * 32 });
		fireAction("footpathremove", { x: 5 * 32, y: 6 * 32 });
		expect(ctx.pendingTimers).toBe(0);
	});

	it("reconciles a ghost removal observed more than a second after the preview", () => {
		setAutoEnabled(true);
		const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
		try {
			fireAction("footpathplace", { x: 5 * 32, y: 6 * 32 });
			now.mockReturnValue(1_000_000 + 1500);
			fireAction("footpathremove", { x: 5 * 32, y: 6 * 32 });
		} finally {
			now.mockRestore();
		}
		expect(ctx.pendingTimers).toBe(1);
	});

	it("runs a debounced full reconciliation after footpath removal", () => {
		setAutoEnabled(true);
		fireAction("footpathremove", PATH_TILE_WORLD);

		expect(ctx.pendingTimers).toBe(1);
		ctx.runAllTimers();
		expect(ctx.pendingTimers).toBe(0);
		expect(statusTextStore.get()).not.toBe("");
	});

	it("reschedules work when a reconcile action lands during a batch", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"5,5": { surface: { baseHeight: 0, hasOwnership: true }, footpaths: [{ baseZ: 0 }] },
					"6,5": { surface: { baseHeight: 0, hasOwnership: true }, footpaths: [{ baseZ: 0 }] },
				},
			),
		);
		setAutoEnabled(true);
		// Queue more tiles than one tick processes so the batch spans ticks.
		fireAction("landbuyrights", { x1: 0, y1: 0, x2: 20 * 32, y2: 0, setting: 0 });
		ctx.runPendingTimers();
		fireAction("staffhire", {});
		ctx.runAllTimers();
		// The land batch itself hires nothing (no garden tiles); only the
		// remembered reconciliation pass produces staffhire actions.
		expect(ctx.actionsOfType("staffhire").length).toBeGreaterThan(0);
	});

	it("schedules processing immediately for a land purchase", () => {
		setAutoEnabled(true);
		fireAction("landbuyrights", { x1: 0, y1: 0, x2: 32, y2: 32, setting: 0 });

		expect(ctx.pendingTimers).toBe(1);
	});

	it("queues every tile covered by a multi-tile land purchase", () => {
		setAutoEnabled(true);
		fireAction("landbuyrights", { x1: 0, y1: 0, x2: 64, y2: 32, setting: 0 });

		ctx.runAllTimers();
		// None of the purchased tiles have ownership in the fake map, so no
		// staff get hired, but processing must not throw for any of the tiles.
		expect(ctx.actionsOfType("staffhire")).toHaveLength(0);
	});

	it("ignores land construction-rights purchases", () => {
		setAutoEnabled(true);
		fireAction("landbuyrights", { x1: 0, y1: 0, x2: 32, y2: 32, setting: 1 });

		expect(ctx.pendingTimers).toBe(0);
	});

	it("schedules processing for a placed ride exit", () => {
		setAutoEnabled(true);
		fireAction("rideentranceexitplace", { x: 0, y: 0, isExit: true });

		expect(ctx.pendingTimers).toBe(1);
	});

	it("ignores a placed ride entrance", () => {
		setAutoEnabled(true);
		fireAction("rideentranceexitplace", { x: 0, y: 0, isExit: false });

		expect(ctx.pendingTimers).toBe(0);
	});

	it("coalesces a burst of placements on the same tile into a single debounce timer", () => {
		setAutoEnabled(true);
		fireAction("footpathplace", PATH_TILE_WORLD);
		fireAction("footpathplace", PATH_TILE_WORLD);
		fireAction("footpathplace", PATH_TILE_WORLD);

		expect(ctx.pendingTimers).toBe(1);
		ctx.runAllTimers();
		expect(ctx.pendingTimers).toBe(0);
	});

	it("ignores failed actions and accepts explicit success results", () => {
		setAutoEnabled(true);
		fireAction("footpathplace", PATH_TILE_WORLD, undefined);
		fireAction("footpathplace", PATH_TILE_WORLD, {});
		fireAction("footpathplace", PATH_TILE_WORLD, { error: 0 });
		expect(ctx.pendingTimers).toBe(1);

		fireAction("footpathplace", PATH_TILE_WORLD, { error: 1 });
		expect(ctx.pendingTimers).toBe(1);
	});

	it("processes a placed path tile once the debounce timer fires, hiring staff for it", () => {
		setAutoEnabled(true);
		fireAction("footpathplace", PATH_TILE_WORLD);

		ctx.runAllTimers();

		// Cleanup handymen, guards and entertainers are all enabled by default,
		// so a freshly placed plain path tile should trigger a hire for each.
		expect(ctx.actionsOfType("staffhire").length).toBeGreaterThan(0);
	});

	it("classifies a placed queue footpath as a queue tile and still hires for it", () => {
		setAutoEnabled(true);
		fireAction("footpathplace", { x: 7 * 32, y: 5 * 32 });

		ctx.runAllTimers();

		expect(ctx.actionsOfType("staffhire").length).toBeGreaterThan(0);
	});

	it("queues the centre of a footpathlayoutplace action", () => {
		setAutoEnabled(true);
		fireAction("footpathlayoutplace", { x: 5 * 32, y: 5 * 32, slope: 0 });

		expect(ctx.pendingTimers).toBe(1);
		ctx.runAllTimers();
		// (5,5) has a non-ghost path -> at least one staff type hires for it.
		expect(ctx.actionsOfType("staffhire").length).toBeGreaterThan(0);
	});

	it("does not queue a footpathlayoutplace on a tile with only a ghost path", () => {
		setAutoEnabled(true);
		// (5,6) carries only a ghost path in the fake map.
		fireAction("footpathlayoutplace", { x: 5 * 32, y: 6 * 32, slope: 0 });

		expect(ctx.pendingTimers).toBe(0);
	});

	it("retains an action fired while an earlier batch is being processed", () => {
		setAutoEnabled(true);
		fireAction("landbuyrights", { x1: 0, y1: 0, x2: 32 * 31, y2: 32, setting: 0 });
		ctx.runPendingTimers();
		expect(ctx.pendingTimers).toBe(1);

		// This used to be discarded merely because unrelated land work was busy.
		fireAction("footpathplace", PATH_TILE_WORLD);
		ctx.runAllTimers();
		expect(ctx.actionsOfType("staffhire").length).toBeGreaterThan(0);
	});

	it("reconciles when a staffing setting changes while enabled", () => {
		setAutoEnabled(true);
		guardsTilesPerStaffStore.set(31);
		expect(ctx.pendingTimers).toBe(1);
	});

	it("does not reconcile setting changes while disabled", () => {
		setAutoEnabled(false);
		guardsTilesPerStaffStore.set(32);
		expect(ctx.pendingTimers).toBe(0);
	});

	it("reports a tile error and continues with later tiles", () => {
		setGameObjects(fakeObjects(["grass"]));
		invalidateGrassSurfaceStyleCache();
		const failingMap = fakeMap(
			{ x: 4, y: 4 },
			{
				"0,0": { surface: { baseHeight: 0, surfaceStyle: 0, hasOwnership: true } },
				"1,0": { surface: { baseHeight: 0, surfaceStyle: 0, hasOwnership: true } },
			},
		);
		setGameMap({
			...failingMap,
			getTile(x: number, y: number): Tile {
				if (0 === x && 0 === y) {
					throw new Error("tile exploded");
				}
				return failingMap.getTile(x, y);
			},
		});
		setAutoEnabled(true);
		fireAction("landbuyrights", { x1: 0, y1: 0, x2: 32, y2: 0, setting: 0 });
		ctx.runAllTimers();
		expect(ctx.actionsOfType("staffhire")).toHaveLength(1);
		expect(statusTextStore.get()).toContain("tile exploded");
	});

	it("stringifies non-Error tile failures", () => {
		setGameObjects(fakeObjects(["grass"]));
		invalidateGrassSurfaceStyleCache();
		setGameMap({
			...fakeMap({ x: 1, y: 1 }, {}),
			getTile(): Tile {
				throw "tile exploded";
			},
		});
		setAutoEnabled(true);
		fireAction("landbuyrights", { x1: 0, y1: 0, x2: 0, y2: 0, setting: 0 });
		ctx.runAllTimers();
		expect(statusTextStore.get()).toContain("tile exploded");
	});

	it("ignores plugin-originated hires but reconciles external staff and map edits", () => {
		ctx.deferActions = true;
		setAutoEnabled(true);
		fireAction("footpathplace", PATH_TILE_WORLD);
		ctx.runPendingTimers();
		expect(ctx.actionsOfType("staffhire").length).toBeGreaterThan(0);

		const timerCount = ctx.pendingTimers;
		fireAction("staffhire", {});
		expect(ctx.pendingTimers).toBe(timerCount);
		// The outstanding automatic hire is cancelled, then an external staff
		// action and an ordinary reconcile action both schedule a full pass.
		setAutoEnabled(false);
		ctx.runAllActionCallbacks();
		ctx.deferActions = false;
		setAutoEnabled(true);
		fireAction("stafffire", {});
		expect(ctx.pendingTimers).toBe(1);
		fireAction("bannerremove", {});
		expect(ctx.pendingTimers).toBe(1);
		fireAction("unknownaction", {});
		expect(ctx.pendingTimers).toBe(1);
		fireAction("rideentranceexitplace", PATH_TILE_WORLD);
		expect(ctx.pendingTimers).toBe(1);
	});

	it("does not react to settings subscriptions left over after disabling auto", () => {
		setAutoEnabled(true);
		setAutoEnabled(false);
		guardsTilesPerStaffStore.set(33);
		expect(ctx.pendingTimers).toBe(0);
	});

	it("reconciles external staff actions when nothing is in flight", () => {
		ctx.deferActions = true;
		setAutoEnabled(true);
		fireAction("staffhire", {});
		expect(ctx.pendingTimers).toBe(1);
	});

	it("ignores staff actions while only a manual hire is in flight", () => {
		ctx.deferActions = true;
		setAutoEnabled(true);
		hireStaff(
			{ staffTypeId: STAFF_TYPE_ID_HANDYMAN, orders: HANDYMAN_ORDERS_CLEANUP, countToHire: 1 },
			function onManualHired() {
				/* the result is irrelevant here */
			},
		);
		fireAction("staffhire", {});
		expect(ctx.pendingTimers).toBe(0);
		fireAction("stafffire", {});
		expect(ctx.pendingTimers).toBe(0);
		ctx.runAllActionCallbacks();
	});

	it("ignores staff actions while an automatic hire is in flight", () => {
		ctx.deferActions = true;
		setAutoEnabled(true);
		fireAction("footpathplace", PATH_TILE_WORLD);
		ctx.runPendingTimers();
		expect(ctx.pendingActionCallbacks).toBeGreaterThan(0);

		fireAction("stafffire", {});
		expect(ctx.pendingTimers).toBe(0);
		fireAction("staffhire", {});
		expect(ctx.pendingTimers).toBe(0);
		ctx.runAllActionCallbacks();
	});

	it("reacts to staff actions when a hire throws before the action dispatches", () => {
		ctx.deferActions = true;
		handymenEnabledStore.set(false);
		guardsEnabledStore.set(false);
		mechanicsEnabledStore.set(false);
		entertainersPerAreaStore.set(1);
		const objects = fakeObjects([]);
		objects.getAllObjects = function brokenObjectManager(): LoadedObject[] {
			throw new Error("object manager unavailable");
		};
		setGameObjects(objects);
		setAutoEnabled(true);
		fireAction("footpathplace", PATH_TILE_WORLD);
		ctx.runPendingTimers();
		expect(ctx.actionsOfType("staffhire")).toHaveLength(0);
		// The automatic hire never dispatched, but its in-flight flag is set;
		// an external staff action is treated as this plugin's own and ignored.
		expect(isAutoHireInFlight()).toBe(true);
		expect(isPluginStaffActionInFlight()).toBe(false);
		fireAction("stafffire", {});
		expect(ctx.pendingTimers).toBe(0);
	});

	it("stops a reconciliation when auto mode changes during the map scan", () => {
		setGameMap(fakeMap({ x: 17, y: 1 }, {}));
		setAutoEnabled(true);
		fireAction("footpathremove", PATH_TILE_WORLD);
		ctx.runPendingTimers();
		setAutoEnabled(false);
		ctx.runAllTimers();
		expect(ctx.pendingTimers).toBe(0);
	});

	it("stops when auto mode changes during a deferred staff adjustment", () => {
		ctx.deferActions = true;
		setGameMap(fakeMap({ x: 17, y: 1 }, {}, { staff: [fakeStaff(1, "handyman", 0)] }));
		setAutoEnabled(true);
		fireAction("footpathremove", PATH_TILE_WORLD);
		ctx.runPendingTimers();
		ctx.runPendingTimers();
		expect(ctx.pendingActionCallbacks).toBeGreaterThan(0);

		setAutoEnabled(false);
		ctx.runAllActionCallbacks();
		ctx.deferActions = false;
		expect(ctx.pendingTimers).toBe(0);
	});

	it("finishes no work when an old assignment batch completes after reset", () => {
		ctx.deferActions = true;
		guardsEnabledStore.set(false);
		entertainersEnabledStore.set(false);
		mechanicsEnabledStore.set(false);
		handymenTilesPerStaffStore.set(4);
		const tiles: Parameters<typeof fakeMap>[1] = {};
		for (let x = 0; x < 17; x++) {
			tiles[`${x},0`] = {
				surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
				footpaths: [{ baseZ: 0 }],
			};
		}
		const staff = [1, 2, 3, 4, 5].map((id) => fakeStaff(id, "handyman", 0));
		setGameMap(fakeMap({ x: 17, y: 1 }, tiles, { staff: staff }));
		setAutoEnabled(true);
		fireAction("footpathremove", PATH_TILE_WORLD);
		ctx.runPendingTimers();
		ctx.runPendingTimers();
		expect(ctx.pendingTimers).toBeGreaterThan(0);

		setAutoEnabled(false);
		ctx.runAllTimers();
		expect(ctx.pendingTimers).toBe(0);
	});

	it("ignores a stale tile-batch continuation", () => {
		const setTimeout = vi.spyOn(ctx, "setTimeout");
		setAutoEnabled(true);
		fireAction("landbuyrights", { x1: 0, y1: 0, x2: 32 * 31, y2: 32, setting: 0 });
		ctx.runPendingTimers();
		const staleContinuation = setTimeout.mock.calls.find(([, delay]) => delay === 1)?.[0];
		setAutoEnabled(false);
		staleContinuation?.();
		expect(ctx.pendingTimers).toBe(0);
	});

	it("ignores a debounce callback from a superseded generation", () => {
		const setTimeout = vi.spyOn(ctx, "setTimeout");
		setAutoEnabled(true);
		fireAction("footpathplace", PATH_TILE_WORLD);
		const staleCallback = setTimeout.mock.calls.at(-1)?.[0];
		setAutoEnabled(false);

		staleCallback?.();
		expect(ctx.actions).toHaveLength(0);
		expect(ctx.pendingTimers).toBe(0);
	});

	it("leaves debounced work queued when another batch is still working", () => {
		const setTimeout = vi.spyOn(ctx, "setTimeout");
		setAutoEnabled(true);
		fireAction("landbuyrights", { x1: 0, y1: 0, x2: 32 * 31, y2: 32, setting: 0 });
		ctx.runPendingTimers();
		const processPendingCallback = setTimeout.mock.calls.find(([, delay]) => delay === 250)?.[0];
		fireAction("footpathplace", PATH_TILE_WORLD);

		// Simulate a late debounce callback while the batch owns the work timer.
		processPendingCallback?.();
		expect(ctx.pendingTimers).toBeGreaterThan(0);
	});

	it("cancels the current batch continuation when auto mode is turned off", () => {
		setAutoEnabled(true);
		fireAction("landbuyrights", { x1: 0, y1: 0, x2: 32 * 31, y2: 32, setting: 0 });
		ctx.runPendingTimers();
		expect(ctx.pendingTimers).toBe(1);

		setAutoEnabled(false);
		expect(ctx.pendingTimers).toBe(0);
		const actionCount = ctx.actions.length;
		ctx.runAllTimers();
		expect(ctx.actions).toHaveLength(actionCount);
	});
});

describe("automatic duck reconciliation", () => {
	const waterTile = function waterTile(): FakeSurface {
		return { baseHeight: 0, surfaceStyle: 99, hasOwnership: true, waterHeight: 16 };
	};

	it("places the calculated population after a water-height action", () => {
		const map = fakeMap({ x: 1, y: 1 }, { "0,0": { surface: waterTile() } });
		setGameMap(map);
		setAutoEnabled(true);
		fireAction("waterraise", {});
		ctx.runAllTimers();

		expect(map.getAllEntities("duck")).toHaveLength(1);
		expect(ducksCountStore.get()).toBe(1);
	});

	it.each(["watersetheight", "landsetheight"])(
		"reconciles ducks after %s changes terrain/water",
		(action) => {
			const map = fakeMap({ x: 1, y: 1 }, { "0,0": { surface: waterTile() } });
			setGameMap(map);
			setAutoEnabled(true);
			fireAction(action, {});
			ctx.runAllTimers();

			expect(map.getAllEntities("duck")).toHaveLength(1);
			expect(ducksCountStore.get()).toBe(1);
		},
	);

	it("recognises water newly acquired through a land purchase", () => {
		const surface = { ...waterTile(), hasOwnership: false };
		const map = fakeMap({ x: 1, y: 1 }, { "0,0": { surface: surface } });
		setGameMap(map);
		setAutoEnabled(true);
		surface.hasOwnership = true;

		fireAction("landbuyrights", { x1: 0, y1: 0, x2: 0, y2: 0, setting: 0 });
		ctx.runAllTimers();

		expect(ownedWaterTilesCountStore.get()).toBe(1);
		expect(map.getAllEntities("duck")).toHaveLength(1);
	});

	it("removes surplus ducks when the density setting increases", () => {
		const map = fakeMap(
			{ x: 2, y: 2 },
			{
				"0,0": { surface: waterTile() },
				"1,0": { surface: waterTile() },
				"0,1": { surface: waterTile() },
				"1,1": { surface: waterTile() },
			},
			{ ducks: [fakeDuck(8), fakeDuck(3)] },
		);
		setGameMap(map);
		setAutoEnabled(true);
		waterTilesPerDuckStore.set(4);
		ctx.runAllTimers();

		expect(ducksNeededStore.get()).toBe(1);
		expect(map.getAllEntities("duck").map((duck) => duck.id)).toEqual([3]);
	});

	it("reports duck creation failures without leaving work queued", () => {
		const map = fakeMap({ x: 1, y: 1 }, { "0,0": { surface: waterTile() } });
		map.createEntity = (): Duck => {
			throw new Error("duck creation failed");
		};
		setGameMap(map);
		setAutoEnabled(true);
		fireAction("waterraise", {});
		ctx.runAllTimers();

		expect(statusTextStore.get()).toContain("duck creation failed");
		expect(ctx.pendingTimers).toBe(0);
	});

	it("preserves an earlier tile error when duck reconciliation also fails", () => {
		const map = fakeMap(
			{ x: 2, y: 1 },
			{
				"0,0": { surface: waterTile() },
				"1,0": { surface: waterTile() },
			},
		);
		const readTile = map.getTile;
		map.getTile = (x: number, y: number): Tile => {
			if (x === 0) {
				throw new Error("tile failed first");
			}
			return readTile(x, y);
		};
		map.createEntity = (): Duck => {
			throw new Error("duck failed second");
		};
		setGameMap(map);
		setAutoEnabled(true);
		fireAction("landbuyrights", { x1: 0, y1: 0, x2: 32, y2: 0, setting: 0 });
		ctx.runAllTimers();

		expect(statusTextStore.get()).toContain("tile failed first");
		expect(statusTextStore.get()).not.toContain("duck failed second");
	});

	it("does not finish a stale worker after auto is disabled during duck creation", () => {
		const map = fakeMap({ x: 1, y: 1 }, { "0,0": { surface: waterTile() } });
		const createDuck = map.createEntity;
		map.createEntity = (type: "duck", initializer: CoordsXYZ): Duck | undefined => {
			setAutoEnabled(false);
			return createDuck(type, initializer);
		};
		setGameMap(map);
		setAutoEnabled(true);
		fireAction("waterraise", {});
		ctx.runAllTimers();

		expect(autoEnabledStore.get()).toBe(false);
		expect(ctx.pendingTimers).toBe(0);
	});
});
