import { FakeContext, fakeObjects } from "./fake-context";
import { type FakeTileSpec, fakeMap, fakeStaff, fakeStaffWithPatrol } from "./fake-map";
import { HANDYMAN_ORDERS_CLEANUP, assignStaff, getStaffAreas } from "../src/staff";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	entertainersEnabledStore,
	entertainersIncludeQueueStore,
	entertainersPerAreaStore,
	entertainersTilesPerStaffStore,
	gardenAreaSizesStore,
	guardsEnabledStore,
	handymenEnabledStore,
	handymenMowerTilesPerStaffStore,
	mechanicsEnabledStore,
} from "../src/store";
import {
	resetGameContext,
	resetGameMap,
	resetGameObjects,
	setGameContext,
	setGameMap,
	setGameObjects,
} from "../src/game";
import { scanFootpathNetwork } from "../src/scan";

let ctx: FakeContext = new FakeContext();

const grass = function grass(): FakeTileSpec {
	return { surface: { baseHeight: 0, baseZ: 0, surfaceStyle: 2, hasOwnership: true } };
};

const path = function path(isQueue = false): FakeTileSpec {
	return {
		surface: { baseHeight: 0, baseZ: 0, surfaceStyle: 99, hasOwnership: true },
		footpaths: [{ baseZ: 0, isQueue: isQueue }],
	};
};

const scanAndAssign = function scanAndAssign(): void {
	scanFootpathNetwork();
	ctx.runAllTimers();
	let completed = false;
	assignStaff(() => {
		completed = true;
	});
	ctx.runAllTimers();
	expect(completed).toBe(true);
};

beforeEach(() => {
	ctx = new FakeContext();
	setGameContext(ctx);
	setGameMap(fakeMap({ x: 16, y: 16 }));
	setGameObjects(
		fakeObjects([
			"rct2.peep_animations.handyman",
			"rct2.peep_animations.panda",
			"rct2.terrain_surface.grass",
		]),
	);
	handymenEnabledStore.set(false);
	guardsEnabledStore.set(false);
	entertainersEnabledStore.set(false);
	mechanicsEnabledStore.set(false);
	handymenMowerTilesPerStaffStore.set(2);
	entertainersTilesPerStaffStore.set(2);
	entertainersPerAreaStore.set(2);
	entertainersIncludeQueueStore.set(true);
});

afterEach(() => {
	resetGameContext();
	resetGameMap();
	resetGameObjects();
});

describe("gardening assignment edge cases", () => {
	it("keeps an exactly allocated gardener already standing in their area", () => {
		handymenEnabledStore.set(true);
		const gardener = fakeStaff(1, "handyman", HANDYMAN_ORDERS_CLEANUP);
		gardener.x = 32;
		gardener.y = 32;
		gardener.z = 0;
		setGameMap(fakeMap({ x: 16, y: 16 }, { "1,1": grass() }, { staff: [gardener] }));
		scanAndAssign();
		expect(gardener.patrolArea.tiles).toEqual([{ x: 32, y: 32 }]);
		expect(ctx.actionsOfType("peeppickup")).toHaveLength(0);
	});

	it("uses largest-remainder allocation while ignoring connector work size", () => {
		handymenEnabledStore.set(true);
		handymenMowerTilesPerStaffStore.set(99);
		const staff = [1, 2, 3].map((id) => fakeStaff(id, "handyman", HANDYMAN_ORDERS_CLEANUP));
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"1,1": grass(),
					"1,2": path(),
					"1,3": grass(),
					"5,5": grass(),
					"5,6": grass(),
				},
				{ staff: staff },
			),
		);
		scanAndAssign();
		expect(getStaffAreas("handyman").every((area) => area.length > 0)).toBe(true);
	});

	it("gives the largest component priority when gardeners are scarce", () => {
		handymenEnabledStore.set(true);
		handymenMowerTilesPerStaffStore.set(99);
		const staff = [fakeStaff(1, "handyman", HANDYMAN_ORDERS_CLEANUP)];
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{ "1,1": grass(), "1,2": grass(), "1,3": grass(), "5,5": grass() },
				{ staff: staff },
			),
		);
		scanAndAssign();
		expect(staff[0].patrolArea.tiles.length).toBe(3);
	});

	it("allocates surplus gardeners within a single component", () => {
		handymenEnabledStore.set(true);
		handymenMowerTilesPerStaffStore.set(99);
		const staff = [1, 2, 3].map((id) => fakeStaff(id, "handyman", HANDYMAN_ORDERS_CLEANUP));
		setGameMap(fakeMap({ x: 16, y: 16 }, { "1,1": grass(), "1,2": grass() }, { staff: staff }));
		scanAndAssign();
		expect(getStaffAreas("handyman").filter((area) => area.length > 0)).toHaveLength(2);
	});

	it("clears patrols when a stale needed count has no garden components", () => {
		handymenEnabledStore.set(true);
		const gardener = fakeStaffWithPatrol(1, "handyman", HANDYMAN_ORDERS_CLEANUP, [{ x: 0, y: 0 }]);
		setGameMap(fakeMap({ x: 16, y: 16 }, {}, { staff: [gardener] }));
		scanFootpathNetwork();
		ctx.runAllTimers();
		gardenAreaSizesStore.set([1]);
		assignStaff();
		ctx.runAllTimers();
		expect(gardener.patrolArea.tiles).toEqual([]);
	});

	it("skips teleportation when every gardening candidate is obstructed", () => {
		handymenEnabledStore.set(true);
		const gardener = fakeStaff(1, "handyman", HANDYMAN_ORDERS_CLEANUP);
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{ "1,1": { ...grass(), others: ["small_scenery"] } },
				{ staff: [gardener] },
			),
		);
		scanAndAssign();
		expect(gardener.patrolArea.tiles).toEqual([{ x: 32, y: 32 }]);
		expect(ctx.actionsOfType("peeppickup")).toHaveLength(0);
	});
});

