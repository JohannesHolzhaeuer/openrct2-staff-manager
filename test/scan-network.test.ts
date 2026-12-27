import { FakeContext, fakeObjects } from "./fake-context";
import {
	type PathTileInfo,
	cancelScan,
	findAndReportParkEntrance,
	findParkEntranceTiles,
	invalidateGrassSurfaceStyleCache,
	isGardenTile,
	isPlainPathTile,
	isQueueTile,
	lastAllPathTiles,
	pathComponentWorkCounts,
	scanFootpathNetwork,
	surfaceBaseZAt,
	tileKey,
	worldToTile,
} from "../src/scan";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeMap, fakeRide } from "./fake-map";
import {
	gardenAreaSizesStore,
	gardenTilesCountStore,
	ownedTilesCountStore,
	parkEntranceInfoStore,
	pathTilesCountStore,
	queueTilesCountStore,
	scanInProgressStore,
	tilesCalculatedStore,
} from "../src/store";
import {
	resetGameContext,
	resetGameMap,
	resetGameObjects,
	setGameContext,
	setGameMap,
	setGameObjects,
} from "../src/game";

let ctx: FakeContext = new FakeContext();

// A minimal "entrance" tile element with sequence 0, as a plain TileElement.
const entranceElement = function entranceElement() {
	return { type: "entrance", sequence: 0 } as unknown as TileElement;
};

// A minimal ride-exit element with a non-zero sequence (like a real exit).
const exitElement = function exitElement() {
	return { type: "entrance", sequence: 1 } as unknown as TileElement;
};

beforeEach(() => {
	ctx = new FakeContext();
	setGameContext(ctx);
	setGameMap(fakeMap({ x: 16, y: 16 }));
	invalidateGrassSurfaceStyleCache();
	setGameObjects(fakeObjects(["grass", "grass_clumps", "dirt"]));
	// Reset stores that a scan publishes to, so tests are independent.
	pathTilesCountStore.set(0);
	queueTilesCountStore.set(0);
	gardenTilesCountStore.set(0);
	ownedTilesCountStore.set(0);
	tilesCalculatedStore.set(false);
	scanInProgressStore.set(false);
	parkEntranceInfoStore.set("");
});

afterEach(() => {
	resetGameContext();
	resetGameMap();
	resetGameObjects();
});

describe("findParkEntranceTiles", () => {
	it("returns the middle tile of the park entrance (sequence 0)", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"5,5": { surface: { baseHeight: 0 }, customElements: [entranceElement()] },
				},
			),
		);
		expect(findParkEntranceTiles()).toEqual([{ x: 5, y: 5 }]);
	});

	it("returns multiple entrances when several exist", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"5,5": { surface: { baseHeight: 0 }, customElements: [entranceElement()] },
					"8,8": { surface: { baseHeight: 0 }, customElements: [entranceElement()] },
				},
			),
		);
		expect(findParkEntranceTiles().length).toBe(2);
	});

	it("excludes ride entrance/exit tiles from being the park entrance", () => {
		// A park entrance at (5,5), plus a separate ride exit element at (6,6)
		// whose tile is in the ride's exit set -> must not be reported.
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"5,5": { surface: { baseHeight: 0 }, customElements: [entranceElement()] },
					"6,6": { surface: { baseHeight: 0 }, customElements: [exitElement()] },
				},
				{
					rides: [
						fakeRide("ride", [{ exit: { x: 6 * 32, y: 6 * 32, z: 0, direction: 2 } as never }]),
					],
				},
			),
		);
		expect(findParkEntranceTiles()).toEqual([{ x: 5, y: 5 }]);
	});

	it("reports no entrance when the map has none", () => {
		expect(findParkEntranceTiles()).toEqual([]);
	});
});

describe("findAndReportParkEntrance", () => {
	it("sets the not-found message when there is no park entrance", () => {
		findAndReportParkEntrance();
		expect(parkEntranceInfoStore.get()).not.toBe("");
	});

	it("leaves the info row empty when an entrance is found", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"5,5": { surface: { baseHeight: 0 }, customElements: [entranceElement()] },
				},
			),
		);
		findAndReportParkEntrance();
		expect(parkEntranceInfoStore.get()).toBe("");
	});
});

