import {
	cleanupAreaSizesStore,
	gardenAreaSizesStore,
	gardenTilesCountStore,
	ownedTilesCountStore,
	ownedWaterAreaSizesStore,
	ownedWaterTilesCountStore,
	parkEntranceInfoStore,
	pathTilesCountStore,
	plainPathAreaSizesStore,
	queueTilesCountStore,
	rideExitCountStore,
	scanInProgressStore,
	tilesCalculatedStore,
} from "./store";
import { gameContext, gameMap, gameObjects } from "./game";
import { getConnectedPaths, rideExitToPathTile } from "./paths/path-graph";
import { t } from "./i18n";

// A single visited path/queue tile: its tile coordinates plus the base height of
// the footpath element that was found on it.
export interface PathTileInfo {
	x: number;
	y: number;
	baseHeight: number;
	baseZ: number;
	isQueue: boolean;
	// True only for footpath (connector) tiles added to a gardening area so a
	// handyman can walk across them between grass work tiles. Connector tiles are
	// part of the patrol area but are NOT mowed/watered and do NOT count toward
	// gardener staffing. Undefined for cleanup/queue/regular garden work tiles.
	isConnector?: boolean;
	// Keys (see pathNodeKey) of the walkable nodes this tile's node is
	// actually walkable to. Plain x/y adjacency is NOT enough to decide
	// this: two neighbouring tiles can sit at completely different heights
	// (e.g. a path on a bridge crossing a path below, or two terraces
	// separated by a cliff), in which case staff cannot step from one to the
	// other. A single tile can even carry two stacked footpaths at different
	// heights that belong to unrelated networks (a bridge over a path); those
	// are separate walkable nodes, so a link is only valid to the neighbour
	// node that actually meets this node at the shared edge height.
	// Connectivity is therefore computed once, while the tiles are being
	// collected, and carried on the tile itself so that patrol areas built
	// later are guaranteed to be genuinely walkable in one piece.
	neighbourKeys: string[];
}

export const tileKey = function tileKey(x: number, y: number): string {
	return `${x},${y}`;
};

// A walkable footpath node is identified by its tile AND its height: a single
// tile can carry several stacked footpaths at different baseZ (e.g. a bridge
// crossing over a ground path), each of which is a separate, independently
// walkable network. Keying nodes by (x, y, baseZ) - rather than (x, y) - keeps
// those networks distinct, so the patrol areas built from them never "teleport"
// between, say, a bridge and the path directly beneath it (which a plain x/y
// key would merge into one unreachable area).
export const pathNodeKey = function pathNodeKey(x: number, y: number, baseZ: number): string {
	return `${x},${y},${baseZ}`;
};

// Cardinal neighbour offsets used to walk the footpath network tile by tile.
export const CARDINAL_NEIGHBOUR_OFFSETS: CoordsXY[] = [
	{ x: 0, y: -1 },
	{ x: 1, y: 0 },
	{ x: 0, y: 1 },
	{ x: -1, y: 0 },
];
// OpenRCT2 stores tile-element directions as 0=-X, 1=+Y, 2=+X, 3=-Y. This
// ordering does NOT match CARDINAL_NEIGHBOUR_OFFSETS, so a stored direction
// (e.g. a ride exit's facing direction) must be mapped through this table
// rather than used to index CARDINAL_NEIGHBOUR_OFFSETS directly.
export const DIRECTION_OFFSETS: CoordsXY[] = [
	{ x: -1, y: 0 },
	{ x: 0, y: 1 },
	{ x: 1, y: 0 },
	{ x: 0, y: -1 },
];

// --- Park entrance detection ---------------------------------------------------
// Builds the set of tile keys (in "x,y" tile-coordinate form) that are occupied
// by a real ride entrance or exit, so they can be excluded when looking for the
// park entrance. A park entrance can share a "ride" id with an unrelated ride,
// so ride ids on entrance tile elements cannot be used to tell them apart.
const getRideEntranceExitTileKeys = function getRideEntranceExitTileKeys(): Set<string> {
	const tileKeys = new Set<string>();
	const rides = gameMap().rides;
	for (const ride of rides) {
		const stations = ride.stations;
		for (const station of stations) {
			// Floor to tile coordinates so these keys match the integer-tile
			// keys used by findParkEntranceTiles/isValidStationExit. Using raw
			// "x / 32" would produce a fractional key (e.g. "5.5,3") for any
			// non-tile-aligned coordinate, which would never match and could
			// let a ride entrance/exit be misdetected as the park entrance.
			// Despite the API types showing them as always present, entrance/exit can
			// be null in practice (unused station slots), so guard before reading x/y.
			// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
			if (station.entrance) {
				tileKeys.add(
					`${Math.floor(station.entrance.x / 32)},${Math.floor(station.entrance.y / 32)}`,
				);
			}
			// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
			if (station.exit) {
				tileKeys.add(`${Math.floor(station.exit.x / 32)},${Math.floor(station.exit.y / 32)}`);
			}
		}
	}
	return tileKeys;
};

// Scans the whole map for "entrance" tile elements that are not a ride entrance
// or exit; the remaining entrance element(s) are the park entrance(s).
export const findParkEntranceTiles = function findParkEntranceTiles(): CoordsXY[] {
	const rideEntranceExitTileKeys = getRideEntranceExitTileKeys();
	const mapSize = gameMap().size;
	const parkEntranceTiles: CoordsXY[] = [];
	for (let x = 0; x < mapSize.x; x++) {
		for (let y = 0; y < mapSize.y; y++) {
			const tileKey = `${x},${y}`;
			if (!rideEntranceExitTileKeys.has(tileKey)) {
				const tile = gameMap().getTile(x, y);
				for (let e = 0; e < tile.numElements; e++) {
					const element = tile.getElement(e);
					// Any "entrance" tile element left after excluding ride entrance/exit
					// tiles (built from map.rides[*].stations[*].entrance/exit) must be a
					// park entrance. The element's "ride" id is not a reliable sentinel,
					// since a park entrance can share a ride id with an unrelated ride.
					// A park entrance spans 3 tiles (two side "legs" plus a middle tile);
					// only the middle tile (sequence 0) has the footpath that leads into
					// the park, so only that tile is reported/used as the entrance.
					if ("entrance" === element.type && 0 === element.sequence) {
						parkEntranceTiles.push({ x: x, y: y });
						// At most one park entrance element with sequence 0 can sit on a
						// tile, so the remaining elements cannot add anything.
						break;
					}
				}
			}
		}
	}
	return parkEntranceTiles;
};

// Finds the park entrance tile(s) and logs the result. Returns the tiles so
// callers (like the footpath scan) can reuse them without scanning twice.
export const findAndReportParkEntrance = function findAndReportParkEntrance(): CoordsXY[] {
	const parkEntranceTiles = findParkEntranceTiles();
	if (0 === parkEntranceTiles.length) {
		parkEntranceInfoStore.set(t("parkEntrance.notFound"));
		return parkEntranceTiles;
	}
	return parkEntranceTiles;
};

// --- Footpath network scan -------------------------------------------------
// A footpath element on a tile, reduced to what is needed to reason about
// whether staff can walk from it onto a neighbouring tile.
interface FootpathInfo {
	baseHeight: number;
	baseZ: number;
	isQueue: boolean;
	slopeDirection: number | null;
	isGhost: boolean;
}

// The vertical size (in baseZ units) a sloped footpath spans: a footpath
// slope always climbs exactly one height level, which is two baseHeight
// steps, i.e. 16 baseZ units.
const FOOTPATH_SLOPE_HEIGHT = 16;

