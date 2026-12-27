import { FakeContext, fakeObjects } from "./fake-context";
import {
	HANDYMAN_ORDERS_CLEANUP,
	HANDYMAN_ORDERS_GARDENING,
	STAFF_TYPE_ID_ENTERTAINER,
	STAFF_TYPE_ID_SECURITY,
	adjustAndAssignAutoMechanics,
	adjustStaffCounts,
	assignStaff,
	canTeleportMechanic,
	countStaffedRideExitFronts,
	findNearestPathInOrderedTiles,
	getStaffAreas,
	isExitAlreadyAssigned,
	isPeepPlaceableTile,
	matchStaffToAreas,
	refreshHiredAndAssignedStaffCounts,
	worldToTileX,
} from "../src/staff";
import { type PathTileInfo, scanFootpathNetwork } from "../src/scan";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	cleanupAreaSizesStore,
	entertainersAssignedStore,
	entertainersEnabledStore,
	entertainersHiredStore,
	entertainersNeededStore,
	entertainersPerAreaStore,
	entertainersTilesPerStaffStore,
	gardenAreaSizesStore,
	guardsAssignedStore,
	guardsEnabledStore,
	guardsHiredStore,
	guardsNeededStore,
	guardsTilesPerStaffStore,
	handymenAssignedStore,
	handymenCleanupNeededStore,
	handymenEnabledStore,
	handymenGardeningNeededStore,
	handymenHiredStore,
	handymenMowerTilesPerStaffStore,
	handymenTilesPerStaffStore,
	mechanicsAssignedStore,
	mechanicsEnabledStore,
	mechanicsHiredStore,
	mechanicsNeededStore,
	pathTilesCountStore,
	plainPathAreaSizesStore,
	progressStore,
	queueTilesCountStore,
	rideExitCountStore,
	statusTextStore,
} from "../src/store";
import { fakeMap, fakeRide, fakeStaff, fakeStaffWithPatrol } from "./fake-map";
import {
	resetGameContext,
	resetGameMap,
	resetGameObjects,
	setGameContext,
	setGameMap,
	setGameObjects,
} from "../src/game";

let ctx: FakeContext = new FakeContext();

const entranceElement = function entranceElement() {
	return { type: "entrance", sequence: 0 } as unknown as TileElement;
};

beforeEach(() => {
	ctx = new FakeContext();
	setGameContext(ctx);
	setGameMap(fakeMap({ x: 16, y: 16 }));
	setGameObjects(
		fakeObjects([
			"rct2.peep_animations.handyman",
			"rct2.peep_animations.panda",
			"rct2.peep_animations.tiger",
		]),
	);
	// Defaults: everything enabled with sane "tiles per staff" values.
	handymenEnabledStore.set(true);
	guardsEnabledStore.set(true);
	entertainersEnabledStore.set(true);
	mechanicsEnabledStore.set(true);
	handymenTilesPerStaffStore.set(2);
	guardsTilesPerStaffStore.set(2);
	handymenMowerTilesPerStaffStore.set(2);
	pathTilesCountStore.set(0);
	queueTilesCountStore.set(0);
	cleanupAreaSizesStore.set([]);
	plainPathAreaSizesStore.set([]);
	gardenAreaSizesStore.set([]);
	rideExitCountStore.set(0);
	handymenCleanupNeededStore.set(0);
	handymenGardeningNeededStore.set(0);
	guardsNeededStore.set(0);
	entertainersNeededStore.set(0);
	mechanicsNeededStore.set(0);
	adjustStaffCounts();
});

afterEach(() => {
	resetGameContext();
	resetGameMap();
	resetGameObjects();
});