describe("scanFootpathNetwork (end-to-end)", () => {
	it("counts paths, queues, owned and garden tiles, then publishes to the stores", () => {
		// Entrance at (1,1); owned path network, a queue branch, an unowned
		// public path (walked through but not counted) and a garden tile.
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"1,1": {
						surface: { baseHeight: 0, surfaceStyle: 99, ownership: 1, hasOwnership: true },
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
					"2,3": {
						surface: { baseHeight: 0, surfaceStyle: 99, ownership: 1, hasOwnership: true },
						footpaths: [{ baseZ: 16, isQueue: true }],
					},
					"2,2": { surface: { baseHeight: 0, surfaceStyle: 99 }, footpaths: [{ baseZ: 16 }] },
					"3,3": { surface: { baseHeight: 0, surfaceStyle: 0, ownership: 1, hasOwnership: true } },
				},
			),
		);
		setGameObjects(fakeObjects(["grass"]));

		scanFootpathNetwork();
		ctx.runAllTimers();

		expect(tilesCalculatedStore.get()).toBe(true);
		expect(pathTilesCountStore.get()).toBe(2);
		expect(queueTilesCountStore.get()).toBe(1);
		// Garden: (3,3) is mowable grass (surfaceStyle 0 = grass index).
		expect(gardenTilesCountStore.get()).toBe(1);
		// Owned: (1,1),(1,2),(1,3),(2,3),(3,3) = 5.
		expect(ownedTilesCountStore.get()).toBe(5);
	});

	it("falls back to owned paths when there is no park entrance", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"5,5": {
						surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
						footpaths: [{ baseZ: 16 }],
					},
				},
			),
		);
		let completed = false;
		scanFootpathNetwork(function onScanComplete() {
			completed = true;
		});
		ctx.runAllTimers();
		expect(completed).toBe(true);
		expect(tilesCalculatedStore.get()).toBe(true);
		expect(pathTilesCountStore.get()).toBe(1);
		expect(parkEntranceInfoStore.get()).not.toBe("");
	});

	it("chunks large footpath walks before publishing any counts", () => {
		const tiles: Parameters<typeof fakeMap>[1] = {
			"0,1": {
				surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
				customElements: [entranceElement()],
			},
		};
		for (let x = 1; x <= 140; x++) {
			tiles[`${x},1`] = {
				surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
				footpaths: [{ baseZ: 16 }],
			};
		}
		setGameMap(fakeMap({ x: 160, y: 4 }, tiles));
		scanFootpathNetwork();
		expect(tilesCalculatedStore.get()).toBe(false);
		expect(ctx.pendingTimers).toBe(1);
		ctx.runPendingTimers();
		expect(pathTilesCountStore.get()).toBe(0);
		ctx.runAllTimers();
		expect(pathTilesCountStore.get()).toBe(140);
		expect(ctx.delays.every((delay) => 0 < delay)).toBe(true);
	});

	it("cancels pending scan work without publishing partial results", () => {
		setGameMap(fakeMap({ x: 32, y: 4 }, {}));
		scanFootpathNetwork();
		expect(scanInProgressStore.get()).toBe(true);
		cancelScan();
		expect(scanInProgressStore.get()).toBe(false);
		ctx.runAllTimers();
		expect(tilesCalculatedStore.get()).toBe(false);
	});

	it("does not let an older overlapping scan overwrite newer results", () => {
		const tiles: Parameters<typeof fakeMap>[1] = {
			"0,1": {
				surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
				customElements: [entranceElement()],
			},
		};
		for (let x = 1; x <= 140; x++) {
			tiles[`${x},1`] = {
				surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
				footpaths: [{ baseZ: 16 }],
			};
		}
		setGameMap(fakeMap({ x: 160, y: 4 }, tiles));
		scanFootpathNetwork();
		expect(scanInProgressStore.get()).toBe(true);

		setGameMap(
			fakeMap(
				{ x: 4, y: 4 },
				{
					"1,1": {
						surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
						footpaths: [{ baseZ: 16 }],
					},
				},
			),
		);
		scanFootpathNetwork();
		expect(pathTilesCountStore.get()).toBe(1);
		expect(scanInProgressStore.get()).toBe(false);
		ctx.runAllTimers();
		expect(pathTilesCountStore.get()).toBe(1);
	});

	it("scans independent networks from every park entrance", () => {
		const owned = { baseHeight: 0, surfaceStyle: 99, hasOwnership: true };
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"1,1": { surface: owned, customElements: [entranceElement()] },
					"1,2": { surface: owned, footpaths: [{ baseZ: 16 }] },
					"10,10": { surface: owned, customElements: [entranceElement()] },
					"10,11": { surface: owned, footpaths: [{ baseZ: 16 }] },
				},
			),
		);
		scanFootpathNetwork();
		ctx.runAllTimers();
		expect(pathTilesCountStore.get()).toBe(2);
	});

	it("seeds an entrance at the map corner and ignores stray non-zero-sequence entrance elements", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					// Park entrance on the south-east corner tile: the walk is seeded
					// with its four neighbours, two of which lie outside the map.
					"15,15": { surface: { baseHeight: 0 }, customElements: [entranceElement()] },
					// A stray entrance element with a non-zero sequence (like a real
					// park-entrance side leg) is not reported as an entrance.
					"3,3": { surface: { baseHeight: 0 }, customElements: [exitElement()] },
				},
			),
		);
		scanFootpathNetwork();
		ctx.runAllTimers();

		expect(tilesCalculatedStore.get()).toBe(true);
		expect(pathTilesCountStore.get()).toBe(0);
	});
});

