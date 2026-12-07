import { ducksCountStore, ducksNeededStore } from "./store";
import { gameMap } from "./game";
import { lastOwnedWaterTiles } from "./scan";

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

// Evenly distributes the target population over all owned water, rather than
// clustering every new duck on the first scanned tiles.
const placementTile = function placementTile(populationIndex: number, target: number): CoordsXYZ {
	const tileIndex = Math.min(
		lastOwnedWaterTiles.length - 1,
		Math.floor((populationIndex * lastOwnedWaterTiles.length) / target),
	);
	return lastOwnedWaterTiles[tileIndex] as CoordsXYZ;
};

// Reconciles the park's entire duck population, including player-placed ducks.
// Surplus ducks are removed lowest-ID first; missing ducks are spawned at the
// centre of owned water tiles from the latest completed scan.
export const reconcileDucks = function reconcileDucks(): void {
	refreshDuckCount();
	if (isNetworkClient()) {
		return;
	}
	try {
		const ducks = gameMap().getAllEntities("duck");
		const target = ducksNeededStore.get();
		if (ducks.length > target) {
			const sorted = ducks.toSorted(oldestDucksFirst);
			const removalCount = ducks.length - target;
			for (let i = 0; i < removalCount; i++) {
				sorted[i].remove();
			}
		} else if (0 < lastOwnedWaterTiles.length) {
			for (let i = ducks.length; i < target; i++) {
				const tile = placementTile(i, target);
				const duck = gameMap().createEntity("duck", {
					x: tile.x * TILE_SIZE + TILE_CENTRE,
					y: tile.y * TILE_SIZE + TILE_CENTRE,
					z: tile.z,
				});
				if (!duck) {
					throw new Error("Duck creation failed because the park's entity limit was reached.");
				}
				// Generic plugin creation does not call Duck::create(). Explicitly set the
				// exposed state so reused entity slots do not keep stale flight/freeze data.
				duck.positionFrozen = false;
				duck.animationFrozen = false;
				duck.animation = "swim";
			}
		}
	} finally {
		refreshDuckCount();
	}
};
