import {
	ELEVATED_FOOTPATH_LEVELS,
	footpathIsElevated,
	isValidStationExit,
	tileKey,
} from "../src/scan";
import {
	HANDYMAN_ORDERS_CLEANUP,
	HANDYMAN_ORDERS_GARDENING,
	STAFF_TYPE_ID_ENTERTAINER,
	classifyHandyman,
} from "../src/staff";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeDuckTargetsForAreas, computeNeeded, computeNeededForAreas } from "../src/store";

// Stub the OpenRCT2 global `map` object so functions that read map.size work.
const testGlobal = globalThis as unknown as { map?: { size: CoordsXY } };
const origMap = testGlobal.map;
beforeAll(() => {
	testGlobal.map = { size: { x: 256, y: 256 } };
});
afterAll(() => {
	if (origMap === undefined) {
		delete testGlobal.map;
	} else {
		testGlobal.map = origMap;
	}
});

describe("computeNeeded", () => {
	it("returns ceil of totalTiles / tilesPerStaff", () => {
		expect(computeNeeded(8, 8)).toBe(1);
		expect(computeNeeded(9, 8)).toBe(2);
		expect(computeNeeded(0, 8)).toBe(0);
		expect(computeNeeded(100, 0)).toBe(0);
		expect(computeNeeded(-5, 8)).toBe(0);
	});
});

describe("computeNeededForAreas", () => {
	it("rounds each disconnected component independently", () => {
		expect(computeNeededForAreas([8, 8], 16, 16)).toBe(2);
		expect(computeNeededForAreas([], 16, 16)).toBe(1);
	});
});

describe("computeDuckTargetsForAreas", () => {
	it("returns full per-lake density targets without adjustment when they fit", () => {
		expect(computeDuckTargetsForAreas([1, 25, 5], 10, 200)).toEqual([1, 3, 1]);
	});

	it("keeps one duck per lake before distributing capped extras", () => {
		expect(computeDuckTargetsForAreas([25, 5], 10, 3)).toEqual([2, 1]);
		expect(computeDuckTargetsForAreas([25, 5], 10, 4)).toEqual([3, 1]);
	});

	it("ignores empty lake entries and preserves full lakes while allocating extras", () => {
		expect(computeDuckTargetsForAreas([0, 25, 5], 10, 2)).toEqual([0, 1, 1]);
		expect(computeDuckTargetsForAreas([25, 5, 25, 5], 10, 6)).toEqual([2, 1, 2, 1]);
	});

	it("lets the cap win when there are more lakes than duck slots", () => {
		expect(computeDuckTargetsForAreas([1, 1, 1], 10, 2)).toEqual([1, 1, 0]);
		expect(computeDuckTargetsForAreas([1, 1, 1], 10, 0)).toEqual([0, 0, 0]);
	});

	it("handles empty lakes and a zero density", () => {
		expect(computeDuckTargetsForAreas([], 0, 200)).toEqual([]);
		expect(computeDuckTargetsForAreas([25], 10, -1)).toEqual([0]);
	});

	it("ends a distribution pass between lakes while capacity is unspent", () => {
		// Two equal lakes: the first fill pass allocates one extra per lake and
		// must finish scanning the list with one duck still unassigned.
		expect(computeDuckTargetsForAreas([10, 10], 3, 5)).toEqual([3, 2]);
	});
});

describe("tileKey", () => {
	it("formats coordinates as x,y", () => {
		expect(tileKey(3, 7)).toBe("3,7");
		expect(tileKey(-1, 0)).toBe("-1,0");
	});
});

describe("footpathIsElevated", () => {
	it("returns false for a footpath at ground level", () => {
		expect(footpathIsElevated(0, 0)).toBe(false);
	});
	it("returns false for a footpath just above the ground", () => {
		// one height level (16 Z) above still counts as ground-level path.
		expect(footpathIsElevated(100 + 16 - 1, 100)).toBe(false);
	});
	it("returns true when the footpath clears ELEVATED_FOOTPATH_LEVELS height levels (bridge)", () => {
		expect(footpathIsElevated(100 + ELEVATED_FOOTPATH_LEVELS * 16, 100)).toBe(true);
		expect(footpathIsElevated(200, 100)).toBe(true);
	});
});

describe("isValidStationExit", () => {
	it("rejects null/undefined", () => {
		expect(isValidStationExit(undefined)).toBe(false);
		expect(isValidStationExit(undefined)).toBe(false);
	});
	it("rejects out-of-map coordinates", () => {
		expect(isValidStationExit({ x: -32, y: 0, z: 0, direction: 0 })).toBe(false);
		expect(isValidStationExit({ x: 256 * 32, y: 0, z: 0, direction: 0 })).toBe(false);
	});
	it("accepts in-map coordinates", () => {
		expect(isValidStationExit({ x: 0, y: 0, z: 0, direction: 0 })).toBe(true);
		expect(isValidStationExit({ x: (256 - 1) * 32, y: (256 - 1) * 32, z: 0, direction: 0 })).toBe(
			true,
		);
	});
});

describe("classifyHandyman", () => {
	it("cleanup when orders are sweeping+empty bins only", () => {
		expect(classifyHandyman({ orders: HANDYMAN_ORDERS_CLEANUP } as Handyman)).toBe("cleanup");
	});
	it("gardening when orders include watering/mowing", () => {
		expect(classifyHandyman({ orders: HANDYMAN_ORDERS_GARDENING } as Handyman)).toBe("gardening");
	});
	it("no orders defaults to cleanup", () => {
		expect(classifyHandyman({ orders: 0 } as Handyman)).toBe("cleanup");
	});
	it("mixed orders incl. gardening => gardening", () => {
		expect(classifyHandyman({ orders: HANDYMAN_ORDERS_CLEANUP | 8 } as Handyman)).toBe("gardening");
	});
	it("STAFF_TYPE_ID_ENTERTAINER constant present", () => {
		expect(STAFF_TYPE_ID_ENTERTAINER).toBe(3);
	});
});