// Lightweight, map-independent description of a footpath element used by the pure
// connectivity helpers below (footpathEdgeZ/footpathsConnect). Extracted from the
// full FootpathInfo so it can be unit-tested without any OpenRCT2 map access.
interface FootpathGeometry {
	baseZ: number;
	slopeDirection: number | null;
}

// Collects every footpath element on a tile that has already been fetched.
// Split out from findFootpathElements so callers that already hold a Tile
// don't pay for a second map.getTile plus a second pass over its elements.
const findFootpathElementsOnTile = function findFootpathElementsOnTile(tile: Tile): FootpathInfo[] {
	const result: FootpathInfo[] = [];
	for (let e = 0; e < tile.numElements; e++) {
		const element = tile.getElement(e);
		if ("footpath" === element.type) {
			const footpathElement = element;
			result.push({
				baseHeight: footpathElement.baseHeight,
				baseZ: footpathElement.baseZ,
				isQueue: footpathElement.isQueue,
				slopeDirection: footpathElement.slopeDirection,
				isGhost: footpathElement.isGhost,
			});
		}
	}
	return result;
};

// Collects every footpath element on a tile. A tile can carry more than one
// (e.g. a path on a bridge above another path), and they are at different
// heights, so they must be treated as separate walkable nodes.
const findFootpathElements = function findFootpathElements(x: number, y: number): FootpathInfo[] {
	if (0 > x || 0 > y || x >= gameMap().size.x || y >= gameMap().size.y) {
		return [];
	}
	return findFootpathElementsOnTile(gameMap().getTile(x, y));
};

// The footpath (from an already-fetched list for one tile) whose edge facing
// `fromDirection` sits at world height `edgeZ`, or undefined if none matches.
// This is the inverse of footpathEdgeZ: a walk crosses a shared edge at a known
// height, and a tile can carry several stacked footpaths at different heights,
// so this picks the specific footpath on the far tile that is actually being
// connected to. Keeping it pure over the supplied footpaths means the
// neighbour-node resolution in the footpath walk can be unit-tested without a
// live map.
export const findFootpathAtEdge = function findFootpathAtEdge(
	fromDirection: number,
	edgeZ: number,
	footpaths: FootpathGeometry[],
): FootpathGeometry | undefined {
	for (const footpath of footpaths) {
		if (footpathEdgeZ(footpath, fromDirection) === edgeZ) {
			return footpath;
		}
	}
	return undefined;
};

// The world height of a footpath at the edge facing the given direction
// (using OpenRCT2's 0=-X, 1=+Y, 2=+X, 3=-Y direction convention). A flat
// path is at baseZ all around; a sloped path is at baseZ on three edges and
// one level higher on the edge it slopes up towards.
export const footpathEdgeZ = function footpathEdgeZ(
	footpath: FootpathGeometry,
	direction: number,
	slopeHeight: number = FOOTPATH_SLOPE_HEIGHT,
): number {
	if (footpath.slopeDirection === direction) {
		return footpath.baseZ + slopeHeight;
	}
	return footpath.baseZ;
};

export const oppositeDirection = function oppositeDirection(direction: number): number {
	return (direction + 2) % 4;
};

// Whether staff can step from the given footpath onto a footpath on the
// neighbouring tile in the given direction: the two paths must meet at the
// same height on their shared edge. This is what makes a patrol area
// genuinely walkable - x/y adjacency alone would happily join a path on a
// bridge to the path passing underneath it.
export const footpathsConnect = function footpathsConnect(
	from: FootpathGeometry,
	to: FootpathGeometry,
	direction: number,
): boolean {
	return footpathEdgeZ(from, direction) === footpathEdgeZ(to, oppositeDirection(direction));
};

// The baseZ of every non-ghost footpath element on a tile, one entry per
// stacked level (a tile can carry a ground path and a bridge path above it,
// each at its own height).
export const footpathBaseZsAt = function footpathBaseZsAt(x: number, y: number): number[] {
	const result: number[] = [];
	for (const footpath of findFootpathElements(x, y)) {
		if (!footpath.isGhost && !result.includes(footpath.baseZ)) {
			result.push(footpath.baseZ);
		}
	}
	return result;
};

// Whether the footpath level `fromBaseZ` on tile (fromX, fromY) is genuinely
// walkable-adjacent to the footpath level `toBaseZ` on the neighbouring tile
// (toX, toY): the two paths must meet at the same height on their shared
// edge as reported by PathNavigator. Level-to-level, both ways: a tile can carry
// several stacked footpaths (a bridge over a ground path), and the ground
// level may well be adjacent at x/y while the bridge level above it is not -
// checking "any level on the to tile" would still glue the two height
// networks together. This is the connectivity primitive auto mode uses to
// decide whether a freshly placed tile level can join an existing patrol
// area, so a bridge level is never glued onto a ground-level area (or vice
// versa) just because the two happen to share an x/y tile.
export const pathLevelsConnect = function pathLevelsConnect(
	from: { x: number; y: number; baseZ: number },
	to: { x: number; y: number; baseZ: number },
): boolean {
	if (from.x === to.x && from.y === to.y) {
		return false;
	}
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	// A walkable neighbour differs by exactly one tile on exactly one axis;
	// anything else (diagonal, farther away) is not adjacent at all.
	const isCardinalX = -1 === dx || 1 === dx;
	const isCardinalY = -1 === dy || 1 === dy;
	if (isCardinalX === isCardinalY) {
		return false;
	}
	const fromFootpath = findFootpathElements(from.x, from.y).find(function isMatchingLevel(fp) {
		return !fp.isGhost && from.baseZ === fp.baseZ;
	});
	if (undefined === fromFootpath) {
		return false;
	}
	const toFootpath = findFootpathElements(to.x, to.y).find(function isMatchingLevel(fp) {
		return !fp.isGhost && to.baseZ === fp.baseZ;
	});
	if (undefined === toFootpath) {
		return false;
	}
	return getConnectedPaths({ x: from.x, y: from.y, z: from.baseZ }).some(
		function atToNode(connection) {
			return (
				Math.floor(connection.position.x / 32) === to.x &&
				Math.floor(connection.position.y / 32) === to.y &&
				connection.position.z === to.baseZ
			);
		},
	);
};

// Whether staff can walk between two neighbouring *land* tiles (used for gardening
// areas): their terrain heights must be close enough not to form an unclimbable step,
// and neither may be water. Shared by the manual garden-area scan and auto mode.
export const surfaceTilesConnect = function surfaceTilesConnect(
	from: CoordsXY,
	to: CoordsXY,
): boolean {
	return surfacesConnect(
		findSurfaceElement(gameMap().getTile(from.x, from.y)),
		findSurfaceElement(gameMap().getTile(to.x, to.y)),
	);
};

// Finds the surface element on a tile, if any.
const findSurfaceElement = function findSurfaceElement(tile: Tile): SurfaceElement | undefined {
	for (let e = 0; e < tile.numElements; e++) {
		const element = tile.getElement(e);
		if ("surface" === element.type) {
			return element;
		}
	}
	return undefined;
};

// The baseZ of a (possibly missing) surface element, or 0 if there is none.
const surfaceBaseZOr0 = function surfaceBaseZOr0(surface: SurfaceElement | undefined): number {
	if (surface) {
		return surface.baseZ;
	}
	return 0;
};

// The baseHeight of a (possibly missing) surface element, or 0 if there is none.
const surfaceBaseHeightOr0 = function surfaceBaseHeightOr0(
	surface: SurfaceElement | undefined,
): number {
	/* v8 ignore else -- owned component tiles always have a surface. */
	if (surface) {
		return surface.baseHeight;
	}
	/* v8 ignore next -- owned component tiles always have a surface. */
	return 0;
};

