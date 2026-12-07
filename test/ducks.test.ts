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
	ownedWaterTilesCountStore,
	waterTilesPerDuckStore,
} from "../src/store";
import { fakeDuck, fakeDuckWithoutId, fakeMap } from "./fake-map";
import {
	lastOwnedWaterTiles,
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
	ducksEnabledStore.set(true);
	ducksCountStore.set(0);
	waterTilesPerDuckStore.set(1);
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
		expect(lastOwnedWaterTiles).toEqual([
			{ x: 0, y: 0, z: 64 },
			{ x: 1, y: 0, z: 32 },
			{ x: 1, y: 1, z: 48 },
		]);

		lowerRight.hasOwnership = false;
		updateOwnedWaterTile(1, 1);
		updateOwnedWaterTile(3, 3);
		expect(lastOwnedWaterTiles).toEqual([
			{ x: 0, y: 0, z: 64 },
			{ x: 1, y: 0, z: 32 },
		]);
		expect(ownedWaterTilesCountStore.get()).toBe(2);
	});
});

describe("duck population reconciliation", () => {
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
			{ x: 48, y: 48, z: 16 },
		]);
		expect(
			ducks.every(
				(duck) => duck.animation === "swim" && !duck.positionFrozen && !duck.animationFrozen,
			),
		).toBe(true);
		expect(ducksCountStore.get()).toBe(3);
	});

	it("removes surplus existing ducks oldest-id first and missing ids last", () => {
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

		expect(map.getAllEntities("duck").map((duck) => duck.id)).toEqual([
			fakeDuckWithoutId().id,
			20,
			fakeDuckWithoutId().id,
		]);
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
});