describe("adjustStaffCounts", () => {
	it("refreshes counts and reports done when there is no work to do", () => {
		setGameMap(
			fakeMap({ x: 8, y: 8 }, {}, { staff: [fakeStaff(1, "handyman", HANDYMAN_ORDERS_CLEANUP)] }),
		);
		handymenCleanupNeededStore.set(1);
		handymenGardeningNeededStore.set(0);
		guardsNeededStore.set(0);
		entertainersNeededStore.set(0);
		mechanicsNeededStore.set(0);

		let completed = false;
		adjustStaffCounts(function onComplete() {
			completed = true;
		});

		expect(completed).toBe(true);
		expect(progressStore.get()).toBe(0.4);
		expect(ctx.actionsOfType("staffhire")).toHaveLength(0);
		expect(ctx.actionsOfType("stafffire")).toHaveLength(0);
	});

	it("treats a zero-error action result as success", () => {
		setGameMap(fakeMap({ x: 8, y: 8 }, {}, { staff: [] }));
		handymenCleanupNeededStore.set(1);
		handymenGardeningNeededStore.set(0);
		ctx.actionResult = { error: 0 };

		let completed = false;
		adjustStaffCounts(function onComplete() {
			completed = true;
		});

		expect(completed).toBe(true);
		expect(ctx.actionsOfType("staffhire")).toHaveLength(1);
		// With no recorded errors a following Assign finishes with the plain
		// done status rather than an error summary.
		assignStaff();
		expect(statusTextStore.get().toLowerCase()).not.toContain("error");
		expect(statusTextStore.get().toLowerCase()).toContain("done");
	});

	it("reclassifies existing handymen instead of firing and rehiring for a changed split", () => {
		const staff = [
			fakeStaff(1, "handyman", HANDYMAN_ORDERS_CLEANUP),
			fakeStaff(2, "handyman", HANDYMAN_ORDERS_CLEANUP),
		];
		setGameMap(fakeMap({ x: 8, y: 8 }, {}, { staff: staff }));
		handymenCleanupNeededStore.set(1);
		handymenGardeningNeededStore.set(1);
		guardsNeededStore.set(0);
		entertainersNeededStore.set(0);
		mechanicsNeededStore.set(0);

		adjustStaffCounts();
		ctx.runAllTimers();
		expect(ctx.actionsOfType("stafffire")).toHaveLength(0);
		expect(ctx.actionsOfType("staffhire")).toHaveLength(0);
		expect(staff[0].orders).toBe(HANDYMAN_ORDERS_CLEANUP);
		expect(staff[1].orders).toBe(HANDYMAN_ORDERS_GARDENING);
	});

	it("hires the number of missing handymen of the right purpose", () => {
		setGameMap(fakeMap({ x: 8, y: 8 }));
		handymenCleanupNeededStore.set(2);
		handymenGardeningNeededStore.set(1);
		guardsNeededStore.set(0);
		entertainersNeededStore.set(0);
		mechanicsNeededStore.set(0);

		let completed = false;
		adjustStaffCounts(function onComplete() {
			completed = true;
		});
		ctx.runAllTimers();

		expect(completed).toBe(true);
		const hires = ctx.actionsOfType("staffhire");
		// 2 cleanup + 1 gardening.
		expect(hires).toHaveLength(3);
		expect(
			hires.filter((h) => (h.args.staffOrders as number) === HANDYMAN_ORDERS_CLEANUP),
		).toHaveLength(2);
		expect(
			hires.filter((h) => (h.args.staffOrders as number) === HANDYMAN_ORDERS_GARDENING),
		).toHaveLength(1);
	});

	it("fires the oldest staff first when overstaffed", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{},
				{
					staff: [
						fakeStaff(1, "handyman", HANDYMAN_ORDERS_CLEANUP),
						fakeStaff(2, "handyman", HANDYMAN_ORDERS_CLEANUP),
						fakeStaff(3, "handyman", HANDYMAN_ORDERS_CLEANUP),
					],
				},
			),
		);
		handymenCleanupNeededStore.set(1);
		handymenGardeningNeededStore.set(0);
		guardsNeededStore.set(0);
		entertainersNeededStore.set(0);
		mechanicsNeededStore.set(0);

		let completed = false;
		adjustStaffCounts(function onComplete() {
			completed = true;
		});
		ctx.runAllTimers();

		expect(completed).toBe(true);
		const fires = ctx.actionsOfType("stafffire");
		expect(fires).toHaveLength(2);
		// Oldest entities (lowest ids) fired first.
		expect(fires.map((f) => f.args.id)).toEqual([1, 2]);
	});

	it("leaves disabled staff types untouched during adjustment", () => {
		const handyman = fakeStaff(1, "handyman", HANDYMAN_ORDERS_CLEANUP);
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{},
				{
					staff: [
						handyman,
						fakeStaff(2, "security"),
						fakeStaff(3, "entertainer"),
						fakeStaff(4, "mechanic"),
					],
				},
			),
		);
		handymenEnabledStore.set(false);
		guardsEnabledStore.set(false);
		entertainersEnabledStore.set(false);
		mechanicsEnabledStore.set(false);
		handymenCleanupNeededStore.set(0);
		handymenGardeningNeededStore.set(0);
		guardsNeededStore.set(0);
		entertainersNeededStore.set(0);
		mechanicsNeededStore.set(0);

		adjustStaffCounts();
		ctx.runAllTimers();

		expect(ctx.actionsOfType("stafffire")).toHaveLength(0);
		expect(ctx.actionsOfType("staffhire")).toHaveLength(0);
		expect(handyman.orders).toBe(HANDYMAN_ORDERS_CLEANUP);
	});

	it("skips staff without ids while sorting surplus handymen", () => {
		const staff = [1, 2].map(() => {
			// eslint-disable-next-line unicorn/no-null -- invalid staff ids are ignored by fire collection.
			return { ...fakeStaff(1, "handyman", HANDYMAN_ORDERS_CLEANUP), id: null } as unknown as Staff;
		});
		setGameMap(fakeMap({ x: 8, y: 8 }, {}, { staff: staff }));
		handymenCleanupNeededStore.set(0);
		handymenGardeningNeededStore.set(0);
		guardsNeededStore.set(0);
		entertainersNeededStore.set(0);
		mechanicsNeededStore.set(0);
		adjustStaffCounts();
		ctx.runAllTimers();
		expect(ctx.actionsOfType("stafffire")).toHaveLength(0);
	});

	it("combines hires and fires across all staff types", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{},
				{
					staff: [
						fakeStaff(1, "handyman", HANDYMAN_ORDERS_CLEANUP),
						fakeStaff(2, "mechanic"),
						fakeStaff(3, "mechanic"),
					],
				},
			),
		);
		handymenCleanupNeededStore.set(1);
		handymenGardeningNeededStore.set(0);
		guardsNeededStore.set(1);
		entertainersNeededStore.set(1);
		mechanicsNeededStore.set(1);

		let completed = false;
		adjustStaffCounts(function onComplete() {
			completed = true;
		});
		ctx.runAllTimers();

		expect(completed).toBe(true);
		const hires = ctx.actionsOfType("staffhire");
		const fires = ctx.actionsOfType("stafffire");
		// one security hire + one entertainer hire; one mechanic fired (oldest, id 2).
		expect(hires.map((h) => h.args.staffType)).toEqual([
			STAFF_TYPE_ID_SECURITY,
			STAFF_TYPE_ID_ENTERTAINER,
		]);
		expect(fires.map((f) => f.args.id)).toEqual([2]);
	});

	it.each([
		{ result: { error: 1, errorTitle: "title only" }, expected: "title only" },
		{ result: { error: 2 }, expected: "Staff action 2 failed" },
	])("reports adjustment failures without a message ($expected)", ({ result, expected }) => {
		handymenCleanupNeededStore.set(1);
		handymenGardeningNeededStore.set(0);
		guardsNeededStore.set(0);
		entertainersNeededStore.set(0);
		mechanicsNeededStore.set(0);
		ctx.actionResult = result;
		adjustStaffCounts();
		assignStaff();
		expect(statusTextStore.get()).toContain("1 staff action error(s)");
		expect(statusTextStore.get()).toContain(expected);
	});
});

