import { FakeContext, fakeObjects } from "./fake-context";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeMap, fakeRide } from "./fake-map";
import {
	findParkEntranceTiles,
	footpathBaseZsAt,
	isGardenTile,
	scanFootpathNetwork,
	surfaceBaseZAt,
} from "../src/scan";
import {
	resetGameContext,
	resetGameMap,
	resetGameObjects,
	setGameContext,
	setGameMap,
	setGameObjects,
} from "../src/game";

let ctx: FakeContext = new FakeContext();

beforeEach(() => {
	ctx = new FakeContext();
	setGameContext(ctx);
	setGameObjects(fakeObjects(["rct2.terrain_surface.grass"]));
});

afterEach(() => {
	resetGameContext();
	resetGameMap();
	resetGameObjects();
});

describe("scan defensive and secondary cases", () => {
	it("excludes both ride station endpoints from park entrance detection", () => {
		const entrance = { type: "entrance", sequence: 0 } as unknown as TileElement;
		setGameMap(
			fakeMap(
				{ x: 4, y: 4 },
				{
					"1,1": { customElements: [entrance] },
					"2,2": { customElements: [entrance] },
				},
				{
					rides: [
						fakeRide("ride", [
							{
								entrance: { x: 32, y: 32, z: 0, direction: 0 },
								exit: { x: 32, y: 32, z: 0, direction: 0 },
							},
							{},
						]),
					],
				},
			),
		);
		expect(findParkEntranceTiles()).toEqual([{ x: 2, y: 2 }]);
	});

	it("returns each non-ghost footpath height only once", () => {
		setGameMap(
			fakeMap(
				{ x: 2, y: 2 },
				{
					"1,1": {
						footpaths: [{ baseZ: 16 }, { baseZ: 16 }, { baseZ: 32, isGhost: true }],
					},
				},
			),
		);
		expect(footpathBaseZsAt(1, 1)).toEqual([16]);
	});

	it("rejects paths and ground-level blockers as gardening tiles", () => {
		const lowBlocker = { type: "large_scenery", baseZ: 0 } as unknown as TileElement;
		setGameMap(
			fakeMap(
				{ x: 4, y: 4 },
				{
					"1,1": {
						surface: { baseHeight: 0, surfaceStyle: 0, hasOwnership: true },
						footpaths: [{ baseZ: 0 }],
					},
					"2,2": {
						surface: { baseHeight: 0, surfaceStyle: 0, hasOwnership: true },
						customElements: [lowBlocker],
					},
				},
			),
		);
		expect(isGardenTile(1, 1)).toBe(false);
		expect(isGardenTile(2, 2)).toBe(false);
	});

	it("allows grass below elevated scenery and handles a missing surface", () => {
		const highBlocker = { type: "track", baseZ: 32 } as unknown as TileElement;
		const lowBlocker = { type: "large_scenery", baseZ: 0 } as unknown as TileElement;
		setGameMap(
			fakeMap(
				{ x: 3, y: 3 },
				{
					"1,1": {
						surface: { baseHeight: 0, surfaceStyle: 0, hasOwnership: true },
						customElements: [highBlocker],
					},
					"2,1": {
						surface: { baseHeight: 0, surfaceStyle: 0, hasOwnership: true },
						customElements: [lowBlocker],
					},
				},
			),
		);
		expect(isGardenTile(1, 1)).toBe(true);
		expect(surfaceBaseZAt(0, 0)).toBe(0);

		scanFootpathNetwork();
		ctx.runAllTimers();
		expect(ctx.pendingTimers).toBe(0);
	});
});
