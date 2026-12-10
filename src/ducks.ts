import {
	computeDuckTargetsForAreas,
	ducksCountStore,
	ducksEnabledStore,
	maximumDuckCountStore,
	tilesCalculatedStore,
	waterTilesPerDuckStore,
} from "./store";
import { lastWaterAreas, refreshOwnedWaterAreas, tileKey } from "./scan";
import { gameMap } from "./game";

const TILE_SIZE = 32;
const TILE_CENTRE = TILE_SIZE / 2;

export const refreshDuckCount = function refreshDuckCount(): void {
	ducksCountStore.set(gameMap().getAllEntities("duck").length);
};

const isNetworkClient = function isNetworkClient(): boolean {
	return "undefined" !== typeof network && network.mode === "client";
};

const oldestDucksFirst = function oldestDucksFirst(a: Duck, b: Duck): number {
	return (a.id ?? Number.MAX_SAFE_INTEGER) - (b.id ?? Number.MAX_SAFE_INTEGER);
};

const placementTile = function placementTile(
	area: CoordsXYZ[],
	populationIndex: number,
	target: number,
): CoordsXYZ {
	const tileIndex = Math.min(area.length - 1, Math.floor((populationIndex * area.length) / target));
	return area[tileIndex] as CoordsXYZ;
};

// Generic plugin creation does not call Duck::create(). Explicitly position every
// managed duck directly on water, then let it swim, take off and migrate naturally.
const placeDuck = function placeDuck(duck: Duck, tile: CoordsXYZ): void {
	duck.x = tile.x * TILE_SIZE + TILE_CENTRE;
	duck.y = tile.y * TILE_SIZE + TILE_CENTRE;
	duck.z = tile.z;
	duck.animation = "swim";
	duck.positionFrozen = false;
	duck.animationFrozen = false;
};

const createDuck = function createDuck(tile: CoordsXYZ): void {
	const duck = gameMap().createEntity("duck", {
		x: tile.x * TILE_SIZE + TILE_CENTRE,
		y: tile.y * TILE_SIZE + TILE_CENTRE,
		z: tile.z,
	});
	if (!duck) {
		throw new Error("Duck creation failed because the park's entity limit was reached.");
	}
	placeDuck(duck, tile);
};

// Reconciles every duck, including player-placed and already-flying ducks. Existing
// entities are retained per lake where possible, preserving IDs rather than needlessly
// deleting and recreating them; surplus or out-of-lake ducks are removed lowest-ID first.
export const reconcileDucks = function reconcileDucks(): void {
	refreshDuckCount();
	if (isNetworkClient() || !tilesCalculatedStore.get()) {
		return;
	}
	try {
		refreshOwnedWaterAreas();
		const targets = computeDuckTargetsForAreas(
			lastWaterAreas.map(function areaSize(area) {
				return area.length;
			}),
			waterTilesPerDuckStore.get(),
			maximumDuckCountStore.get(),
		);
		if (!ducksEnabledStore.get()) {
			targets.fill(0);
		}
		const areaByTile = new Map<string, number>();
		lastWaterAreas.forEach(function indexArea(area, index) {
			for (const tile of area) {
				areaByTile.set(tileKey(tile.x, tile.y), index);
			}
		});
		const retained = targets.map(function noRetainedDucks() {
			return 0;
		});
		const ducks = gameMap().getAllEntities("duck").toSorted(oldestDucksFirst);
		for (const duck of ducks) {
			const areaIndex = areaByTile.get(
				tileKey(Math.floor(duck.x / TILE_SIZE), Math.floor(duck.y / TILE_SIZE)),
			);
			if (areaIndex === undefined || retained[areaIndex] >= targets[areaIndex]) {
				duck.remove();
			} else {
				const tile = placementTile(
					lastWaterAreas[areaIndex],
					retained[areaIndex],
					targets[areaIndex],
				);
				placeDuck(duck, tile);
				retained[areaIndex]++;
			}
		}
		lastWaterAreas.forEach(function fillArea(area, areaIndex) {
			for (let i = retained[areaIndex]; i < targets[areaIndex]; i++) {
				createDuck(placementTile(area, i, targets[areaIndex]));
			}
		});
	} finally {
		refreshDuckCount();
	}
};