describe("pathComponentWorkCounts", () => {
	it("does not use excluded queue tiles as connectors", () => {
		const tiles: PathTileInfo[] = [
			{ x: 0, y: 0, baseHeight: 1, baseZ: 16, isQueue: false, neighbourKeys: ["1,0,16"] },
			{ x: 1, y: 0, baseHeight: 1, baseZ: 16, isQueue: true, neighbourKeys: ["0,0,16", "2,0,16"] },
			{ x: 2, y: 0, baseHeight: 1, baseZ: 16, isQueue: false, neighbourKeys: ["1,0,16"] },
		];
		expect(pathComponentWorkCounts(tiles, true)).toEqual([3]);
		expect(pathComponentWorkCounts(tiles, false)).toEqual([1, 1]);
	});

	it("counts stacked levels as one work tile", () => {
		const tiles: PathTileInfo[] = [
			{ x: 1, y: 1, baseHeight: 1, baseZ: 16, isQueue: false, neighbourKeys: ["1,1,32"] },
			{ x: 1, y: 1, baseHeight: 2, baseZ: 32, isQueue: false, neighbourKeys: ["1,1,16"] },
		];
		expect(pathComponentWorkCounts(tiles, true)).toEqual([1]);
	});
});

describe("isGardenTile / waterable scenery", () => {
	it("classifies a tile with waterable small scenery as a garden tile", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"2,2": {
						surface: { baseHeight: 0, ownership: 1, hasOwnership: true },
						smallScenery: [{ object: 1 }],
					},
				},
			),
		);
		setGameObjects(
			fakeObjects(["grass"], {
				smallSceneryFlags: { 1: 1 << 5 },
			}),
		);
		expect(isGardenTile(2, 2)).toBe(true);
	});

	it("does not classify a non-waterable scenery tile as a garden tile", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"2,2": {
						// Non-grass surface (style 99) so mowing can't make it a garden tile.
						surface: { baseHeight: 0, surfaceStyle: 99, ownership: 1, hasOwnership: true },
						smallScenery: [{ object: 1 }],
					},
				},
			),
		);
		setGameObjects(fakeObjects(["grass"])); // flags 0 -> not waterable
		expect(isGardenTile(2, 2)).toBe(false);
	});

	it("counts waterable scenery on non-grass land during the full scan too", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"2,2": {
						// Non-grass surface (style 99) so only the waterable scenery
						// makes this a garden tile.
						surface: { baseHeight: 0, surfaceStyle: 99, ownership: 1, hasOwnership: true },
						smallScenery: [{ object: 1 }],
					},
				},
			),
		);
		setGameObjects(
			fakeObjects(["grass"], {
				smallSceneryFlags: { 1: 1 << 5 },
			}),
		);

		scanFootpathNetwork();
		ctx.runAllTimers();

		expect(gardenTilesCountStore.get()).toBe(1);
		expect(gardenAreaSizesStore.get()).toEqual([1]);
		// The per-tile helper agrees with the sweep.
		expect(isGardenTile(2, 2)).toBe(true);
	});
});

