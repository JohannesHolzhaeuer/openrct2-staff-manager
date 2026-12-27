import { afterEach, describe, expect, it } from "vitest";
import {
	countRideExits,
	isValidStationExit,
	pathLevelsConnect,
	surfaceFenceBlocksWalking,
	surfaceTilesConnect,
} from "../src/scan";
import { fakeMap, fakeRide } from "./fake-map";
import { resetGameMap, setGameMap } from "../src/game";

afterEach(() => {
	resetGameMap();
});

const node = function node(x: number, y: number, baseZ: number) {
	return { x: x, y: y, baseZ: baseZ };
};

describe("pathLevelsConnect", () => {
	it("connects two flat neighbouring paths at the same height", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { footpaths: [{ baseZ: 100 }] },
					"2,1": { footpaths: [{ baseZ: 100 }] },
				},
			),
		);
		expect(pathLevelsConnect(node(1, 1, 100), node(2, 1, 100))).toBe(true);
	});

	it("does not connect a bridge path to the path passing underneath", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { footpaths: [{ baseZ: 100 }] },
					"2,1": { footpaths: [{ baseZ: 148 }] },
				},
			),
		);
		expect(pathLevelsConnect(node(1, 1, 100), node(2, 1, 148))).toBe(false);
		expect(pathLevelsConnect(node(2, 1, 148), node(1, 1, 100))).toBe(false);
	});

	it("connects each level of a stacked pair only to its own height network", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					// Both tiles carry a ground path and a bridge path above it.
					"1,1": { footpaths: [{ baseZ: 148 }, { baseZ: 100 }] },
					"2,1": { footpaths: [{ baseZ: 148 }, { baseZ: 100 }] },
				},
			),
		);
		// Ground meets ground, bridge meets bridge...
		expect(pathLevelsConnect(node(1, 1, 100), node(2, 1, 100))).toBe(true);
		expect(pathLevelsConnect(node(1, 1, 148), node(2, 1, 148))).toBe(true);
		// ...but a level never meets the other tile's other level.
		expect(pathLevelsConnect(node(1, 1, 100), node(2, 1, 148))).toBe(false);
		expect(pathLevelsConnect(node(1, 1, 148), node(2, 1, 100))).toBe(false);
	});

	it("connects a ramp to the path at its low end and the path at its high end", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { footpaths: [{ baseZ: 100 }] },
					// Slope climbing east (direction 2): low end at 100, high end at 116.
					"2,1": { footpaths: [{ baseZ: 100, slopeDirection: 2 }] },
					"3,1": { footpaths: [{ baseZ: 116 }] },
				},
			),
		);
		expect(pathLevelsConnect(node(1, 1, 100), node(2, 1, 100))).toBe(true);
		expect(pathLevelsConnect(node(3, 1, 116), node(2, 1, 100))).toBe(true);
	});

	it("does not connect a path to the raised side of a neighbouring ramp", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					// The ramp's low end (west edge) is at 116 - one level above
					// the ground path, which a peep cannot climb straight.
					"2,1": { footpaths: [{ baseZ: 116, slopeDirection: 2 }] },
					"1,1": { footpaths: [{ baseZ: 100 }] },
				},
			),
		);
		expect(pathLevelsConnect(node(1, 1, 100), node(2, 1, 116))).toBe(false);
	});

	it("rejects a level that no footpath on either tile actually has", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { footpaths: [{ baseZ: 100 }] },
					"2,1": { footpaths: [{ baseZ: 100 }] },
				},
			),
		);
		expect(pathLevelsConnect(node(1, 1, 148), node(2, 1, 100))).toBe(false);
		expect(pathLevelsConnect(node(1, 1, 100), node(2, 1, 148))).toBe(false);
	});

	it("rejects diagonal and identical tiles", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { footpaths: [{ baseZ: 100 }] },
					"2,2": { footpaths: [{ baseZ: 100 }] },
				},
			),
		);
		expect(pathLevelsConnect(node(1, 1, 100), node(2, 2, 100))).toBe(false);
		expect(pathLevelsConnect(node(1, 1, 100), node(1, 1, 100))).toBe(false);
	});

	it("treats out-of-bounds tiles as having no paths", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"0,0": { footpaths: [{ baseZ: 100 }] },
				},
			),
		);
		expect(pathLevelsConnect(node(0, 0, 100), node(-1, 0, 100))).toBe(false);
	});

	it("treats neighbours beyond the top/east/bottom map edges as out of bounds", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"0,0": { footpaths: [{ baseZ: 100 }] },
					"7,0": { footpaths: [{ baseZ: 100 }] },
					"0,7": { footpaths: [{ baseZ: 100 }] },
				},
			),
		);
		// A neighbour one tile above the top edge (negative y)...
		expect(pathLevelsConnect(node(0, 0, 100), node(0, -1, 100))).toBe(false);
		// ...one tile past the east edge...
		expect(pathLevelsConnect(node(7, 0, 100), node(8, 0, 100))).toBe(false);
		// ...and one tile past the bottom edge are all unwalkable.
		expect(pathLevelsConnect(node(0, 7, 100), node(0, 8, 100))).toBe(false);
	});

	it("skips ghost paths when matching levels and survives a navigator with off-map connections", () => {
		setGameMap({
			...fakeMap(
				{ x: 8, y: 8 },
				{
					// Ghost (hover-preview) footpaths sit in front of the real ones,
					// so the level match has to step over them.
					"1,1": { footpaths: [{ baseZ: 100, isGhost: true }, { baseZ: 100 }] },
					"2,1": { footpaths: [{ baseZ: 100, isGhost: true }, { baseZ: 100 }] },
				},
			),
			getPathNavigator: function getPathNavigator(): PathNavigator | null {
				return {
					getConnectedPaths(): PathConnection[] {
						return [
							// A connection whose tile x matches but whose y does not...
							{ position: { x: 64, y: 192, z: 100 } },
							// ...followed by the real connection to the neighbour tile.
							{ position: { x: 64, y: 32, z: 100 } },
						] as unknown as PathConnection[];
					},
				} as unknown as PathNavigator;
			},
		});
		expect(pathLevelsConnect(node(1, 1, 100), node(2, 1, 100))).toBe(true);
	});
});

