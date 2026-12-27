import { gameMap } from "../game";

// Thin wrappers around OpenRCT2's walkability API. Scanning/zoning uses the
// height-aware PathTileInfo graph in scan.ts; this module only owns direct
// navigator queries and the canonical ride-exit-to-front-path lookup.
export const DEFAULT_PATH_OPTIONS: PathNavigationOptions = {
	includeQueues: true,
	includeWidePaths: true,
};

export interface PathGraphNode {
	x: number;
	y: number;
	z: number;
}

export const getConnectedPaths = function getConnectedPaths(
	position: CoordsXYZ,
	options: PathNavigationOptions = DEFAULT_PATH_OPTIONS,
): PathConnection[] {
	const navigator = gameMap().getPathNavigator(
		{ x: position.x * 32, y: position.y * 32, z: position.z },
		options,
	);
	if (!navigator) {
		return [];
	}
	return navigator.getConnectedPaths();
};

// OpenRCT2 stores tile-element directions as 0=-X, 1=+Y, 2=+X, 3=-Y.
const DIRECTION_OFFSETS: CoordsXY[] = [
	{ x: -1, y: 0 },
	{ x: 0, y: 1 },
	{ x: 1, y: 0 },
	{ x: 0, y: -1 },
];

const oppositeDirection = function oppositeDirection(direction: Direction): Direction {
	return ((direction + 2) % 4) as Direction;
};

// A path on the facing side of an exit can meet the exit at its own baseZ
// (flat, or sloping up away from the exit) or one height level below it
// (sloping up towards the exit). This mirrors the engine's own path/entrance
// connection rules (Footpath.cpp Loc6A6D7E).
const FOOTPATH_SLOPE_HEIGHT = 16;

const directionForOffset = function directionForOffset(offset: CoordsXY): number {
	for (let d = 0; d < DIRECTION_OFFSETS.length; d++) {
		if (DIRECTION_OFFSETS[d].x === offset.x && DIRECTION_OFFSETS[d].y === offset.y) {
			return d;
		}
	}
	return -1;
};

// Looks for the footpath directly on the exit's facing side, letting the
// engine's PathNavigator resolve the exact level and validating that the
// path's slope is compatible with the exit's standing height.
// `outwardDirection` is the direction from the exit tile to the path tile.
const pathAtExitSide = function pathAtExitSide(
	exitTile: CoordsXYZ,
	outwardDirection: Direction,
	options: PathNavigationOptions,
): PathGraphNode | undefined {
	const offset = DIRECTION_OFFSETS[outwardDirection];
	const candidateX = exitTile.x + offset.x;
	const candidateY = exitTile.y + offset.y;
	const atExitZ = gameMap().getPathNavigator(
		{ x: candidateX * 32, y: candidateY * 32, z: exitTile.z },
		options,
	);
	if (atExitZ) {
		const slope = atExitZ.current.slopeDirection;
		if (slope === null || slope === outwardDirection) {
			return { x: candidateX, y: candidateY, z: atExitZ.current.position.z };
		}
		// The engine stops at a path element at the exit's own level even when
		// its slope faces away, rather than falling through to a lower path.
		return undefined;
	}
	const below = gameMap().getPathNavigator(
		{ x: candidateX * 32, y: candidateY * 32, z: exitTile.z - FOOTPATH_SLOPE_HEIGHT },
		options,
	);
	if (!below) {
		return undefined;
	}
	if (below.current.slopeDirection !== oppositeDirection(outwardDirection)) {
		return undefined;
	}
	return { x: candidateX, y: candidateY, z: below.current.position.z };
};

// Checks candidate neighbour offsets in the supplied order and lets the
// engine's own height/slope rules decide whether a footpath exists at that
// exit level and faces the exit. Offsets must be cardinal.
export const exitToPathTile = function exitToPathTile(
	exitTile: CoordsXYZ,
	orderedOffsets: CoordsXY[],
	options: PathNavigationOptions = DEFAULT_PATH_OPTIONS,
): PathGraphNode | undefined {
	for (const offset of orderedOffsets) {
		const outward = directionForOffset(offset);
		if (0 <= outward) {
			const found = pathAtExitSide(exitTile, outward as Direction, options);
			if (found) {
				return found;
			}
		}
	}
	return undefined;
};

// Canonical ride-exit lookup shared by Needed counts and both assignment modes.
// An entrance/exit element's stored direction points FROM the adjacent path TO
// the exit, so the path tile is on the opposite side of the exit tile. Only
// that facing side is probed: a footpath on another side (e.g. an entry/queue
// path) is unrelated to this exit and must never be chosen as its front.
export const rideExitToPathTile = function rideExitToPathTile(
	exit: CoordsXYZD,
): PathGraphNode | undefined {
	if (undefined === DIRECTION_OFFSETS[exit.direction]) {
		return undefined;
	}
	const outward = oppositeDirection(exit.direction);
	return pathAtExitSide(
		{ x: Math.floor(exit.x / 32), y: Math.floor(exit.y / 32), z: exit.z },
		outward,
		DEFAULT_PATH_OPTIONS,
	);
};