describe("per-tile classification helpers", () => {
	it("isPlainPathTile / isQueueTile distinguish path from queue", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { footpaths: [{ baseZ: 16 }] },
					"2,1": { footpaths: [{ baseZ: 16, isQueue: true }] },
				},
			),
		);
		expect(isPlainPathTile(1, 1)).toBe(true);
		expect(isQueueTile(1, 1)).toBe(false);
		expect(isPlainPathTile(2, 1)).toBe(false);
		expect(isQueueTile(2, 1)).toBe(true);
	});
});

describe("surfaceBaseZAt", () => {
	it("returns the surface baseZ or 0 when there's no surface", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { surface: { baseHeight: 20, baseZ: 20 } },
				},
			),
		);
		expect(surfaceBaseZAt(1, 1)).toBe(20);
		expect(surfaceBaseZAt(5, 5)).toBe(0);
	});
});

describe("worldToTile", () => {
	it("maps world coordinates to tile coordinates by flooring /32", () => {
		expect(worldToTile(0, 0)).toEqual({ x: 0, y: 0 });
		expect(worldToTile(31, 31)).toEqual({ x: 0, y: 0 });
		expect(worldToTile(32, 64)).toEqual({ x: 1, y: 2 });
		expect(worldToTile(70, 10)).toEqual({ x: 2, y: 0 });
	});
});

describe("constants", () => {
	it("tileKey formats as x,y", () => {
		expect(tileKey(3, 4)).toBe("3,4");
	});
});

const ownedGrassTile = function ownedGrassTile(_x: number, _y: number, parkFences = 0) {
	return {
		surface: { baseHeight: 0, surfaceStyle: 0, hasOwnership: true, parkFences: parkFences },
	};
};

const entranceTileSpec = function entrance() {
	return {
		surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
		customElements: [entranceElement()],
	};
};

const pathTileSpec = function path(baseZ = 16, owned = true, slopeDirection?: number | null) {
	return {
		surface: {
			baseHeight: 0,
			surfaceStyle: 99,
			...(owned ? { hasOwnership: true } : {}),
		},
		footpaths: [{ baseZ: baseZ, slopeDirection: slopeDirection }],
	};
};

describe("scanFootpathNetwork walk behaviours", () => {
	it("walks through an unowned path to reach owned tiles beyond it", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"1,1": entranceTileSpec(),
					"1,2": pathTileSpec(), // owned
					"1,3": pathTileSpec(16, false), // unowned public road - walked through
					"1,4": pathTileSpec(), // owned, beyond the road
				},
			),
		);
		scanFootpathNetwork();
		ctx.runAllTimers();
		// Both owned path tiles are counted even though the unowned road sits between them.
		expect(pathTilesCountStore.get()).toBe(2);
	});

	it("does not spread across unowned land/water without a path", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"1,1": entranceTileSpec(),
					"1,2": pathTileSpec(), // owned
					// unowned non-path land is a dead end - nothing beyond is reached.
					"1,3": { surface: { baseHeight: 0 } },
					"1,4": { surface: { baseHeight: 0 }, footpaths: [{ baseZ: 16 }] },
				},
			),
		);
		scanFootpathNetwork();
		ctx.runAllTimers();
		// Only the owned path at (1,2) counts; (1,4) is never reached.
		expect(pathTilesCountStore.get()).toBe(1);
	});

	it("treats an elevated (bridge) path over unowned land as part of the network", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"1,1": entranceTileSpec(),
					"2,1": pathTileSpec(), // owned ground path heading east
					"3,1": pathTileSpec(16, true, 2), // ramp rising toward +X (east)
					// Elevated landing over unowned land (baseZ 32 >= surface 0 + 32).
					"4,1": {
						surface: { baseHeight: 0, surfaceStyle: 99 },
						footpaths: [{ baseZ: 32 }],
					},
				},
			),
		);
		scanFootpathNetwork();
		ctx.runAllTimers();
		// (2,1) owned, (3,1) owned ramp, (4,1) elevated bridge -> all three count.
		expect(pathTilesCountStore.get()).toBe(3);
	});

	it("does not count a reached path tile that has no surface element", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					// Owned fallback seed...
					"0,0": {
						surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
						footpaths: [{ baseZ: 16 }],
					},
					// ...and a neighbouring path tile with no surface element at all,
					// which is neither owned nor elevated and therefore not counted.
					"0,1": { footpaths: [{ baseZ: 16 }] },
				},
			),
		);
		scanFootpathNetwork();
		ctx.runAllTimers();
		expect(pathTilesCountStore.get()).toBe(1);
	});

	it("records one neighbour link when the navigator reports duplicate or unmatched connections", () => {
		setGameMap({
			...fakeMap(
				{ x: 16, y: 16 },
				{
					"0,0": {
						surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
						footpaths: [{ baseZ: 16 }],
					},
					"1,0": {
						surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
						footpaths: [{ baseZ: 16 }],
					},
				},
			),
			getPathNavigator: function getPathNavigator(position: CoordsXYZ): PathNavigator | null {
				if (0 === position.x && 0 === position.y) {
					return {
						getConnectedPaths(): PathConnection[] {
							return [
								// A connection to a level the neighbour tile has no path on...
								{ position: { x: 32, y: 0, z: 8 } },
								// ...and the same real connection reported twice.
								{ position: { x: 32, y: 0, z: 16 } },
								{ position: { x: 32, y: 0, z: 16 } },
							] as unknown as PathConnection[];
						},
					} as unknown as PathNavigator;
				}
				return {
					getConnectedPaths(): PathConnection[] {
						return [];
					},
				} as unknown as PathNavigator;
			},
		});
		scanFootpathNetwork();
		ctx.runAllTimers();

		expect(pathTilesCountStore.get()).toBe(2);
		expect(
			lastAllPathTiles.find(function isSeedTile(tile) {
				return 0 === tile.x && 0 === tile.y;
			})?.neighbourKeys,
		).toEqual(["1,0,16"]);
	});
});