describe("refreshHiredAndAssignedStaffCounts", () => {
	it("counts hired and assigned staff of each type", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{},
				{
					staff: [
						fakeStaffWithPatrol(1, "handyman"),
						fakeStaffWithPatrol(2, "handyman", 0, [{ x: 32, y: 32 }]),
						fakeStaffWithPatrol(3, "security"),
						fakeStaffWithPatrol(4, "mechanic"),
						fakeStaffWithPatrol(5, "mechanic", 0, [{ x: 32, y: 32 }]),
						fakeStaffWithPatrol(6, "entertainer"),
					],
				},
			),
		);
		refreshHiredAndAssignedStaffCounts();
		expect(handymenHiredStore.get()).toBe(2);
		expect(handymenAssignedStore.get()).toBe(1);
		expect(guardsHiredStore.get()).toBe(1);
		expect(guardsAssignedStore.get()).toBe(0);
		expect(mechanicsHiredStore.get()).toBe(2);
		expect(mechanicsAssignedStore.get()).toBe(1);
		expect(entertainersHiredStore.get()).toBe(1);
		expect(entertainersAssignedStore.get()).toBe(0);
	});
});

describe("canTeleportMechanic", () => {
	it("returns true only when the mechanic stands on a footpath tile", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"0,0": { footpaths: [{ baseZ: 16 }] },
					"1,1": {},
				},
			),
		);
		expect(canTeleportMechanic({ ...fakeStaff(1, "mechanic"), x: 5, y: 5 })).toBe(true);
		expect(canTeleportMechanic({ ...fakeStaff(2, "mechanic"), x: 40, y: 40 })).toBe(false);
	});
});