// The maximum difference in surface baseHeight between two neighbouring land
// tiles that staff can still walk across. A sloped tile spans exactly one
// height level, which is 2 baseHeight steps; anything steeper is a cliff.
const MAX_WALKABLE_HEIGHT_DIFFERENCE = 2;

// Whether staff can walk between two neighbouring land tiles, i.e. whether
// their terrain heights are close enough not to form an unclimbable step.
export const surfacesConnect = function surfacesConnect(
	from: { baseHeight: number; waterHeight: number } | undefined,
	to: { baseHeight: number; waterHeight: number } | undefined,
	maxDifference: number = MAX_WALKABLE_HEIGHT_DIFFERENCE,
): boolean {
	if (!from || !to || 0 !== from.waterHeight || 0 !== to.waterHeight) {
		return false;
	}
	return Math.abs(from.baseHeight - to.baseHeight) <= maxDifference;
};

// Fence bit for each cardinal direction, matching OpenRCT2's parkFences layout
// (bit set means the neighbour in that cardinal direction is in the park, so a fence
// on the shared edge blocks walking). Indexed to CARDINAL_NEIGHBOUR_OFFSETS order:
// [north(0,-1), east(1,0), south(0,1), west(-1,0)] -> [0x4, 0x2, 0x1, 0x8].
const FENCE_BIT_BY_DIRECTION = [0x4, 0x2, 0x1, 0x8];

// Whether a park fence on either surface bars walking across their shared edge.
// Check both surfaces because each carries the fence for its inward direction.
export const surfaceFenceBlocksWalking = function surfaceFenceBlocksWalking(
	from: CoordsXY,
	to: CoordsXY,
): boolean {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	let direction = -1;
	for (let d = 0; d < CARDINAL_NEIGHBOUR_OFFSETS.length; d++) {
		if (CARDINAL_NEIGHBOUR_OFFSETS[d].x === dx && CARDINAL_NEIGHBOUR_OFFSETS[d].y === dy) {
			direction = d;
			break;
		}
	}
	if (0 > direction) {
		return false;
	}
	const inverse = oppositeDirection(direction);
	const surfaceA = findSurfaceElement(gameMap().getTile(from.x, from.y));
	const surfaceB = findSurfaceElement(gameMap().getTile(to.x, to.y));
	if (surfaceA && 0 !== (surfaceA.parkFences & FENCE_BIT_BY_DIRECTION[direction])) {
		return true;
	}
	if (surfaceB && 0 !== (surfaceB.parkFences & FENCE_BIT_BY_DIRECTION[inverse])) {
		return true;
	}
	return false;
};

// Whether a surface tile is dry land rather than water. In OpenRCT2, water is
// not a separate tile/element type: it's stored as a waterHeight on the
// surface element itself, so a perfectly "grass"-styled surface can still be
// submerged. Handymen (mowing/watering) must never be sent onto such tiles -
// they can't stand on water - so this must be checked in addition to the
// surface style.
const isLandSurface = function isLandSurface(
	surface: SurfaceElement | undefined,
): surface is SurfaceElement {
	return 0 === surface?.waterHeight;
};

// Whether a tile is actually owned by the park. Deliberately excludes tiles
// that only have construction rights (no ownership): those don't belong to
// the park, so staff patrol areas (and gardening tiles) must not include
// them, even though the footpath on them may still be walkable.
const isParkOwnedTile = function isParkOwnedTile(x: number, y: number): boolean {
	const surface = findSurfaceElement(gameMap().getTile(x, y));
	if (!surface) {
		return false;
	}
	return surface.hasOwnership;
};

// How many height levels (~16 Z units each) a footpath must clear the ground surface
// below it to be considered a bridge/overpass rather than a ground-level path.
export const ELEVATED_FOOTPATH_LEVELS = 2;

// The pure version of the elevated-footpath check: a footpath is considered a bridge
// or overpass when its baseZ is at least ELEVATED_FOOTPATH_LEVELS height levels
// (~32 Z units) above the given ground surface baseZ. Extracted from the map-reading
// isElevatedFootpath so it can be unit-tested without OpenRCT2 access.
export const footpathIsElevated = function footpathIsElevated(
	footpathBaseZ: number,
	surfaceBaseZ: number,
): boolean {
	return footpathBaseZ >= surfaceBaseZ + ELEVATED_FOOTPATH_LEVELS * 16;
};

// Bridge eligibility is evaluated with the scan-local surface cache below.