describe("gardening grouping", () => {
	it("keeps two garden areas split by a park fence in separate components", () => {
		// Two grass patches on either side of a fenced edge. (3,2) carries an
		// east fence (bit 0x2) and (4,2) carries the matching west fence
		// (bit 0x8), so walking between them is blocked and they must be
		// grouped as separate components rather than merged into one area.
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"1,1": entranceTileSpec(),
					"1,2": pathTileSpec(),
					"2,2": ownedGrassTile(2, 2),
					"3,2": ownedGrassTile(3, 2, 0x2),
					"4,2": ownedGrassTile(4, 2, 0x8),
					"5,2": ownedGrassTile(5, 2),
				},
			),
		);
		setGameObjects(fakeObjects(["grass", "grass_clumps", "dirt"]));
		scanFootpathNetwork();
		ctx.runAllTimers();
		// Left patch = (2,2),(3,2); right patch = (4,2),(5,2): two components.
		expect(gardenAreaSizesStore.get().toSorted()).toEqual([2, 2]);
	});

	it("keeps grass tiles separated by an unclimbable terrain step in separate components", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"2,2": ownedGrassTile(2, 2),
					// baseHeight 8 vs 0 is a cliff no staff member can climb.
					"3,2": { surface: { baseHeight: 8, surfaceStyle: 0, hasOwnership: true } },
				},
			),
		);
		setGameObjects(fakeObjects(["grass", "grass_clumps", "dirt"]));
		scanFootpathNetwork();
		ctx.runAllTimers();
		// Each grass tile forms its own one-tile area.
		expect(gardenAreaSizesStore.get().toSorted()).toEqual([1, 1]);
	});

	it("does not join ground grass across an elevated bridge path", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"2,2": ownedGrassTile(2, 2),
					"3,2": {
						surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
						footpaths: [{ baseZ: 32 }],
					},
					"4,2": ownedGrassTile(4, 2),
				},
			),
		);
		setGameObjects(fakeObjects(["grass", "grass_clumps", "dirt"]));
		scanFootpathNetwork();
		ctx.runAllTimers();
		expect(gardenAreaSizesStore.get().toSorted()).toEqual([1, 1]);
	});

	it("joins garden tiles across a sloped ground path that meets both sides", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"2,2": {
						surface: { baseHeight: 2, baseZ: 16, surfaceStyle: 0, hasOwnership: true },
					},
					"3,2": {
						surface: { baseHeight: 2, baseZ: 16, surfaceStyle: 99, hasOwnership: true },
						footpaths: [{ baseZ: 16, slopeDirection: 2 }],
					},
					"4,2": {
						surface: { baseHeight: 4, baseZ: 32, surfaceStyle: 0, hasOwnership: true },
					},
				},
			),
		);
		setGameObjects(fakeObjects(["grass", "grass_clumps", "dirt"]));
		scanFootpathNetwork();
		ctx.runAllTimers();
		expect(gardenAreaSizesStore.get()).toEqual([2]);
	});

	it("joins garden tiles across two connected ground path tiles", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"2,2": {
						surface: { baseHeight: 2, baseZ: 16, surfaceStyle: 0, hasOwnership: true },
					},
					"3,2": {
						surface: { baseHeight: 2, baseZ: 16, surfaceStyle: 99, hasOwnership: true },
						footpaths: [{ baseZ: 16 }],
					},
					"4,2": {
						surface: { baseHeight: 2, baseZ: 16, surfaceStyle: 99, hasOwnership: true },
						footpaths: [{ baseZ: 16 }],
					},
					"5,2": {
						surface: { baseHeight: 2, baseZ: 16, surfaceStyle: 0, hasOwnership: true },
					},
				},
			),
		);
		setGameObjects(fakeObjects(["grass", "grass_clumps", "dirt"]));
		scanFootpathNetwork();
		ctx.runAllTimers();
		expect(gardenAreaSizesStore.get()).toEqual([2]);
	});

	it("keeps ground grass separate across a path level that is not walkable from it", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"1,1": {
						surface: { baseHeight: 2, baseZ: 16, surfaceStyle: 0, hasOwnership: true },
					},
					"2,1": {
						surface: { baseHeight: 2, baseZ: 16, surfaceStyle: 99, hasOwnership: true },
						footpaths: [{ baseZ: 16 }],
					},
					"2,2": {
						surface: { baseHeight: 4, baseZ: 32, surfaceStyle: 0, hasOwnership: true },
					},
					"3,1": {
						surface: { baseHeight: 2, baseZ: 16, surfaceStyle: 99, hasOwnership: true },
						footpaths: [{ baseZ: 32 }],
					},
					"4,1": {
						surface: { baseHeight: 4, baseZ: 32, surfaceStyle: 0, hasOwnership: true },
					},
				},
			),
		);
		setGameObjects(fakeObjects(["grass", "grass_clumps", "dirt"]));
		scanFootpathNetwork();
		ctx.runAllTimers();
		expect(gardenAreaSizesStore.get().toSorted()).toEqual([1, 1, 1]);
	});

	it("does not let one stacked connector tile bridge two disconnected path levels", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"2,2": {
						surface: { baseHeight: 2, baseZ: 16, surfaceStyle: 0, hasOwnership: true },
					},
					"3,2": {
						surface: { baseHeight: 2, baseZ: 16, surfaceStyle: 99, hasOwnership: true },
						footpaths: [{ baseZ: 16 }, { baseZ: 32 }],
					},
					"4,2": {
						surface: { baseHeight: 4, baseZ: 32, surfaceStyle: 0, hasOwnership: true },
					},
				},
			),
		);
		setGameObjects(fakeObjects(["grass", "grass_clumps", "dirt"]));
		scanFootpathNetwork();
		ctx.runAllTimers();
		expect(gardenAreaSizesStore.get().toSorted()).toEqual([1, 1]);
	});

	it("does not use a ghost footpath as a gardening connector", () => {
		setGameMap(
			fakeMap(
				{ x: 16, y: 16 },
				{
					"2,2": ownedGrassTile(2, 2),
					"3,2": {
						surface: { baseHeight: 0, surfaceStyle: 99, hasOwnership: true },
						footpaths: [{ baseZ: 16, isGhost: true }],
					},
					"4,2": ownedGrassTile(4, 2),
				},
			),
		);
		setGameObjects(fakeObjects(["grass", "grass_clumps", "dirt"]));
		scanFootpathNetwork();
		ctx.runAllTimers();
		expect(gardenAreaSizesStore.get().toSorted()).toEqual([1, 1]);
	});
});