describe("countStaffedRideExitFronts", () => {
	it("counts only ride exits that have a footpath in front", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					// exit at (2,2) whose front path is south at (2,3) -> direction 3
					"2,3": { footpaths: [{ baseZ: 16 }] },
					// exit at (5,5) whose front side is west at (4,5), with no path
					"4,5": {},
				},
				{
					rides: [
						fakeRide("ride", [
							{ exit: { x: 2 * 32, y: 2 * 32, z: 16, direction: 3 } as never },
							{ exit: { x: 5 * 32, y: 5 * 32, z: 16, direction: 2 } as never },
						]),
						fakeRide("shop", [{ exit: { x: 3 * 32, y: 3 * 32, z: 16, direction: 0 } as never }]),
						// invalid (out of bounds / null) exits are ignored
						fakeRide("ride", [
							{ exit: undefined },
							{ exit: { x: 9999, y: 9999, z: 0, direction: 0 } as never },
						]),
					],
				},
			),
		);
		// The west-facing exit has no footpath in front -> not staffed.
		expect(countStaffedRideExitFronts()).toBe(1);
	});
});

describe("isExitAlreadyAssigned", () => {
	it("detects a mechanic already patrolling the exit tile", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{},
				{
					staff: [
						fakeStaffWithPatrol(1, "mechanic", 0, [
							{ x: 2 * 32, y: 2 * 32 },
							{ x: 2 * 32, y: 3 * 32 },
						]),
					],
				},
			),
		);
		expect(isExitAlreadyAssigned(2, 2)).toBe(true);
		expect(isExitAlreadyAssigned(9, 9)).toBe(false);
	});

	it("does not match patrol tiles that only share the exit's x coordinate", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{},
				{
					staff: [fakeStaffWithPatrol(1, "mechanic", 0, [{ x: 2 * 32, y: 2 * 32 }])],
				},
			),
		);
		expect(isExitAlreadyAssigned(2, 7)).toBe(false);
		expect(isExitAlreadyAssigned(2, 2)).toBe(true);
	});
});

describe("assignStaff (manual)", () => {
	it("runs the handymen/guards/entertainers/mechanics steps and finishes", () => {
		// A small park with an entrance and a path network, so the scanned
		// cache is populated before Assign is pressed.
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"1,1": {
						surface: { baseHeight: 0, ownership: 1, hasOwnership: true },
						customElements: [entranceElement()],
					},
					"1,2": {
						surface: { baseHeight: 0, surfaceStyle: 99, ownership: 1, hasOwnership: true },
						footpaths: [{ baseZ: 16 }],
					},
					"1,3": {
						surface: { baseHeight: 0, surfaceStyle: 99, ownership: 1, hasOwnership: true },
						footpaths: [{ baseZ: 16 }],
					},
				},
				{
					staff: [
						fakeStaff(1, "handyman", HANDYMAN_ORDERS_CLEANUP),
						fakeStaff(2, "handyman", HANDYMAN_ORDERS_GARDENING),
						fakeStaff(3, "security"),
						fakeStaff(4, "entertainer"),
						fakeStaff(5, "mechanic"),
					],
				},
			),
		);
		scanFootpathNetwork();
		ctx.runAllTimers();

		assignStaff();
		ctx.runAllTimers();

		expect(progressStore.get()).toBe(1);
		expect(statusTextStore.get().toLowerCase()).toContain("done");
		// Teleports are issued via the teleport queue (peeppickup actions).
		expect(ctx.actionsOfType("peeppickup").length).toBeGreaterThan(0);
	});
});

describe("component-aware path assignment", () => {
	it("assigns every component counted by Needed", () => {
		handymenEnabledStore.set(false);
		entertainersEnabledStore.set(false);
		mechanicsEnabledStore.set(false);
		guardsEnabledStore.set(true);
		guardsTilesPerStaffStore.set(2);
		const owned = { baseHeight: 0, surfaceStyle: 99, hasOwnership: true };
		const tiles: Parameters<typeof fakeMap>[1] = {
			"0,0": { surface: owned, customElements: [entranceElement()] },
			"1,0": { surface: owned, footpaths: [{ baseZ: 16 }] },
			"5,4": { surface: owned, customElements: [entranceElement()] },
			"5,5": { surface: owned, footpaths: [{ baseZ: 16 }] },
			"10,9": { surface: owned, customElements: [entranceElement()] },
		};
		for (let y = 10; y <= 15; y++) {
			tiles[`${10},${y}`] = { surface: owned, footpaths: [{ baseZ: 16 }] };
		}
		const staff = [1, 2, 3, 4, 5].map((id) => fakeStaff(id, "security"));
		setGameMap(fakeMap({ x: 16, y: 16 }, tiles, { staff: staff }));
		scanFootpathNetwork();
		ctx.runAllTimers();
		expect(guardsNeededStore.get()).toBe(5);

		assignStaff();
		ctx.runAllTimers();
		const areas = getStaffAreas("security");
		expect(areas).toHaveLength(5);
		expect(areas.every((area) => 0 < area.length)).toBe(true);
		const covered = new Set(areas.flat().map((tile) => `${tile.x / 32},${tile.y / 32}`));
		expect(covered.size).toBe(8);
	});
});