describe("surfaceTilesConnect", () => {
	it("connects neighbouring land at the same height", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { surface: { baseHeight: 20 } },
					"1,2": { surface: { baseHeight: 20 } },
				},
			),
		);
		expect(surfaceTilesConnect({ x: 1, y: 1 }, { x: 1, y: 2 })).toBe(true);
	});

	it("does not connect across an unclimbable step", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { surface: { baseHeight: 20 } },
					"1,2": { surface: { baseHeight: 26 } },
				},
			),
		);
		expect(surfaceTilesConnect({ x: 1, y: 1 }, { x: 1, y: 2 })).toBe(false);
	});

	it("does not connect to a submerged tile", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { surface: { baseHeight: 20 } },
					"1,2": { surface: { baseHeight: 20, waterHeight: 24 } },
				},
			),
		);
		expect(surfaceTilesConnect({ x: 1, y: 1 }, { x: 1, y: 2 })).toBe(false);
	});

	it("does not connect when a tile has no surface at all", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { surface: { baseHeight: 20 } },
				},
			),
		);
		expect(surfaceTilesConnect({ x: 1, y: 1 }, { x: 1, y: 2 })).toBe(false);
	});
});

describe("surfaceFenceBlocksWalking", () => {
	it("reports no blocking when neither tile is fenced", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { surface: { baseHeight: 20 } },
					"1,0": { surface: { baseHeight: 20 } },
				},
			),
		);
		expect(surfaceFenceBlocksWalking({ x: 1, y: 1 }, { x: 1, y: 0 })).toBe(false);
	});

	it("blocks when the source tile is fenced on the shared edge", () => {
		// direction 0 is north (0,-1) and uses fence bit 0x4.
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { surface: { baseHeight: 20, parkFences: 0x4 } },
					"1,0": { surface: { baseHeight: 20 } },
				},
			),
		);
		expect(surfaceFenceBlocksWalking({ x: 1, y: 1 }, { x: 1, y: 0 })).toBe(true);
	});

	it("blocks when only the destination tile is fenced on the shared edge", () => {
		// The opposite of north is south (index 2), which uses fence bit 0x1.
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { surface: { baseHeight: 20 } },
					"1,0": { surface: { baseHeight: 20, parkFences: 0x1 } },
				},
			),
		);
		expect(surfaceFenceBlocksWalking({ x: 1, y: 1 }, { x: 1, y: 0 })).toBe(true);
	});

	it("ignores fences on unrelated edges", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { surface: { baseHeight: 20, parkFences: 0x8 } },
					"1,0": { surface: { baseHeight: 20, parkFences: 0x8 } },
				},
			),
		);
		expect(surfaceFenceBlocksWalking({ x: 1, y: 1 }, { x: 1, y: 0 })).toBe(false);
	});

	it("reports no blocking for non-cardinal neighbours", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { surface: { baseHeight: 20, parkFences: 15 } },
					"2,2": { surface: { baseHeight: 20, parkFences: 15 } },
				},
			),
		);
		expect(surfaceFenceBlocksWalking({ x: 1, y: 1 }, { x: 2, y: 2 })).toBe(false);
	});

	it("reports no blocking when a tile has no surface element at all", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { footpaths: [{ baseZ: 16 }] },
					"1,0": { surface: { baseHeight: 20 } },
				},
			),
		);
		// Neither side of the shared edge can be blocked by a fence on a tile
		// that has no surface element to carry the fence bit.
		expect(surfaceFenceBlocksWalking({ x: 1, y: 1 }, { x: 1, y: 0 })).toBe(false);
		expect(surfaceFenceBlocksWalking({ x: 1, y: 0 }, { x: 1, y: 1 })).toBe(false);
	});
});