// Starting from the park entrance, walks the connected footpath network in all
// directions (depth-first, so consecutive tiles in the resulting list stay
// physically close together) and separately collects plain path tiles and
// queue tiles, together with their coordinates and base height.
//
// The walk is height-aware: it only steps onto a neighbouring footpath whose
// shared edge is at the same height (taking path slopes into account), so
// paths that merely happen to be x/y neighbours at different heights (a
// bridge over a path, two terraces next to a cliff, a slope approached from
// its raised side) are correctly treated as *not* connected. Each collected
// tile records the tiles it is genuinely walkable to, so the patrol areas
// built from these tiles later are contiguous by construction.
const scanFootpathNetworkFromEntrance = function scanFootpathNetworkFromEntrance(
	entranceTiles: CoordsXY[],
	startOnTiles: boolean,
): {
	pathTiles: PathTileInfo[];
	queueTiles: PathTileInfo[];
	allTiles: PathTileInfo[];
	step: (limit: number) => boolean;
} {
	const pathTiles: PathTileInfo[] = [];
	const queueTiles: PathTileInfo[] = [];
	const allTiles: PathTileInfo[] = [];
	// Visited nodes are (tile, path height) pairs, not just tiles: a tile can
	// carry several stacked footpaths that are not connected to each other.
	const visited = new Set<string>();
	const tilesByKey = new Map<string, PathTileInfo>();
	// A tile is popped once per stacked footpath on it, and its footpaths are
	// also read for every connecting neighbour, so without this each tile's
	// elements would be re-scanned (one map.getTile per visit and per edge).
	// Cache the footpath list per tile for the duration of the walk instead.
	const footpathsByTile = new Map<string, FootpathInfo[]>();
	const getFootpaths = function getFootpaths(x: number, y: number): FootpathInfo[] {
		const cacheKey = tileKey(x, y);
		let cached = footpathsByTile.get(cacheKey);
		if (undefined === cached) {
			cached = findFootpathElements(x, y);
			footpathsByTile.set(cacheKey, cached);
		}
		return cached;
	};
	const surfacesByTile = new Map<string, SurfaceElement | undefined>();
	const ownedByTile = new Map<string, boolean>();
	const getSurface = function getSurface(x: number, y: number): SurfaceElement | undefined {
		const key = tileKey(x, y);
		if (!surfacesByTile.has(key)) {
			surfacesByTile.set(key, findSurfaceElement(gameMap().getTile(x, y)));
		}
		return surfacesByTile.get(key);
	};
	const isOwned = function isOwned(x: number, y: number): boolean {
		const key = tileKey(x, y);
		let owned = ownedByTile.get(key);
		if (owned === undefined) {
			owned = getSurface(x, y)?.hasOwnership === true;
			ownedByTile.set(key, owned);
		}
		return owned;
	};
	const isOwnedOrElevated = function isOwnedOrElevated(
		x: number,
		y: number,
		footpath: { baseZ: number },
	): boolean {
		if (isOwned(x, y)) {
			return true;
		}
		const surface = getSurface(x, y);
		return surface !== undefined && footpathIsElevated(footpath.baseZ, surface.baseZ);
	};
	// A step onto tile (x, y). Initial steps have no height constraint;
	// subsequent steps require the exact height reported by PathNavigator.
	interface PendingStep {
		x: number;
		y: number;
		targetBaseZ: number | undefined;
	}
	const stack: PendingStep[] = [];

	// Seed every entrance and every owned-path fallback tile. A shared visited
	// set keeps connected entrances cheap while still finding isolated networks.
	for (const entranceTile of entranceTiles) {
		if (startOnTiles) {
			stack.push({
				x: entranceTile.x,
				y: entranceTile.y,
				targetBaseZ: undefined,
			});
		} else {
			for (const offset of DIRECTION_OFFSETS) {
				stack.push({
					x: entranceTile.x + offset.x,
					y: entranceTile.y + offset.y,
					targetBaseZ: undefined,
				});
			}
		}
	}

	const step = function step(limit: number): boolean {
		let processed = 0;
		while (processed < limit && 0 < stack.length) {
			processed++;
			const current = stack.pop() as PendingStep;

			if (
				0 <= current.x &&
				0 <= current.y &&
				current.x < gameMap().size.x &&
				current.y < gameMap().size.y
			) {
				// Tiles that are not owned by the park (or under construction rights
				// only), e.g. the public road/path leading up to the entrance from
				// outside the park, are not included in the resulting path/queue
				// tile lists (so patrol areas/mowing never extend onto land the
				// park doesn't own) - but if such a tile still has a footpath on it,
				// the walk passes *through* it to reach further tiles beyond, since
				// otherwise a single unowned path tile (e.g. the entrance's own
				// approach path, which sits right between the map edge and the
				// park's owned network) would incorrectly split the footpath
				// network into separate "disconnected" halves, causing patrol areas
				// built from them to leave a gap in the middle. Unowned non-path
				// tiles (e.g. surrounding land/water) are still dead ends, so the
				// walk doesn't spread across the whole map.
				const footpaths = getFootpaths(current.x, current.y);

				for (const footpath of footpaths) {
					// Only step onto this path if it actually meets the path we came
					// from at the same height.
					if (current.targetBaseZ === undefined || footpath.baseZ === current.targetBaseZ) {
						const nodeKey = pathNodeKey(current.x, current.y, footpath.baseZ);
						if (!visited.has(nodeKey)) {
							visited.add(nodeKey);

							const ownedOrElevated = isOwnedOrElevated(current.x, current.y, footpath);
							let info = tilesByKey.get(nodeKey);
							// tilesByKey is only written for nodes marked visited in this
							// same block (the visited check above), so info is always
							// undefined here and the second test can never fail.
							// v8 ignore next -- see above.
							if (ownedOrElevated && !info) {
								info = {
									x: current.x,
									y: current.y,
									baseHeight: footpath.baseHeight,
									baseZ: footpath.baseZ,
									isQueue: footpath.isQueue,
									neighbourKeys: [],
								};
								tilesByKey.set(nodeKey, info);
								if (footpath.isQueue) {
									queueTiles.push(info);
								} else {
									pathTiles.push(info);
								}
								allTiles.push(info);
							}

							const connectionsByTile = new Map<string, PathConnection[]>();
							for (const connection of getConnectedPaths({
								x: current.x,
								y: current.y,
								z: footpath.baseZ,
							})) {
								const key = tileKey(
									Math.floor(connection.position.x / 32),
									Math.floor(connection.position.y / 32),
								);
								const connections = connectionsByTile.get(key) ?? [];
								connections.push(connection);
								connectionsByTile.set(key, connections);
							}
							for (const offset of DIRECTION_OFFSETS) {
								const neighbour = { x: current.x + offset.x, y: current.y + offset.y };
								const connections = connectionsByTile.get(tileKey(neighbour.x, neighbour.y)) ?? [];
								for (const connection of connections) {
									const neighbourNodeKey = pathNodeKey(
										neighbour.x,
										neighbour.y,
										connection.position.z,
									);
									if (info !== undefined) {
										const neighbourFootpath = getFootpaths(neighbour.x, neighbour.y).find(
											function atConnectionLevel(fp) {
												return fp.baseZ === connection.position.z;
											},
										);
										if (
											neighbourFootpath !== undefined &&
											isOwnedOrElevated(neighbour.x, neighbour.y, neighbourFootpath) &&
											!info.neighbourKeys.includes(neighbourNodeKey)
										) {
											info.neighbourKeys.push(neighbourNodeKey);
										}
									}
									stack.push({
										x: neighbour.x,
										y: neighbour.y,
										targetBaseZ: connection.position.z,
									});
								}
							}
						}
					}
				}
			}
		}
		return 0 === stack.length;
	};

	return { pathTiles: pathTiles, queueTiles: queueTiles, allTiles: allTiles, step: step };
};

// --- Gardening tile scan --------------------------------------------------------
// Whether a tile has a footpath element on it. Tiles covered by a footpath are
// not gardening tiles: guests/staff can't walk on grass/scenery hidden
// underneath a path.
const hasFootpathElement = function hasFootpathElement(tile: Tile): boolean {
	for (let e = 0; e < tile.numElements; e++) {
		if ("footpath" === tile.getElement(e).type) {
			return true;
		}
	}
	return false;
};

// Whether a tile carries an element that physically blocks a walking person at
// the surface's standing height, so staff can't stand on the tile to mow/water
// it. A shop/facility (large scenery), ride entrance/exit (entrance), or
// embedded ride track blocks only when it is actually *on* the ground the
// gardener stands on (its baseZ is at or just above the surface baseZ) - an
// element clearly elevated above the grass (e.g. a track on a bridge/crest or a
// raised shop on columns) leaves the grass underneath reachable and must NOT be
// treated as a blocker. Small scenery (flowers/gardens) and walls/banners are
// never blockers - flowers are the very thing being watered, and walls/banners
// don't prevent standing on the tile.
const hasBlockingElement = function hasBlockingElement(tile: Tile, surfaceBaseZ: number): boolean {
	for (let e = 0; e < tile.numElements; e++) {
		const element = tile.getElement(e);
		const type = element.type;
		if ("large_scenery" === type || "entrance" === type || "track" === type) {
			// Only block when the element occupies the gardener's standing column:
			// its base is no higher than one height level (~16 Z) above the surface.
			if (element.baseZ <= surfaceBaseZ + 16) {
				return true;
			}
		}
	}
	return false;
};

// The small scenery object flag bit that marks an item as "can be watered"
// (SMALL_SCENERY_FLAG_CAN_BE_WATERED in the OpenRCT2 source, SmallSceneryEntry.h).
// Only scenery objects with this flag set (e.g. flowers/gardens) need
// watering by handymen; trees, benches, lamps, etc. do not.
const SMALL_SCENERY_FLAG_CAN_BE_WATERED = 1 << 5;

// Small scenery placed directly on the ground (e.g. flowers, gardens) is what
// handymen water. Not every small scenery item needs watering (e.g. trees,
// lamps, benches don't), so the scenery object's flags are checked for the
// "can be watered" bit.
const hasWaterableSceneryElement = function hasWaterableSceneryElement(tile: Tile): boolean {
	for (let e = 0; e < tile.numElements; e++) {
		const element = tile.getElement(e);
		if ("small_scenery" === element.type) {
			const sceneryElement = element;
			const sceneryObject = gameObjects().getObject("small_scenery", sceneryElement.object);
			if (0 !== (sceneryObject.flags & SMALL_SCENERY_FLAG_CAN_BE_WATERED)) {
				return true;
			}
		}
	}
	return false;
};

