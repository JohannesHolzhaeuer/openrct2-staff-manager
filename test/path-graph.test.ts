import { afterEach, describe, expect, it } from "vitest";
import { exitToPathTile, getConnectedPaths, rideExitToPathTile } from "../src/paths/path-graph";
import { resetGameMap, setGameMap } from "../src/game";
import { fakeMap } from "./fake-map";

afterEach(() => {
	resetGameMap();
});

describe("getConnectedPaths", () => {
	it("returns the engine-reported connections", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"1,1": { footpaths: [{ baseZ: 100 }] },
					"2,1": { footpaths: [{ baseZ: 100 }] },
				},
			),
		);
		const result = getConnectedPaths({ x: 1, y: 1, z: 100 });
		expect(result).toHaveLength(1);
		expect(result[0].position).toEqual({ x: 64, y: 32, z: 100 });
	});

	it("returns an empty list if no path exists at that level", () => {
		setGameMap(fakeMap({ x: 8, y: 8 }, {}));
		expect(getConnectedPaths({ x: 1, y: 1, z: 100 })).toEqual([]);
	});
});

describe("exitToPathTile", () => {
	it("uses the engine's PathNavigator instead of a plain cardinal probe", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"2,1": { footpaths: [{ baseZ: 100 }] },
				},
			),
		);
		const result = exitToPathTile({ x: 1, y: 1, z: 100 }, [
			{ x: 1, y: 0 },
			{ x: -1, y: 0 },
			{ x: 0, y: 1 },
			{ x: 0, y: -1 },
		]);
		expect(result).toEqual({ x: 2, y: 1, z: 100 });
	});

	it("returns undefined when no candidate offset has a footpath", () => {
		setGameMap(fakeMap({ x: 8, y: 8 }, {}));
		const result = exitToPathTile({ x: 1, y: 1, z: 100 }, [{ x: 1, y: 0 }]);
		expect(result).toBeUndefined();
	});
});

describe("rideExitToPathTile", () => {
	it("tries the exit's facing direction first", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"2,1": { footpaths: [{ baseZ: 100 }] },
					"0,1": { footpaths: [{ baseZ: 20 }] },
				},
			),
		);
		const result = rideExitToPathTile({ x: 32, y: 32, z: 100, direction: 2 });
		expect(result).toEqual({ x: 2, y: 1, z: 100 });
	});

	it("falls back to the northern offset for an invalid direction", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"2,1": { footpaths: [{ baseZ: 100 }] },
				},
			),
		);
		const result = rideExitToPathTile({ x: 64, y: 64, z: 100, direction: 99 as Direction });
		expect(result).toEqual({ x: 2, y: 1, z: 100 });
	});
});
