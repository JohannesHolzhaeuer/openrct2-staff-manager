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

// Checks candidate neighbours in the supplied order and lets the engine's own
// height/slope rules decide whether a footpath exists at that exit level.
export const exitToPathTile = function exitToPathTile(
	exitTile: CoordsXYZ,
	orderedOffsets: CoordsXY[],
	options: PathNavigationOptions = DEFAULT_PATH_OPTIONS,
): PathGraphNode | undefined {
	for (const offset of orderedOffsets) {
		const candidateX = exitTile.x + offset.x;
		const candidateY = exitTile.y + offset.y;
		const navigator = gameMap().getPathNavigator(
			{ x: candidateX * 32, y: candidateY * 32, z: exitTile.z },
			options,
		);
		if (navigator) {
			return { x: candidateX, y: candidateY, z: navigator.current.position.z };
		}
	}
	return undefined;
};

const CARDINAL_OFFSETS: CoordsXY[] = [
	{ x: 0, y: -1 },
	{ x: 1, y: 0 },
	{ x: 0, y: 1 },
	{ x: -1, y: 0 },
];
const DIRECTION_OFFSETS: CoordsXY[] = [
	{ x: -1, y: 0 },
	{ x: 0, y: 1 },
	{ x: 1, y: 0 },
	{ x: 0, y: -1 },
];

// Canonical ride-exit lookup shared by Needed counts and both assignment modes.
export const rideExitToPathTile = function rideExitToPathTile(
	exit: CoordsXYZD,
): PathGraphNode | undefined {
	const preferred = DIRECTION_OFFSETS[exit.direction] ?? CARDINAL_OFFSETS[0];
	return exitToPathTile({ x: Math.floor(exit.x / 32), y: Math.floor(exit.y / 32), z: exit.z }, [
		preferred,
		...CARDINAL_OFFSETS.filter(function notPreferred(offset) {
			return offset.x !== preferred.x || offset.y !== preferred.y;
		}),
	]);
};