// Finds all loaded terrain_surface object indices that are grass-family
// surfaces (e.g. "grass", "grass_clumps"), as opposed to sand, dirt, rock,
// ice, martian, chequerboard, etc. Only grass can actually grow, so a
// tile's grassLength is meaningless (and shouldn't count as mowable) unless
// its surface style is one of these.
const findGrassSurfaceStyleIndices = function findGrassSurfaceStyleIndices(): Set<number> {
	const surfaceObjects = gameObjects().getAllObjects("terrain_surface");
	const result = new Set<number>();
	for (const surfaceObject of surfaceObjects) {
		const identifier = surfaceObject.identifier.toLowerCase();
		if (identifier.includes("grass")) {
			result.add(surfaceObject.index);
		}
	}
	return result;
};

// Scans every tile owned by the park (or under construction rights) and counts
// how many are "garden tiles": tiles that either have mowable grass or
// waterable scenery on them (a tile with both still only counts once). Tiles
// under a footpath are skipped entirely, since staff can't mow/water grass or
// scenery hidden under a path. Also groups the garden tiles into connected
// components (4-directionally adjacent tiles), in graph traversal order,
// so groups of tiles that are physically next to each other stay together;
// this is used by Assign to build spatially local gardening patrol areas.
// Mutable state carried across the chunked gardening sweep (see
// scanGardeningColumn). Kept in one object so the sweep can be paused between
// game ticks and resumed exactly where it left off.
interface GardeningSweepState {
	gardenTiles: number;
	ownedTiles: number;
	ownedWaterTiles: CoordsXYZ[];
	isGardenTile: Set<string>;
	// Owned plain (non-queue, non-ghost) footpath levels on each connector tile,
	// so a gardener can walk across a path between garden work tiles only when
	// the path actually meets the adjacent terrain/other path at that height.
	connectorPathsByKey: Map<string, FootpathGeometry[]>;
	surfacesByKey: Map<string, SurfaceElement | undefined>;
	grassStyleIndices: Set<number>;
}

const newGardeningSweepState = function newGardeningSweepState(): GardeningSweepState {
	return {
		gardenTiles: 0,
		ownedTiles: 0,
		ownedWaterTiles: [],
		isGardenTile: new Set<string>(),
		connectorPathsByKey: new Map<string, FootpathGeometry[]>(),
		surfacesByKey: new Map<string, SurfaceElement | undefined>(),
		grassStyleIndices: grassSurfaceStyleIndices(),
	};
};

// Classifies every owned tile in a single map column. Extracted from the old
// nested x/y loop so the sweep can be spread over several game ticks instead of
// scanning the whole map in one blocking pass.
const scanGardeningColumn = function scanGardeningColumn(
	x: number,
	state: GardeningSweepState,
): void {
	const mapSize = gameMap().size;
	for (let y = 0; y < mapSize.y; y++) {
		if (isParkOwnedTile(x, y)) {
			state.ownedTiles++;

			const tile = gameMap().getTile(x, y);
			const surface = findSurfaceElement(tile);
			const tileKeyStr = tileKey(x, y);
			state.surfacesByKey.set(tileKeyStr, surface);
			// The isParkOwnedTile branch above only passes for tiles that have a
			// surface element, so the surface re-read here is always defined.
			/* v8 ignore next */
			if (surface && 0 < surface.waterHeight) {
				// The scripting waterHeight getter already returns world-Z height.
				state.ownedWaterTiles.push({ x: x, y: y, z: surface.waterHeight });
			}
			if (!hasBlockingElement(tile, surfaceBaseZOr0(surface))) {
				const footpaths = findFootpathElementsOnTile(tile);
				if (0 < footpaths.length) {
					// An owned plain (non-queue, non-ghost) footpath tile may act as a
					// walkable connector between garden work tiles. Queue tiles are NOT
					// connectors - a queue has railing/fencing the gardener cannot step off
					// onto the adjacent grass - and ghost placements are not real paths.
					// Whether an actual path level meets the adjacent terrain is decided
					// height-aware while grouping.
					const plainPaths = footpaths.filter(function isPlainPath(fp) {
						return !fp.isQueue && !fp.isGhost;
					});
					if (0 < plainPaths.length) {
						state.connectorPathsByKey.set(
							tileKeyStr,
							plainPaths.map(function toGeometry(fp) {
								return { baseZ: fp.baseZ, slopeDirection: fp.slopeDirection };
							}),
						);
					}
				} else {
					// A tile is mowable only if its surface is a grass-family style
					// and isn't submerged under water (waterHeight === 0): a tile
					// can be "grass" styled and still have water on top of it, but
					// staff can't stand on water to mow/water it.
					// grassLength itself is not tested: it is always a valid number
					// for any surface, so the old ">= 0" check filtered nothing, and
					// only grass surfaces actually grow long grass that needs mowing.
					const isMowable =
						isLandSurface(surface) && state.grassStyleIndices.has(surface.surfaceStyle);
					const isWaterable = isLandSurface(surface) && hasWaterableSceneryElement(tile);
					if (isMowable || isWaterable) {
						state.gardenTiles++;
						state.isGardenTile.add(tileKeyStr);
					}
				}
			}
		}
	}
};

// OpenRCT2's minimum land/path height is one full height level above Z=0
// (kMinimumLandHeight = 2, kCoordsZStep = 8). Test fixtures (and flat-map
// snapshots) often use 0 as ground level, so clamp both terrain and path edge
// heights to the same baseline before comparing them.
const MIN_GARDEN_WALK_Z = 16;

// The world-Z height of a land surface's walking level: OpenRCT2 stores
// SurfaceElement.baseHeight in 8-unit steps (kCoordsZStep).
const surfaceWalkZ = function surfaceWalkZ(surface: SurfaceElement | undefined): number {
	return Math.max(surfaceBaseHeightOr0(surface) * 8, MIN_GARDEN_WALK_Z);
};

const pathEdgeWalkZ = function pathEdgeWalkZ(
	footpath: FootpathGeometry,
	direction: number,
): number {
	return Math.max(footpathEdgeZ(footpath, direction), MIN_GARDEN_WALK_Z);
};

interface GardenWalkState {
	x: number;
	y: number;
	// Index into connectorPathsByKey for the tile, or -1 for a garden work tile.
	pathIndex: number;
}

