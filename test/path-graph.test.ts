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

	it("ignores non-cardinal offsets and accepts a matching valid offset", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"0,1": { footpaths: [{ baseZ: 100 }] },
				},
			),
		);
		const result = exitToPathTile({ x: 1, y: 1, z: 100 }, [
			{ x: -1, y: 1 },
			{ x: -1, y: 0 },
		]);
		expect(result).toEqual({ x: 0, y: 1, z: 100 });
	});

	it("returns undefined when no candidate offset has a footpath", () => {
		setGameMap(fakeMap({ x: 8, y: 8 }, {}));
		const result = exitToPathTile({ x: 1, y: 1, z: 100 }, [{ x: 1, y: 0 }]);
		expect(result).toBeUndefined();
	});
});

describe("rideExitToPathTile", () => {
	it("probes only the exit's facing side", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					// The exit's direction is the direction from the adjacent path to
					// the exit, so direction 0 puts the front path to the east.
					"2,1": { footpaths: [{ baseZ: 100 }] },
					"0,1": { footpaths: [{ baseZ: 100 }] },
				},
			),
		);
		const result = rideExitToPathTile({ x: 32, y: 32, z: 100, direction: 0 });
		expect(result).toEqual({ x: 2, y: 1, z: 100 });
	});

	it("does not fall back to a path on an unrelated side of the exit", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"0,1": { footpaths: [{ baseZ: 100 }] },
					"1,0": { footpaths: [{ baseZ: 100 }] },
					"1,2": { footpaths: [{ baseZ: 100 }] },
				},
			),
		);
		const result = rideExitToPathTile({ x: 32, y: 32, z: 100, direction: 0 });
		expect(result).toBeUndefined();
	});

	it("accepts a flat or outward-sloping path at the exit's own level", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"2,1": { footpaths: [{ baseZ: 100, slopeDirection: 2 }] },
				},
			),
		);
		const result = rideExitToPathTile({ x: 32, y: 32, z: 100, direction: 0 });
		expect(result).toEqual({ x: 2, y: 1, z: 100 });
	});

	it("rejects a same-level path whose slope faces the exit instead of away", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"2,1": { footpaths: [{ baseZ: 100, slopeDirection: 0 }] },
				},
			),
		);
		const result = rideExitToPathTile({ x: 32, y: 32, z: 100, direction: 0 });
		expect(result).toBeUndefined();
	});

	it("accepts a lower path sloping up towards the exit", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"2,1": { footpaths: [{ baseZ: 84, slopeDirection: 0 }] },
				},
			),
		);
		const result = rideExitToPathTile({ x: 32, y: 32, z: 100, direction: 0 });
		expect(result).toEqual({ x: 2, y: 1, z: 84 });
	});

	it("rejects a lower path that does not slope up towards the exit", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"2,1": { footpaths: [{ baseZ: 84, slopeDirection: 2 }] },
				},
			),
		);
		const result = rideExitToPathTile({ x: 32, y: 32, z: 100, direction: 0 });
		expect(result).toBeUndefined();
	});

	it("does not fall through to a lower path when the same-level path faces away", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"2,1": {
						footpaths: [
							{ baseZ: 100, slopeDirection: 0 },
							{ baseZ: 84, slopeDirection: 0 },
						],
					},
				},
			),
		);
		const result = rideExitToPathTile({ x: 32, y: 32, z: 100, direction: 0 });
		expect(result).toBeUndefined();
	});

	it("returns undefined for an invalid direction without probing another side", () => {
		setGameMap(
			fakeMap(
				{ x: 8, y: 8 },
				{
					"2,1": { footpaths: [{ baseZ: 100 }] },
				},
			),
		);
		const result = rideExitToPathTile({ x: 64, y: 64, z: 100, direction: 99 as Direction });
		expect(result).toBeUndefined();
	});
});
