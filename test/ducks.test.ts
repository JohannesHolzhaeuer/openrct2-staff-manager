import { FakeContext, fakeObjects } from "./fake-context";
import {
	type GameMap,
	resetGameContext,
	resetGameMap,
	resetGameObjects,
	setGameContext,
	setGameMap,
	setGameObjects,
} from "../src/game";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	ducksCountStore,
	ducksEnabledStore,
	ducksNeededStore,
	maximumDuckCountStore,
	ownedWaterAreaSizesStore,
	ownedWaterTilesCountStore,
	tilesCalculatedStore,
	waterTilesPerDuckStore,
} from "../src/store";
import { fakeDuck, fakeDuckWithoutId, fakeMap } from "./fake-map";
import {
	groupOwnedWaterTiles,
	lastOwnedWaterTiles,
	refreshOwnedWaterAreas,
	resetOwnedWaterTilesForTests,
	scanFootpathNetwork,
	updateOwnedWaterTile,
} from "../src/scan";
import { reconcileDucks } from "../src/ducks";

const ownedWater = function ownedWater(waterHeight = 16) {
	return { baseHeight: 0, surfaceStyle: 99, hasOwnership: true, waterHeight: waterHeight };
};

const testGlobal = globalThis as unknown as { network?: { mode: string } };
let ctx: FakeContext = new FakeContext();

beforeEach(() => {
	ctx = new FakeContext();
	setGameContext(ctx);
	setGameObjects(fakeObjects([]));
	resetOwnedWaterTilesForTests();
	tilesCalculatedStore.set(false);
	ducksEnabledStore.set(true);
	ducksCountStore.set(0);
	waterTilesPerDuckStore.set(1);
	maximumDuckCountStore.set(200);
	ownedWaterAreaSizesStore.set([]);
});

afterEach(() => {
	resetOwnedWaterTilesForTests();
	resetGameContext();
	resetGameMap();
	resetGameObjects();
	delete testGlobal.network;
});

const scanMap = function scanMap(map: GameMap): void {
	setGameMap(map);
	scanFootpathNetwork();
	ctx.runAllTimers();
};

describe("owned water scanning", () => {
	it("counts only owned tiles with water and records water-surface Z", () => {
		scanMap(
			fakeMap(
				{ x: 4, y: 4 },
				{
					"0,0": { surface: ownedWater(24) },
					"1,0": { surface: ownedWater(0) },
					"2,0": { surface: { ...ownedWater(), hasOwnership: false } },
				},
			),
		);

		expect(ownedWaterTilesCountStore.get()).toBe(1);
		expect(lastOwnedWaterTiles).toEqual([{ x: 0, y: 0, z: 24 }]);
	});

	it("groups cardinal-adjacent water by height into separate lakes", () => {
		const tiles = [
			{ x: 0, y: 0, z: 16 },
			{ x: 1, y: 0, z: 16 },
			{ x: 0, y: 1, z: 32 },
			{ x: 2, y: 0, z: 16 },
			{ x: 2, y: 1, z: 16 },
			{ x: 3, y: 1, z: 16 },
			{ x: 3, y: 0, z: 48 },
		];
		const areas = groupOwnedWaterTiles(tiles);

		expect(areas.map((area) => area.length)).toEqual([5, 1, 1]);
		expect(areas[0].every((tile) => tile.z === 16)).toBe(true);
		expect(areas[1]).toEqual([{ x: 0, y: 1, z: 32 }]);
		expect(areas[2]).toEqual([{ x: 3, y: 0, z: 48 }]);
	});

	it("adds, sorts, replaces and removes incremental owned-water cache entries", () => {
		const centre = ownedWater(16);
		const right = ownedWater(32);
		const lowerRight = ownedWater(48);
		setGameMap(
			fakeMap(
				{ x: 4, y: 4 },
				{
					"0,0": { surface: centre },
					"1,0": { surface: right },
					"1,1": { surface: lowerRight },
				},
			),
		);

		updateOwnedWaterTile(1, 1);
		updateOwnedWaterTile(0, 0);
		updateOwnedWaterTile(1, 0);
		centre.waterHeight = 64;
		updateOwnedWaterTile(0, 0);
		refreshOwnedWaterAreas();
		expect(ownedWaterAreaSizesStore.get()).toEqual([1, 1, 1]);
		refreshOwnedWaterAreas();
		expect(lastOwnedWaterTiles).toEqual([
			{ x: 0, y: 0, z: 64 },
			{ x: 1, y: 0, z: 32 },
			{ x: 1, y: 1, z: 48 },
		]);

		lowerRight.hasOwnership = false;
		updateOwnedWaterTile(1, 1);
		updateOwnedWaterTile(3, 3);
		refreshOwnedWaterAreas();
		expect(ownedWaterAreaSizesStore.get()).toEqual([1, 1]);
		expect(lastOwnedWaterTiles).toEqual([
			{ x: 0, y: 0, z: 64 },
			{ x: 1, y: 0, z: 32 },
		]);
		expect(ownedWaterTilesCountStore.get()).toBe(2);
	});
});