// Groups the classified garden tiles into connected components. Runs once, after
// the column sweep above has visited every owned tile.
const groupGardeningTiles = function groupGardeningTiles(state: GardeningSweepState): {
	gardenTiles: number;
	ownedTiles: number;
	areas: PathTileInfo[][];
	workCounts: number[];
} {
	const isGardenTile = state.isGardenTile;
	const connectorPathsByKey = state.connectorPathsByKey;
	// workCounts[i] = number of mowable/waterable tiles in areas[i]; path connectors
	// in an area don't count toward gardener staffing.
	const workCounts: number[] = [];
	const areas: PathTileInfo[][] = [];
	const visitedStates = new Set<string>();
	const stateKey = function stateKey(x: number, y: number, pathIndex: number): string {
		return -1 === pathIndex ? `g:${x},${y}` : `p:${x},${y}:${pathIndex}`;
	};
	isGardenTile.forEach(function visitGardenTile(key) {
		if (visitedStates.has(`g:${key}`)) {
			return;
		}
		const parts = key.split(",");
		const startX = parseInt(parts[0], 10);
		const startY = parseInt(parts[1], 10);
		const infoByTile = new Map<string, PathTileInfo>();
		const ensureInfo = function ensureInfo(tx: number, ty: number): PathTileInfo {
			const tileKeyStr = tileKey(tx, ty);
			let info = infoByTile.get(tileKeyStr);
			if (!info) {
				const surface = state.surfacesByKey.get(tileKeyStr);
				info = {
					x: tx,
					y: ty,
					baseHeight: surfaceBaseHeightOr0(surface),
					baseZ: surfaceBaseZOr0(surface),
					isQueue: false,
					isConnector: connectorPathsByKey.has(tileKeyStr),
					neighbourKeys: [],
				};
				infoByTile.set(tileKeyStr, info);
			}
			return info;
		};
		const linkTiles = function linkTiles(from: CoordsXY, to: CoordsXY): void {
			const fromInfo = ensureInfo(from.x, from.y);
			const toInfo = ensureInfo(to.x, to.y);
			const fromNodeKey = pathNodeKey(from.x, from.y, fromInfo.baseZ);
			const toNodeKey = pathNodeKey(to.x, to.y, toInfo.baseZ);
			if (!fromInfo.neighbourKeys.includes(toNodeKey)) {
				fromInfo.neighbourKeys.push(toNodeKey);
			}
			if (!toInfo.neighbourKeys.includes(fromNodeKey)) {
				toInfo.neighbourKeys.push(fromNodeKey);
			}
		};
		const stack: GardenWalkState[] = [{ x: startX, y: startY, pathIndex: -1 }];
		visitedStates.add(stateKey(startX, startY, -1));
		const enqueue = function enqueue(x: number, y: number, pathIndex: number): void {
			const nextKey = stateKey(x, y, pathIndex);
			if (!visitedStates.has(nextKey)) {
				visitedStates.add(nextKey);
				stack.push({ x: x, y: y, pathIndex: pathIndex });
			}
		};
		while (0 < stack.length) {
			const current = stack.pop() as GardenWalkState;
			const currentCoords: CoordsXY = { x: current.x, y: current.y };
			const currentKey = tileKey(current.x, current.y);
			const currentSurface = state.surfacesByKey.get(currentKey);
			ensureInfo(current.x, current.y);
			const currentPath =
				-1 === current.pathIndex
					? undefined
					: (connectorPathsByKey.get(currentKey) as FootpathGeometry[])[current.pathIndex];
			for (const direction of DIRECTION_OFFSETS.keys()) {
				const offset = DIRECTION_OFFSETS[direction];
				const neighbour: CoordsXY = {
					x: current.x + offset.x,
					y: current.y + offset.y,
				};
				const neighbourKey = tileKey(neighbour.x, neighbour.y);
				const neighbourPaths = connectorPathsByKey.get(neighbourKey);
				if (neighbourPaths || isGardenTile.has(neighbourKey)) {
					const neighbourSurface = state.surfacesByKey.get(neighbourKey);
					// Two neighbouring land tiles only belong to the same area if staff
					// can actually walk between them: a difference of more than one
					// height level (2 baseHeight steps) is a cliff, and a park fence on
					// either side of the shared edge blocks walking.
					if (
						surfacesConnect(currentSurface, neighbourSurface) &&
						!surfaceFenceBlocksWalking(currentCoords, neighbour)
					) {
						if (undefined === currentPath) {
							// Leaving a garden work tile: either walk onto a neighbouring
							// garden tile, or onto a plain footpath level whose edge on this
							// shared side meets the grass height.
							if (neighbourPaths) {
								const terrainZ = surfaceWalkZ(currentSurface);
								for (let j = 0; j < neighbourPaths.length; j++) {
									if (pathEdgeWalkZ(neighbourPaths[j], oppositeDirection(direction)) === terrainZ) {
										linkTiles(currentCoords, neighbour);
										enqueue(neighbour.x, neighbour.y, j);
									}
								}
							} else {
								linkTiles(currentCoords, neighbour);
								enqueue(neighbour.x, neighbour.y, -1);
							}
						} else if (neighbourPaths) {
							// Crossing between connector paths: the two path levels must meet
							// at the same height on their shared edge.
							for (let j = 0; j < neighbourPaths.length; j++) {
								if (
									pathEdgeWalkZ(currentPath, direction) ===
									pathEdgeWalkZ(neighbourPaths[j], oppositeDirection(direction))
								) {
									linkTiles(currentCoords, neighbour);
									enqueue(neighbour.x, neighbour.y, j);
								}
							}
						} else if (pathEdgeWalkZ(currentPath, direction) === surfaceWalkZ(neighbourSurface)) {
							// Leaving a connector path onto neighbouring garden terrain at
							// the height of the path's edge facing that terrain.
							linkTiles(currentCoords, neighbour);
							enqueue(neighbour.x, neighbour.y, -1);
						}
					}
				}
			}
		}
		const component = [...infoByTile.values()];
		let workTileCount = 0;
		for (const info of component) {
			if (!info.isConnector) {
				workTileCount++;
			}
		}
		areas.push(component);
		workCounts.push(workTileCount);
	});

	return {
		gardenTiles: state.gardenTiles,
		ownedTiles: state.ownedTiles,
		areas: areas,
		workCounts: workCounts,
	};
};

// --- Ride exit counting -------------------------------------------------------
// Whether a station's exit coordinate is a real, in-use exit rather than an
// unused station slot's sentinel value. OpenRCT2 always populates
// RideStation.exit/entrance (they're never actually null despite existing
// checks against falsy values), so unused slots must instead be detected by
// their coordinates falling outside the map bounds.
export const isValidStationExit = function isValidStationExit(
	exit: CoordsXYZD | null | undefined,
): exit is CoordsXYZD {
	if (!exit) {
		return false;
	}
	const tileX = Math.floor(exit.x / 32);
	const tileY = Math.floor(exit.y / 32);
	return 0 <= tileX && 0 <= tileY && tileX < gameMap().size.x && tileY < gameMap().size.y;
};

// Counts only ride exits with a connected front path; one mechanic is needed
// per such exit. Only actual rides count - shops/stalls and facilities (e.g. a
// T-shirt shop) are excluded via their classification, since mechanics
// service ride vehicles/track, not shops. Unused station slots (a ride's
// "stations" array can be longer than its actual station count) report an
// exit at a sentinel/out-of-bounds coordinate rather than null, so those are
// filtered out by checking the resulting tile is within the map.
export const countRideExits = function countRideExits(): number {
	const rides = gameMap().rides;
	let count = 0;
	for (const ride of rides) {
		if ("ride" === ride.classification) {
			const stations = ride.stations;
			for (const station of stations) {
				if (isValidStationExit(station.exit) && rideExitToPathTile(station.exit) !== undefined) {
					count++;
				}
			}
		}
	}
	return count;
};

export const pathWorkTileCount = function pathWorkTileCount(tiles: PathTileInfo[]): number {
	return new Set(
		tiles.map(function workTileKey(tile) {
			return tileKey(tile.x, tile.y);
		}),
	).size;
};

// Groups connected walkable components, optionally excluding queue nodes. Each
// returned component keeps levels for connectivity; staffing uses distinct x/y tiles.
export const groupPathComponents = function groupPathComponents(
	tiles: PathTileInfo[],
	includeQueues: boolean,
): PathTileInfo[][] {
	const indexByKey = new Map<string, number>();
	for (let i = 0; i < tiles.length; i++) {
		if (includeQueues || !tiles[i].isQueue) {
			indexByKey.set(pathNodeKey(tiles[i].x, tiles[i].y, tiles[i].baseZ), i);
		}
	}
	const componentOf = new Map<number, number>();
	const components: PathTileInfo[][] = [];
	for (let i = 0; i < tiles.length; i++) {
		const key = pathNodeKey(tiles[i].x, tiles[i].y, tiles[i].baseZ);
		if (indexByKey.has(key) && !componentOf.has(i)) {
			const id = components.length;
			const component: PathTileInfo[] = [];
			const stack = [i];
			componentOf.set(i, id);
			while (0 < stack.length) {
				const current = stack.pop() as number;
				component.push(tiles[current]);
				for (const neighbourKey of tiles[current].neighbourKeys) {
					const neighbour = indexByKey.get(neighbourKey);
					if (neighbour !== undefined && !componentOf.has(neighbour)) {
						componentOf.set(neighbour, id);
						stack.push(neighbour);
					}
				}
			}
			components.push(component);
		}
	}
	return components;
};