describe("isValidStationExit", () => {
	it("accepts an exit inside the injected map bounds", () => {
		setGameMap(fakeMap({ x: 8, y: 8 }));
		expect(isValidStationExit({ x: 64, y: 64, z: 0, direction: 0 })).toBe(true);
	});

	it("rejects an unused station slot pointing outside the map", () => {
		setGameMap(fakeMap({ x: 8, y: 8 }));
		expect(isValidStationExit({ x: 32_000, y: 32_000, z: 0, direction: 0 })).toBe(false);
	});

	it("rejects an exit above the top edge and one past the bottom edge", () => {
		setGameMap(fakeMap({ x: 8, y: 8 }));
		expect(isValidStationExit({ x: 0, y: -32, z: 0, direction: 0 })).toBe(false);
		expect(isValidStationExit({ x: 0, y: 8 * 32, z: 0, direction: 0 })).toBe(false);
		expect(isValidStationExit({ x: 0, y: 0, z: 0, direction: 0 })).toBe(true);
	});
});

describe("countRideExits", () => {
	it("counts only actual rides with valid, connected exits", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{ "1,2": { footpaths: [{ baseZ: 0 }] } },
				{
					rides: [
						fakeRide("ride", [{ exit: { x: 2 * 32, y: 2 * 32, z: 0, direction: 2 } as never }]),
						fakeRide("ride", [{ exit: undefined }]),
						// Shops don't need mechanics.
						fakeRide("shop", [{ exit: { x: 5 * 32, y: 5 * 32, z: 0, direction: 0 } as never }]),
					],
				},
			),
		);
		expect(countRideExits()).toBe(1);
	});

	it("does not count an exit whose only path is on an unrelated side", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				// Path west of the exit; direction 0 expects the front path east.
				{ "1,2": { footpaths: [{ baseZ: 0 }] } },
				{
					rides: [
						fakeRide("ride", [{ exit: { x: 2 * 32, y: 2 * 32, z: 0, direction: 0 } as never }]),
					],
				},
			),
		);
		expect(countRideExits()).toBe(0);
	});
});