describe("entertainer assignment edge cases", () => {
	it("shares an exactly sized area and reuses its cached teleport target", () => {
		entertainersEnabledStore.set(true);
		const staff = [1, 2].map((id) => {
			const member = fakeStaff(id, "entertainer");
			member.x = 10 * 32;
			member.y = 10 * 32;
			return member;
		});
		setGameMap(fakeMap({ x: 16, y: 16 }, { "2,2": path(), "2,3": path() }, { staff: staff }));
		scanAndAssign();
		const areas = getStaffAreas("entertainer");
		expect(areas[0]).toEqual(areas[1]);
		expect(areas[0].length).toBeGreaterThan(0);
		expect(ctx.actionsOfType("peeppickup").length).toBeGreaterThan(0);
	});

	it("filters queue-only tiles when queue patrol is disabled", () => {
		entertainersEnabledStore.set(true);
		entertainersIncludeQueueStore.set(false);
		const entertainer = fakeStaffWithPatrol(1, "entertainer", 0, [{ x: 64, y: 64 }]);
		setGameMap(fakeMap({ x: 16, y: 16 }, { "2,2": path(true) }, { staff: [entertainer] }));
		scanAndAssign();
		expect(entertainer.patrolArea.tiles).toEqual([]);
	});

	it("does not teleport an entertainer already standing at the assigned height", () => {
		entertainersEnabledStore.set(true);
		entertainersPerAreaStore.set(1);
		const entertainer = fakeStaff(1, "entertainer");
		entertainer.x = 32;
		entertainer.y = 32;
		entertainer.z = 0;
		setGameMap(
			fakeMap({ x: 16, y: 16 }, { "1,1": path(), "1,2": path() }, { staff: [entertainer] }),
		);
		scanAndAssign();
		expect(ctx.actionsOfType("peeppickup")).toHaveLength(0);
	});

	it("uses the chunk itself if neither local nor global path targets are placeable", () => {
		entertainersEnabledStore.set(true);
		entertainersPerAreaStore.set(1);
		const entertainer = fakeStaff(1, "entertainer");
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{ "1,1": { ...path(), others: ["small_scenery"] } },
				{ staff: [entertainer] },
			),
		);
		scanAndAssign();
		expect(ctx.actionsOfType("peeppickup").length).toBeGreaterThan(0);
	});

	it("uses the same fallback for guards when all path targets are obstructed", () => {
		handymenEnabledStore.set(false);
		guardsEnabledStore.set(true);
		const guard = fakeStaff(1, "security");
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{ "1,1": { ...path(), others: ["small_scenery"] } },
				{ staff: [guard] },
			),
		);
		scanAndAssign();
		expect(guard.patrolArea.tiles).toEqual([{ x: 32, y: 32 }]);
		expect(ctx.actionsOfType("peeppickup").length).toBeGreaterThan(0);
	});

	it("clears existing areas when Staff/Area is zero", () => {
		entertainersEnabledStore.set(true);
		entertainersPerAreaStore.set(0);
		const entertainer = fakeStaffWithPatrol(1, "entertainer", 0, [{ x: 64, y: 64 }]);
		setGameMap(fakeMap({ x: 16, y: 16 }, { "2,2": path() }, { staff: [entertainer] }));
		scanAndAssign();
		expect(entertainer.patrolArea.tiles).toEqual([]);
	});
});