// Returns connected-component work sizes, optionally excluding queue nodes.
export const pathComponentWorkCounts = function pathComponentWorkCounts(
	tiles: PathTileInfo[],
	includeQueues: boolean,
): number[] {
	return groupPathComponents(tiles, includeQueues).map(pathWorkTileCount);
};

// Groups owned water into disconnected same-height lakes. Water beneath a bridge
// still belongs to its lake; differing water levels are distinct components.
export const groupOwnedWaterTiles = function groupOwnedWaterTiles(
	tiles: CoordsXYZ[],
): CoordsXYZ[][] {
	const byKey = new Map<string, CoordsXYZ>();
	for (const tile of tiles) {
		byKey.set(tileKey(tile.x, tile.y), tile);
	}
	const visited = new Set<string>();
	const areas: CoordsXYZ[][] = [];
	const visitLake = function visitLake(start: CoordsXYZ): void {
		const area: CoordsXYZ[] = [];
		const stack = [start];
		visited.add(tileKey(start.x, start.y));
		while (0 < stack.length) {
			const current = stack.pop() as CoordsXYZ;
			area.push(current);
			for (const offset of CARDINAL_NEIGHBOUR_OFFSETS) {
				const neighbour = byKey.get(tileKey(current.x + offset.x, current.y + offset.y));
				if (neighbour && neighbour.z === current.z) {
					const neighbourKey = tileKey(neighbour.x, neighbour.y);
					if (!visited.has(neighbourKey)) {
						visited.add(neighbourKey);
						stack.push(neighbour);
					}
				}
			}
		}
		areas.push(area);
	};
	for (const start of tiles) {
		if (!visited.has(tileKey(start.x, start.y))) {
			visitLake(start);
		}
	}
	return areas;
};

// --- Cached scan results (for Assign) ---------------------------------------------
// The most recent footpath/queue tiles (in graph traversal order, so slicing
// them into consecutive chunks keeps each chunk spatially local) and garden
// tile connected components, kept around so the Assign button can build
// patrol areas without re-scanning the map.
export let lastAllPathTiles: PathTileInfo[] = [];
export let lastGardenAreas: PathTileInfo[][] = [];
// Owned water surfaces from the latest scan, with tile coordinates and water Z.
export let lastOwnedWaterTiles: CoordsXYZ[] = [];
export let lastWaterAreas: CoordsXYZ[][] = [];
let ownedWaterAreasDirty = true;

export const refreshOwnedWaterAreas = function refreshOwnedWaterAreas(): void {
	if (!ownedWaterAreasDirty) {
		return;
	}
	lastWaterAreas = groupOwnedWaterTiles(lastOwnedWaterTiles);
	ownedWaterAreaSizesStore.set(
		lastWaterAreas.map(function areaSize(area) {
			return area.length;
		}),
	);
	ownedWaterAreasDirty = false;
};

// --- Walk-graph components (for incremental auto mode) -----------------------------
// Lazy connected-component table over the most recent scan's footpath network
// (lastAllPathTiles), keyed by path node key. The footpath walk itself is the
// only thing that knows which stacked footpath levels are genuinely connected
// (via ramps) and which are separate networks (a bridge over a path), so this
// is the authoritative source for "which height level does this patrol tile
// belong to" when auto mode seeds its areas from a member's (x/y-only)
// patrol area.
let componentCacheTiles: PathTileInfo[] | undefined = undefined;
let componentCache: Map<string, number> | undefined = undefined;

// The connected-component id of the given path node within the most recent
// scan's footpath network, or undefined if the node is not part of that
// network (no scan has run yet, or the tile/level no longer exists). The
// table is rebuilt whenever the scan's tile array is replaced, so lookups
// always match the freshest scan.
export const lastScanComponentOf = function lastScanComponentOf(
	nodeKey: string,
): number | undefined {
	const tiles = lastAllPathTiles;
	if (tiles !== componentCacheTiles) {
		const indexByKey = new Map<string, number>();
		for (let i = 0; i < tiles.length; i++) {
			indexByKey.set(pathNodeKey(tiles[i].x, tiles[i].y, tiles[i].baseZ), i);
		}
		const componentOf = Array.from({ length: tiles.length }, () => -1);
		const result = new Map<string, number>();
		for (let i = 0; i < tiles.length; i++) {
			if (-1 === componentOf[i]) {
				const id = result.size;
				componentOf[i] = id;
				const stack: number[] = [i];
				while (0 < stack.length) {
					const current = stack.pop() as number;
					result.set(pathNodeKey(tiles[current].x, tiles[current].y, tiles[current].baseZ), id);
					for (const neighbourKey of tiles[current].neighbourKeys) {
						const neighbourIndex = indexByKey.get(neighbourKey);
						// neighbourKeys only ever reference nodes the same walk added
						// to the tile list: an edge is only recorded for a neighbour
						// that is verified owned/elevated and is then visited, so
						// the lookup always resolves.
						/* v8 ignore next */
						if (neighbourIndex !== undefined && -1 === componentOf[neighbourIndex]) {
							componentOf[neighbourIndex] = id;
							stack.push(neighbourIndex);
						}
					}
				}
			}
		}
		componentCacheTiles = tiles;
		componentCache = result;
	}
	// componentCacheTiles and componentCache are always set together, so on the
	// cache-hit branch above the table is defined (the compiler can't see that).
	return componentCache?.get(nodeKey);
};

// --- Per-tile classification helpers (for incremental auto mode) ---------------------
// A single tile can carry a footpath (plain or queue) and garden/owned state.
// These helpers inspect just one tile so automatic mode can decide what to do with a
// freshly placed path/queue tile or a newly bought land tile, without a full scan.

// Test seam only: local plugins normally replace this cache on every full scan.
export const resetOwnedWaterTilesForTests = function resetOwnedWaterTilesForTests(): void {
	lastOwnedWaterTiles = [];
	lastWaterAreas = [];
	ownedWaterAreasDirty = true;
	ownedWaterTilesCountStore.set(0);
	ownedWaterAreaSizesStore.set([]);
};

// Reclassifies one tile after a land purchase without invalidating the rest of
// the last full scan. Other ownership/water changes use full reconciliation.
export const updateOwnedWaterTile = function updateOwnedWaterTile(x: number, y: number): void {
	const index = lastOwnedWaterTiles.findIndex(function atTile(tile) {
		return tile.x === x && tile.y === y;
	});
	const surface = findSurfaceElement(gameMap().getTile(x, y));
	if (surface?.hasOwnership && 0 < surface.waterHeight) {
		const waterTile = { x: x, y: y, z: surface.waterHeight };
		if (0 <= index) {
			lastOwnedWaterTiles[index] = waterTile;
		} else {
			lastOwnedWaterTiles.push(waterTile);
			lastOwnedWaterTiles.sort(function byMapOrder(a, b) {
				// Entries are deduplicated by (x, y) before the sort, so the second
				// operand only ever evaluates with a non-zero y difference and the
				// first only ever short-circuits on a truthy result.
				/* v8 ignore next */
				return a.x - b.x || a.y - b.y;
			});
		}
	} else if (0 <= index) {
		lastOwnedWaterTiles.splice(index, 1);
	}
	ownedWaterTilesCountStore.set(lastOwnedWaterTiles.length);
	ownedWaterAreasDirty = true;
};