describe("getStaffAreas", () => {
	it("returns one patrol-area tile array per staff member of the type", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{},
				{
					staff: [
						fakeStaffWithPatrol(1, "security", 0, [
							{ x: 0, y: 0 },
							{ x: 32, y: 0 },
						]),
						fakeStaffWithPatrol(2, "security"),
					],
				},
			),
		);
		const areas = getStaffAreas("security");
		expect(areas).toHaveLength(2);
		expect(areas[0]).toEqual([
			{ x: 0, y: 0 },
			{ x: 32, y: 0 },
		]);
		expect(areas[1]).toEqual([]);
	});
});

describe("worldToTileX", () => {
	it("floor-divides world coordinate by 32", () => {
		expect(worldToTileX(0)).toBe(0);
		expect(worldToTileX(31)).toBe(0);
		expect(worldToTileX(32)).toBe(1);
		expect(worldToTileX(95)).toBe(2);
	});
});

describe("assignStaff (manual mechanics)", () => {
	// A footpath tile spec at a fixed height so it is "park owned" and walkable.
	const pathTile = function pathTile(baseZ = 16) {
		return {
			surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
			footpaths: [{ baseZ: baseZ }],
		};
	};

	// Ride exit at direction 3 so its front path is the tile below it.
	const exitRide = function exitRide(exitX: number, exitY: number) {
		return fakeRide("ride", [
			{ exit: { x: exitX * 32, y: exitY * 32, z: 16, direction: 3 } as never },
		]);
	};

	it("assigns the exit tile + front tile to each hired mechanic and teleports idle ones", () => {
		// Disable handymen/guards/entertainers so the mechanic step is the only
		// work left after the other steps short-circuit.
		handymenEnabledStore.set(false);
		guardsEnabledStore.set(false);
		entertainersEnabledStore.set(false);
		mechanicsEnabledStore.set(true);
		rideExitCountStore.set(1);

		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					// Exit at (2,2) -> front tile (2,3).
					"2,2": pathTile(),
					"2,3": pathTile(),
					// The mechanic stands on this footpath tile, so it is idle/teleportable.
					"0,0": pathTile(),
				},
				{
					rides: [exitRide(2, 2)],
					staff: [{ ...fakeStaff(1, "mechanic"), x: 0, y: 0 }] as unknown as Staff[],
				},
			),
		);

		assignStaff();
		ctx.runAllTimers();

		// The single mechanic standing on a footpath is idle/teleportable, so a
		// pickup+place should be issued onto the exit's front tile.
		const mechanics = ctx.actionsOfType("peeppickup");
		expect(mechanics.length).toBeGreaterThan(0);
	});

	it("stops assigning stations once every mechanic is used", () => {
		handymenEnabledStore.set(false);
		guardsEnabledStore.set(false);
		entertainersEnabledStore.set(false);
		mechanicsEnabledStore.set(true);
		rideExitCountStore.set(1);
		const mechanic = { ...fakeStaff(1, "mechanic"), x: 0, y: 0 };

		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					// Exit at (2,2) -> front tile (2,3). The ride's second
					// station has no exit at all, so it is never assigned.
					"2,2": pathTile(),
					"2,3": pathTile(),
					"0,0": pathTile(),
				},
				{
					rides: [
						fakeRide("ride", [
							{ exit: { x: 64, y: 64, z: 16, direction: 3 } as never },
							{ exit: undefined },
						]),
					],
					staff: [mechanic],
				},
			),
		);

		assignStaff();
		ctx.runAllTimers();

		expect(mechanic.patrolArea.tiles).toHaveLength(2);
		expect(ctx.actionsOfType("peeppickup").length).toBeGreaterThan(0);
	});

	it("uses a nearby placeable path when the exit front is obstructed", () => {
		handymenEnabledStore.set(false);
		guardsEnabledStore.set(false);
		entertainersEnabledStore.set(false);
		rideExitCountStore.set(1);
		const mechanic = { ...fakeStaff(1, "mechanic"), x: 0, y: 0 };
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"0,0": pathTile(),
					"2,2": pathTile(),
					"2,3": { ...pathTile(), others: ["small_scenery"] },
				},
				{
					rides: [
						fakeRide("shop", []),
						fakeRide("ride", [
							{ exit: undefined },
							{ exit: { x: 64, y: 64, z: 16, direction: 3 } as never },
						]),
					],
					staff: [mechanic],
				},
			),
		);
		scanFootpathNetwork();
		ctx.runAllTimers();
		expect([
			rideExitCountStore.get(),
			mechanicsEnabledStore.get(),
			mechanicsNeededStore.get(),
		]).toEqual([1, true, 1]);
		assignStaff();
		ctx.runAllTimers();
		expect(ctx.actionsOfType("peeppickup").length).toBeGreaterThan(0);
		expect(mechanic.patrolArea.tiles).toHaveLength(2);
	});

	it("leaves a mechanic in place when no safe teleport target exists", () => {
		handymenEnabledStore.set(false);
		guardsEnabledStore.set(false);
		entertainersEnabledStore.set(false);
		rideExitCountStore.set(1);
		const mechanic = { ...fakeStaff(1, "mechanic"), x: 0, y: 0 };
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"0,0": { ...pathTile(), others: ["small_scenery"] },
					"2,2": { ...pathTile(), others: ["small_scenery"] },
					"2,3": { ...pathTile(), others: ["small_scenery"] },
				},
				{ rides: [exitRide(2, 2)], staff: [mechanic] },
			),
		);
		scanFootpathNetwork();
		ctx.runAllTimers();
		expect([
			rideExitCountStore.get(),
			mechanicsEnabledStore.get(),
			mechanicsNeededStore.get(),
		]).toEqual([1, true, 1]);
		assignStaff();
		ctx.runAllTimers();
		expect(ctx.actionsOfType("peeppickup")).toHaveLength(0);
		expect(mechanic.patrolArea.tiles).toHaveLength(2);
	});

	it("does not move a busy mechanic onto a valid exit front", () => {
		handymenEnabledStore.set(false);
		guardsEnabledStore.set(false);
		entertainersEnabledStore.set(false);
		const mechanic = { ...fakeStaff(1, "mechanic"), x: 9 * 32, y: 9 * 32 };
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{ "2,2": pathTile(), "2,3": pathTile() },
				{ rides: [exitRide(2, 2)], staff: [mechanic] },
			),
		);
		scanFootpathNetwork();
		ctx.runAllTimers();
		assignStaff();
		ctx.runAllTimers();
		expect(mechanic.patrolArea.tiles).toHaveLength(2);
		expect(ctx.actionsOfType("peeppickup")).toHaveLength(0);
	});

	it("keeps a valid mechanic patrol when the mechanic has no entity id", () => {
		handymenEnabledStore.set(false);
		guardsEnabledStore.set(false);
		entertainersEnabledStore.set(false);
		// eslint-disable-next-line unicorn/no-null -- missing ids must not enqueue a pickup.
		const mechanic = { ...fakeStaff(1, "mechanic"), id: null } as unknown as Staff;
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{ "0,0": pathTile(), "2,2": pathTile(), "2,3": pathTile() },
				{ rides: [exitRide(5, 5), exitRide(2, 2)], staff: [mechanic] },
			),
		);
		scanFootpathNetwork();
		ctx.runAllTimers();
		assignStaff();
		ctx.runAllTimers();
		expect(mechanic.patrolArea.tiles).toHaveLength(2);
		expect(ctx.actionsOfType("peeppickup")).toHaveLength(0);
	});

	it("leaves mechanics unassigned when the hired count does not match the needed count", () => {
		handymenEnabledStore.set(false);
		guardsEnabledStore.set(false);
		entertainersEnabledStore.set(false);
		mechanicsEnabledStore.set(true);
		// 2 exits but only 1 mechanic hired -> not exactly-enough -> no assign.
		rideExitCountStore.set(2);

		const staff = [fakeStaff(1, "mechanic")];
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"2,2": pathTile(),
					"2,3": pathTile(),
					"5,5": pathTile(),
					"5,6": pathTile(),
				},
				{
					rides: [exitRide(2, 2), exitRide(5, 5)],
					staff: staff as unknown as Staff[],
				},
			),
		);

		assignStaff();
		ctx.runAllTimers();

		// assignMechanics bails out before building any patrol areas.
		expect(staff[0].patrolArea.tiles).toEqual([]);
	});
});