describe("duck population reconciliation", () => {
	it("does not reconcile before the first completed water scan", () => {
		const map = fakeMap(
			{ x: 1, y: 1 },
			{ "0,0": { surface: ownedWater() } },
			{ ducks: [fakeDuck(10, 16, 16, 496)] },
		);
		setGameMap(map);

		reconcileDucks();
		const ducks = map.getAllEntities("duck");
		expect(ducks).toHaveLength(1);
		expect(ducks[0].id).toBe(10);
		expect(ducks[0].z).toBe(496);
		expect(ducksCountStore.get()).toBe(1);
	});

	it("rounds partial density groups up and creates ducks at distributed water-tile centres", () => {
		waterTilesPerDuckStore.set(2);
		const map = fakeMap(
			{ x: 4, y: 4 },
			{
				"0,0": { surface: ownedWater() },
				"1,0": { surface: ownedWater() },
				"2,0": { surface: ownedWater() },
				"0,1": { surface: ownedWater() },
				"1,1": { surface: ownedWater() },
			},
		);
		scanMap(map);

		expect(ownedWaterTilesCountStore.get()).toBe(5);
		expect(lastOwnedWaterTiles).toHaveLength(5);
		expect(ducksNeededStore.get()).toBe(3);
		reconcileDucks();

		const ducks = map.getAllEntities("duck");
		expect(ducks).toHaveLength(3);
		expect(ducks.map((duck) => ({ x: duck.x, y: duck.y, z: duck.z }))).toEqual([
			{ x: 16, y: 16, z: 16 },
			{ x: 16, y: 48, z: 16 },
			{ x: 48, y: 16, z: 16 },
		]);
		expect(
			ducks.every(
				(duck) => duck.animation === "swim" && !duck.positionFrozen && !duck.animationFrozen,
			),
		).toBe(true);
		expect(ducksCountStore.get()).toBe(3);
	});

	it("retains surplus ducks lowest-ID first and removes ducks without IDs", () => {
		waterTilesPerDuckStore.set(2);
		const ducks = [
			fakeDuckWithoutId(),
			fakeDuck(10),
			fakeDuck(2),
			fakeDuck(7),
			fakeDuck(20),
			fakeDuckWithoutId(),
		];
		const map = fakeMap(
			{ x: 4, y: 4 },
			{
				"0,0": { surface: ownedWater() },
				"1,0": { surface: ownedWater() },
				"2,0": { surface: ownedWater() },
				"3,0": { surface: ownedWater() },
				"0,1": { surface: ownedWater() },
				"1,1": { surface: ownedWater() },
			},
			{ ducks: ducks },
		);
		scanMap(map);

		reconcileDucks();

		expect(map.getAllEntities("duck").map((duck) => duck.id)).toEqual([10, 2, 7]);
		expect(ducksCountStore.get()).toBe(3);
	});

	it("removes every duck when management is disabled", () => {
		const map = fakeMap(
			{ x: 2, y: 2 },
			{
				"0,0": { surface: ownedWater() },
				"1,0": { surface: ownedWater() },
			},
			{ ducks: [fakeDuck(1), fakeDuck(2), fakeDuck(3)] },
		);
		scanMap(map);
		ducksEnabledStore.set(false);

		expect(ducksNeededStore.get()).toBe(0);
		reconcileDucks();
		expect(map.getAllEntities("duck")).toHaveLength(0);
		expect(ducksCountStore.get()).toBe(0);
	});

	it("treats zero water tiles per duck as a zero target", () => {
		waterTilesPerDuckStore.set(0);
		const map = fakeMap(
			{ x: 1, y: 1 },
			{ "0,0": { surface: ownedWater() } },
			{ ducks: [fakeDuck(1)] },
		);
		scanMap(map);

		expect(ducksNeededStore.get()).toBe(0);
		reconcileDucks();
		expect(map.getAllEntities("duck")).toHaveLength(0);
	});

	it("does not create or remove ducks on network clients", () => {
		const map = fakeMap(
			{ x: 2, y: 1 },
			{ "0,0": { surface: ownedWater() } },
			{ ducks: [fakeDuck(1), fakeDuck(2)] },
		);
		scanMap(map);
		testGlobal.network = { mode: "client" };

		reconcileDucks();
		expect(map.getAllEntities("duck")).toHaveLength(2);
		expect(ducksCountStore.get()).toBe(2);
	});

	it("reconciles normally when the game runs on a network server", () => {
		const map = fakeMap(
			{ x: 2, y: 1 },
			{ "0,0": { surface: ownedWater() } },
			{ ducks: [fakeDuck(1, 16, 16, 16)] },
		);
		scanMap(map);
		testGlobal.network = { mode: "server" };

		// A server is not a client: the duck on the lake is retained as usual.
		reconcileDucks();
		expect(map.getAllEntities("duck")).toHaveLength(1);
		expect(map.getAllEntities("duck")[0].id).toBe(1);
		expect(ducksCountStore.get()).toBe(1);
	});

	it("removes ducks that are outside every owned water area", () => {
		const map = fakeMap(
			{ x: 4, y: 4 },
			{ "0,0": { surface: ownedWater() } },
			{ ducks: [fakeDuck(5, 100, 100, 16)] },
		);
		scanMap(map);

		// The duck sits on tile (3,3), far from the lake; it is removed and the
		// lake's quota is filled with a fresh duck on the water instead.
		reconcileDucks();
		const ducks = map.getAllEntities("duck");
		expect(ducks).toHaveLength(1);
		expect(ducks[0].id).not.toBe(5);
		expect(ducks[0].x).toBe(16);
		expect(ducks[0].y).toBe(16);
	});

	it("reports entity-pool exhaustion without initialising an undefined duck", () => {
		const map = fakeMap(
			{ x: 1, y: 1 },
			{
				"0,0": { surface: ownedWater() },
			},
		);
		scanMap(map);
		map.createEntity = (): undefined => undefined;

		expect(() => reconcileDucks()).toThrow("entity limit");
		expect(map.getAllEntities("duck")).toHaveLength(0);
		expect(ducksCountStore.get()).toBe(0);
	});

	it("refreshes the visible count when creation fails partway through", () => {
		const map = fakeMap(
			{ x: 2, y: 2 },
			{
				"0,0": { surface: ownedWater() },
				"1,0": { surface: ownedWater() },
				"0,1": { surface: ownedWater() },
			},
		);
		scanMap(map);
		const createDuck = map.createEntity;
		let calls = 0;
		map.createEntity = (type: "duck", initializer: CoordsXYZ): Duck | undefined => {
			calls++;
			if (calls === 2) {
				throw new Error("duck limit reached");
			}
			return createDuck(type, initializer);
		};

		expect(() => reconcileDucks()).toThrow("duck limit reached");
		expect(map.getAllEntities("duck")).toHaveLength(1);
		expect(ducksCountStore.get()).toBe(1);
	});

	it("places at least one new duck per disjoint lake", () => {
		waterTilesPerDuckStore.set(10);
		const map = fakeMap(
			{ x: 6, y: 3 },
			{
				"0,0": { surface: ownedWater() },
				"1,0": { surface: ownedWater() },
				"0,1": { surface: ownedWater() },
				"1,1": { surface: ownedWater() },
				"0,2": { surface: ownedWater() },
				"5,0": { surface: ownedWater() },
			},
		);
		scanMap(map);
		expect(ownedWaterAreaSizesStore.get()).toEqual([5, 1]);
		expect(ducksNeededStore.get()).toBe(2);

		reconcileDucks();
		const ducks = map.getAllEntities("duck");
		expect(ducks.map((duck) => ({ x: duck.x, y: duck.y }))).toEqual([
			{ x: 16, y: 16 },
			{ x: 176, y: 16 },
		]);
		expect(
			ducks.every((duck) => !duck.positionFrozen && duck.animation === "swim" && duck.z === 16),
		).toBe(true);
		expect(ducksCountStore.get()).toBe(2);
	});

	it("relocates already-flying ducks directly onto their lakes and preserves their ids", () => {
		waterTilesPerDuckStore.set(10);
		const map = fakeMap(
			{ x: 6, y: 2 },
			{
				"0,0": { surface: ownedWater() },
				"5,0": { surface: ownedWater() },
			},
			{ ducks: [fakeDuck(50, 16, 16, 496), fakeDuck(1, 176, 16, 496)] },
		);
		scanMap(map);

		reconcileDucks();
		const ducks = map.getAllEntities("duck");
		expect(ducks.map((duck) => duck.id).toSorted((a, b) => (a ?? 0) - (b ?? 0))).toEqual([1, 50]);
		expect(ducks.every((duck) => !duck.positionFrozen && duck.animation === "swim")).toBe(true);
		expect(ducks.map((duck) => duck.z)).toEqual([16, 16]);
		reconcileDucks();
		expect(map.getAllEntities("duck")).toHaveLength(2);
	});

	it("lets the maximum count win when there are more lakes than slots", () => {
		waterTilesPerDuckStore.set(10);
		maximumDuckCountStore.set(2);
		const map = fakeMap(
			{ x: 5, y: 1 },
			{
				"0,0": { surface: ownedWater() },
				"2,0": { surface: ownedWater() },
				"4,0": { surface: ownedWater() },
			},
		);
		scanMap(map);
		expect(ducksNeededStore.get()).toBe(2);

		reconcileDucks();
		const ducks = map.getAllEntities("duck");
		expect(map.getAllEntities("duck")).toHaveLength(2);
		expect(ducks.map((duck) => duck.x)).toEqual([16, 80]);
	});

	it("removes all ducks when the maximum count is zero", () => {
		maximumDuckCountStore.set(0);
		const map = fakeMap(
			{ x: 1, y: 1 },
			{ "0,0": { surface: ownedWater() } },
			{ ducks: [fakeDuck(1), fakeDuck(2)] },
		);
		scanMap(map);
		expect(ducksNeededStore.get()).toBe(0);

		reconcileDucks();
		expect(map.getAllEntities("duck")).toHaveLength(0);
		expect(ducksCountStore.get()).toBe(0);
	});
});