// Whether the given tile has at least one footpath element that is not a ghost
// (hover/preview) placement. OpenRCT2 fires `action.execute` for ghost paths
// too (the tile is briefly added then removed as the cursor hovers), so a check
// that only filters on footpath presence would treat the hover preview as a real
// placement and needlessly hire/assign staff before the path is actually built.
export const hasNonGhostFootpathElements = function hasNonGhostFootpathElements(
	x: number,
	y: number,
): boolean {
	return findFootpathElements(x, y).some(function isNotGhost(fp) {
		return !fp.isGhost;
	});
};

// Whether the given tile has a plain (non-queue) footpath.
export const isPlainPathTile = function isPlainPathTile(x: number, y: number): boolean {
	return findFootpathElements(x, y).some(function isNonQueueFootpath(fp) {
		return !fp.isQueue;
	});
};

// Whether the given tile has a queue footpath.
export const isQueueTile = function isQueueTile(x: number, y: number): boolean {
	return findFootpathElements(x, y).some(function isQueueFootpath(fp) {
		return fp.isQueue;
	});
};

// Whether the given tile is a garden tile (mowable grass or waterable scenery on
// dry, owned land with no footpath covering it). Mirrors the logic of
// scanGardeningTiles for a single tile.
export const isGardenTile = function isGardenTile(x: number, y: number): boolean {
	if (!isParkOwnedTile(x, y)) {
		return false;
	}
	const tile = gameMap().getTile(x, y);
	const surface = findSurfaceElement(tile);
	if (hasFootpathElement(tile) || hasBlockingElement(tile, surfaceBaseZOr0(surface))) {
		return false;
	}
	const isMowable = isLandSurface(surface) && grassSurfaceStyleIndices().has(surface.surfaceStyle);
	const isWaterable = isLandSurface(surface) && hasWaterableSceneryElement(tile);
	return isMowable || isWaterable;
};

// The baseZ of the surface on a tile (the height a gardener stands on to mow/
// water), or 0 if there is no surface element. Used as a teleport height for
// gardening handymen (unlike footpathBaseZAt, which is 0 on grass-only tiles).
export const surfaceBaseZAt = function surfaceBaseZAt(x: number, y: number): number {
	const surface = findSurfaceElement(gameMap().getTile(x, y));
	return surfaceBaseZOr0(surface);
};

let cachedGrassSurfaceStyleIndices: Set<number> | undefined = undefined;

const grassSurfaceStyleIndices = function grassSurfaceStyleIndices(): Set<number> {
	cachedGrassSurfaceStyleIndices ??= findGrassSurfaceStyleIndices();
	return cachedGrassSurfaceStyleIndices;
};

// Drops the memoised grass surface-style lookup so the next scan re-reads it
// from the object manager. The installed surface objects can change between
// scans (e.g. loading a different park), and the cache was previously never
// invalidated, so a stale set could misclassify mowable tiles.
export const invalidateGrassSurfaceStyleCache = function invalidateGrassSurfaceStyleCache(): void {
	cachedGrassSurfaceStyleIndices = undefined;
};

// The world-to-tile coordinate of the tile containing the given world coordinate.
export const worldToTile = function worldToTile(x: number, y: number): CoordsXY {
	return { x: Math.floor(x / 32), y: Math.floor(y / 32) };
};

// How many map columns of the gardening sweep to classify per game tick. The
// sweep touches every owned tile, so on a large map doing it in one pass
// visibly froze the game while the window opened. Matches the chunking approach
// automatic mode already uses for bursts of placed tiles.
const COLUMNS_PER_TICK = 16;
const PATH_NODES_PER_TICK = 128;

// Delay between chunks. As with staff batching, zero re-enters in the same
// timer pass on some engine versions, so use one tick to guarantee a real yield.
const SCAN_TICK_DELAY = 1;

// Publishes a completed scan's results to the stores.
const publishScanResults = function publishScanResults(
	result: { pathTiles: PathTileInfo[]; queueTiles: PathTileInfo[]; allTiles: PathTileInfo[] },
	gardeningResult: {
		gardenTiles: number;
		ownedTiles: number;
		areas: PathTileInfo[][];
		workCounts: number[];
	},
	ownedWaterTiles: CoordsXYZ[],
): void {
	pathTilesCountStore.set(result.pathTiles.length);
	queueTilesCountStore.set(result.queueTiles.length);
	cleanupAreaSizesStore.set(pathComponentWorkCounts(result.allTiles, true));
	plainPathAreaSizesStore.set(pathComponentWorkCounts(result.allTiles, false));
	gardenTilesCountStore.set(gardeningResult.gardenTiles);
	gardenAreaSizesStore.set(gardeningResult.workCounts);
	rideExitCountStore.set(countRideExits());
	ownedTilesCountStore.set(gardeningResult.ownedTiles);
	ownedWaterTilesCountStore.set(ownedWaterTiles.length);

	lastAllPathTiles = result.allTiles;
	lastGardenAreas = gardeningResult.areas;
	lastOwnedWaterTiles = ownedWaterTiles;
	ownedWaterAreasDirty = true;
	refreshOwnedWaterAreas();

	tilesCalculatedStore.set(true);

	parkEntranceInfoStore.set("");
};

let activeScanGeneration = 0;

export const cancelScan = function cancelScan(): void {
	activeScanGeneration++;
	scanInProgressStore.set(false);
};

const findOwnedPathTiles = function findOwnedPathTiles(): CoordsXY[] {
	const result: CoordsXY[] = [];
	const size = gameMap().size;
	for (let x = 0; x < size.x; x++) {
		for (let y = 0; y < size.y; y++) {
			if (isParkOwnedTile(x, y) && 0 < findFootpathElements(x, y).length) {
				result.push({ x: x, y: y });
			}
		}
	}
	return result;
};

// Finds all entrances (or all owned path tiles as a no-entrance fallback), walks
// every resulting network, and scans the owned tiles for gardening work.
export const scanFootpathNetwork = function scanFootpathNetwork(
	onComplete?: (cancelled: boolean) => void,
): void {
	const scanGeneration = ++activeScanGeneration;
	const completeCancelled = function completeCancelled(): void {
		if (onComplete) {
			onComplete(true);
		}
	};
	scanInProgressStore.set(true);
	tilesCalculatedStore.set(false);
	invalidateGrassSurfaceStyleCache();
	const parkEntranceTiles = findParkEntranceTiles();
	const hasEntrance = 0 < parkEntranceTiles.length;
	const seeds = hasEntrance ? parkEntranceTiles : findOwnedPathTiles();
	const result = scanFootpathNetworkFromEntrance(seeds, !hasEntrance);

	const state = newGardeningSweepState();
	const mapSize = gameMap().size;
	let x = 0;

	const stepGardening = function stepGardening(): void {
		if (scanGeneration !== activeScanGeneration) {
			completeCancelled();
			return;
		}
		const end = Math.min(mapSize.x, x + COLUMNS_PER_TICK);
		for (; x < end; x++) {
			scanGardeningColumn(x, state);
		}
		if (x < mapSize.x) {
			gameContext().setTimeout(stepGardening, SCAN_TICK_DELAY);
			return;
		}
		publishScanResults(result, groupGardeningTiles(state), state.ownedWaterTiles);
		scanInProgressStore.set(false);
		if (!hasEntrance) {
			parkEntranceInfoStore.set(t("parkEntrance.notFound"));
		}
		if (onComplete) {
			onComplete(false);
		}
	};

	const stepPaths = function stepPaths(): void {
		if (scanGeneration !== activeScanGeneration) {
			completeCancelled();
			return;
		}
		if (result.step(PATH_NODES_PER_TICK)) {
			stepGardening();
		} else {
			gameContext().setTimeout(stepPaths, SCAN_TICK_DELAY);
		}
	};
	stepPaths();
};