describe("adjustAndAssignAutoMechanics", () => {
	// Ride exit at (ex,ey) whose front path is below, with a path in front.
	const exitWithFront = function exitWithFront(ex: number, ey: number) {
		return {
			rides: [
				fakeRide("ride", [{ exit: { x: ex * 32, y: ey * 32, z: 16, direction: 3 } as never }]),
			],
			tiles: {
				[`${ex},${ey + 1}`]: {
					surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
					footpaths: [{ baseZ: 16 }],
				},
			},
		};
	};

	it("is a no-op when mechanics are disabled", () => {
		mechanicsEnabledStore.set(false);
		let completed = false;
		adjustAndAssignAutoMechanics(function onComplete() {
			completed = true;
		});
		expect(completed).toBe(true);
		expect(ctx.actions).toHaveLength(0);
	});

	it("does nothing when every staffed exit already has a mechanic covering it", () => {
		mechanicsEnabledStore.set(true);
		const { rides, tiles } = exitWithFront(2, 2);
		setGameMap(
			fakeMap({ x: 16, y: 16 }, tiles, {
				rides: rides,
				staff: [
					fakeStaffWithPatrol(1, "mechanic", 0, [
						{ x: 2 * 32, y: 2 * 32 },
						{ x: 2 * 32, y: 3 * 32 },
					]),
				],
			}),
		);
		let completed = false;
		adjustAndAssignAutoMechanics(function onComplete() {
			completed = true;
		});
		ctx.runAllTimers();
		expect(completed).toBe(true);
		expect(ctx.actions).toHaveLength(0);
	});

	it("reuses an existing free mechanic to cover a newly-available exit", () => {
		mechanicsEnabledStore.set(true);
		const { rides, tiles } = exitWithFront(2, 2);
		const freeMechanic = fakeStaffWithPatrol(1, "mechanic");
		setGameMap(
			fakeMap({ x: 16, y: 16 }, tiles, {
				rides: rides,
				staff: [freeMechanic],
			}),
		);
		let completed = false;
		adjustAndAssignAutoMechanics(function onComplete() {
			completed = true;
		});
		ctx.runAllTimers();
		expect(completed).toBe(true);
		// No new hire needed; the free mechanic's patrol area gets the exit+front.
		expect(ctx.actionsOfType("staffhire")).toHaveLength(0);
		expect(freeMechanic.patrolArea.tiles.length).toBe(2);
	});

	it("teleports an idle free mechanic and skips a missing entity id", () => {
		mechanicsEnabledStore.set(true);
		const { rides, tiles } = exitWithFront(2, 2);
		const pathTiles = {
			...tiles,
			"0,0": {
				surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
				footpaths: [{ baseZ: 16 }],
			},
		};
		const freeMechanic = fakeStaff(1, "mechanic");
		setGameMap(fakeMap({ x: 16, y: 16 }, pathTiles, { rides: rides, staff: [freeMechanic] }));
		adjustAndAssignAutoMechanics(() => undefined);
		ctx.runAllTimers();
		expect(freeMechanic.patrolArea.tiles).toHaveLength(2);
		expect(ctx.actionsOfType("peeppickup").length).toBeGreaterThan(0);

		// eslint-disable-next-line unicorn/no-null -- missing ids must not enqueue a pickup.
		const withoutId = { ...fakeStaff(2, "mechanic"), id: null } as unknown as Staff;
		setGameMap(fakeMap({ x: 16, y: 16 }, pathTiles, { rides: rides, staff: [withoutId] }));
		adjustAndAssignAutoMechanics(() => undefined);
		ctx.runAllTimers();
		expect(withoutId.patrolArea.tiles).toHaveLength(2);
	});

	it("keeps hire completion balanced while errors accumulate", () => {
		mechanicsEnabledStore.set(true);
		const first = exitWithFront(2, 2);
		const second = exitWithFront(6, 6);
		const third = exitWithFront(10, 10);
		const fourth = exitWithFront(12, 4);
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{ ...first.tiles, ...second.tiles, ...third.tiles, ...fourth.tiles },
				{ rides: [...first.rides, ...second.rides, ...third.rides, ...fourth.rides], staff: [] },
			),
		);
		const callbacks: ((result: GameActionResult) => void)[] = [];
		ctx.executeAction = (_action, _args, callback): void => {
			callbacks.push(callback);
		};
		adjustAndAssignAutoMechanics(() => undefined);
		expect(callbacks).toHaveLength(4);
		callbacks[0]({ error: 1, errorMessage: "message" });
		callbacks[1]({ error: 1, errorTitle: "title" });
		callbacks[2]({ error: 1 });
		callbacks[3]({ error: 0 });
		assignStaff();
		ctx.runAllTimers();
		expect(statusTextStore.get()).toContain("3 staff action error(s)");
		expect(statusTextStore.get()).toContain("message");
	});

	it("hires the shortfall when there are more needing exits than free mechanics", () => {
		mechanicsEnabledStore.set(true);
		const { rides: ridesA, tiles: tilesA } = exitWithFront(2, 2);
		const { rides: ridesB, tiles: tilesB } = exitWithFront(6, 6);
		// One free mechanic covers one exit; the other exit needs a hire.
		const freeMechanic = fakeStaffWithPatrol(1, "mechanic");
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{ ...tilesA, ...tilesB },
				{
					rides: [...ridesA, ...ridesB],
					staff: [freeMechanic],
				},
			),
		);
		let completed = false;
		adjustAndAssignAutoMechanics(function onComplete() {
			completed = true;
		});
		ctx.runAllTimers();
		expect(completed).toBe(true);
		expect(ctx.actionsOfType("staffhire")).toHaveLength(1);
		expect(ctx.actionsOfType("staffhire")[0].args.staffType).toBe(1); // mechanic
	});
});

describe("assignStaff (manual) stacked path levels", () => {
	it("teleports a handyman standing on the same x/y but at a different level", () => {
		// A lone elevated path tile; the handyman stands on the same x/y at
		// ground level, so it is not "standing in" the elevated area (its level
		// differs by more than 16) and must be teleported onto it.
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"2,2": {
						surface: { baseHeight: 0, surfaceStyle: 99, ownership: 1, hasOwnership: true },
						footpaths: [{ baseZ: 32 }],
					},
				},
				{
					staff: [{ ...fakeStaff(1, "handyman", HANDYMAN_ORDERS_CLEANUP), x: 64, y: 64, z: 8 }],
				},
			),
		);
		scanFootpathNetwork();
		ctx.runAllTimers();

		assignStaff();
		ctx.runAllTimers();

		expect(ctx.actionsOfType("peeppickup").length).toBeGreaterThan(0);
	});
});

describe("assignStaff (manual) entertainer slots", () => {
	it("leaves surplus entertainers unassigned when the slots run out", () => {
		entertainersPerAreaStore.set(2);
		entertainersTilesPerStaffStore.set(4);
		const entertainers = [
			fakeStaff(1, "entertainer"),
			fakeStaff(2, "entertainer"),
			fakeStaff(3, "entertainer"),
			fakeStaff(4, "entertainer"),
			fakeStaff(5, "entertainer"),
		];
		const pathTile = function pathTile() {
			return {
				surface: { baseHeight: 0, surfaceStyle: 99, ownership: 1, hasOwnership: true },
				footpaths: [{ baseZ: 16 }],
			};
		};
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"1,1": pathTile(),
					"1,2": pathTile(),
					"1,3": pathTile(),
					"1,4": pathTile(),
				},
				{ staff: entertainers },
			),
		);
		scanFootpathNetwork();
		ctx.runAllTimers();

		assignStaff();
		ctx.runAllTimers();

		// Four entertainer slots are built (two areas of two shared slots) for
		// five hired entertainers, so the fifth is left without a patrol area.
		expect(entertainers[0].patrolArea.tiles).toHaveLength(2);
		expect(entertainers[1].patrolArea.tiles).toHaveLength(2);
		expect(entertainers[2].patrolArea.tiles).toHaveLength(2);
		expect(entertainers[3].patrolArea.tiles).toHaveLength(2);
		expect(entertainers[4].patrolArea.tiles).toHaveLength(0);
	});
});

describe("staff placement helpers", () => {
	it("isPeepPlaceableTile rejects out-of-map y coordinates", () => {
		expect(isPeepPlaceableTile(0, -1)).toBe(false);
		expect(isPeepPlaceableTile(0, 16)).toBe(false);
	});

	it("findNearestPathInOrderedTiles skips candidate tiles outside the map bounds", () => {
		const tiles: PathTileInfo[] = [
			{ x: 2, y: -1, baseHeight: 0, baseZ: 16, isQueue: false, neighbourKeys: [] },
			{ x: 20, y: 3, baseHeight: 0, baseZ: 16, isQueue: false, neighbourKeys: [] },
			{ x: 3, y: 20, baseHeight: 0, baseZ: 16, isQueue: false, neighbourKeys: [] },
		];
		expect(findNearestPathInOrderedTiles(tiles, 4, 4)).toBe(undefined);
	});

	it("matchStaffToAreas tolerates chunk neighbours outside the chunk set", () => {
		const chunks: PathTileInfo[][] = [
			[{ x: 0, y: 0, baseHeight: 0, baseZ: 16, isQueue: false, neighbourKeys: ["7,7,16"] }],
			[{ x: 3, y: 0, baseHeight: 0, baseZ: 16, isQueue: false, neighbourKeys: [] }],
		];
		const assignments = matchStaffToAreas([fakeStaff(1, "handyman")], chunks);
		expect(assignments).toHaveLength(1);
		expect(assignments[0].chunk[0].x).toBe(0);
	});
});
