// The (very small) part of the OpenRCT2 `map` global that the scanning code
// actually needs. Going through this interface instead of the global keeps the
// tile-walking logic runnable outside the game, so it can be unit tested
// against a fake map.
export interface GameMap {
	readonly size: CoordsXY;
	readonly rides: Ride[];
	getTile(x: number, y: number): Tile;
	getAllEntities(type: "staff"): Staff[];
	getAllEntities(type: "duck"): Duck[];
	createEntity(type: "duck", initializer: CoordsXYZ): Duck | undefined;
	// Exposes the footpath network as a graph (OpenRCT2 >= 0.5.5). Returns
	// null when there is no footpath at the given position, matching the
	// real API's contract.
	getPathNavigator(position: CoordsXYZ, options?: PathNavigationOptions): PathNavigator | null;
}

const getAllEntities = function getAllEntities(type: "staff" | "duck"): Staff[] | Duck[] {
	if ("staff" === type) {
		return map.getAllEntities(type);
	}
	return map.getAllEntities(type);
};

// Delegates to the real global. Kept lazy: the global does not exist while the
// module is being evaluated in a test process.
const realGameMap: GameMap = {
	get size(): CoordsXY {
		return map.size;
	},
	get rides(): Ride[] {
		return map.rides;
	},
	getTile(x: number, y: number): Tile {
		return map.getTile(x, y);
	},
	getAllEntities: getAllEntities as GameMap["getAllEntities"],
	createEntity(type: "duck", initializer: CoordsXYZ): Duck | undefined {
		return map.createEntity(type, initializer) as Duck | undefined;
	},
	getPathNavigator(position: CoordsXYZ, options?: PathNavigationOptions): PathNavigator | null {
		return map.getPathNavigator(position, options);
	},
};

let current: GameMap = realGameMap;

export const gameMap = function gameMap(): GameMap {
	return current;
};

// Test seam only. Production code must never call this.
export const setGameMap = function setGameMap(replacement: GameMap): void {
	current = replacement;
};

export const resetGameMap = function resetGameMap(): void {
	current = realGameMap;
};

// --- Game context -------------------------------------------------------------
// The part of the OpenRCT2 `context` global the plugin uses: tick scheduling,
// game actions, event subscriptions and persisted settings. Routing these
// through an interface lets the batching and hire/fire flows run under test.
export interface GameContext {
	setTimeout(callback: () => void, delay: number): number;
	clearTimeout(handle: number): void;
	executeAction(action: string, args: object, callback: (result: GameActionResult) => void): void;
	subscribe(hook: "action.execute", callback: (event: GameActionEventArgs) => void): IDisposable;
	getSetting<T>(key: string, fallback: T): T;
	setSetting(key: string, value: unknown): void;
}

// Delegates to the real global. Every member is a method (not a captured
// reference) so the global is only touched when actually called, which keeps
// the module importable in a test process where no global exists.
const realGameContext: GameContext = {
	setTimeout(callback: () => void, delay: number): number {
		return context.setTimeout(callback, delay);
	},
	clearTimeout(handle: number): void {
		context.clearTimeout(handle);
	},
	executeAction(action: string, args: object, callback: (result: GameActionResult) => void): void {
		if ("undefined" !== typeof network && network.mode === "client") {
			callback({
				error: 1,
				errorTitle: "Staff Manager is unavailable on network clients",
				errorMessage: "Run Staff Manager in single-player or on the server.",
			});
			return;
		}
		context.executeAction(action, args, callback);
	},
	subscribe(hook: "action.execute", callback: (event: GameActionEventArgs) => void): IDisposable {
		return context.subscribe(hook, callback);
	},
	getSetting<T>(key: string, fallback: T): T {
		return context.sharedStorage.get(key, fallback);
	},
	setSetting(key: string, value: unknown): void {
		context.sharedStorage.set(key, value);
	},
};

let currentContext: GameContext = realGameContext;

export const gameContext = function gameContext(): GameContext {
	return currentContext;
};

// Test seam only. Production code must never call this.
export const setGameContext = function setGameContext(replacement: GameContext): void {
	currentContext = replacement;
};

export const resetGameContext = function resetGameContext(): void {
	currentContext = realGameContext;
};

// --- Object manager -----------------------------------------------------------
// Routes the bare `objectManager` global (see OpenRCT2's ObjectManager.d.ts)
// through the same replaceable seam as map/context, so the loaded-object
// lookups used by scan.ts (grass surface styles, waterable scenery) and
// staff.ts (entertainer costumes) are testable without the OpenRCT2 global.
export interface GameObjects {
	getAllObjects(type: "peep_animations" | "terrain_surface"): LoadedObject[];
	getObject(type: "small_scenery", index: number): SmallSceneryObject;
}

const realGameObjects: GameObjects = {
	getAllObjects(type: "peep_animations" | "terrain_surface"): LoadedObject[] {
		return objectManager.getAllObjects(type);
	},
	getObject(type: "small_scenery", index: number): SmallSceneryObject {
		return objectManager.getObject(type, index);
	},
};

let currentObjects: GameObjects = realGameObjects;

export const gameObjects = function gameObjects(): GameObjects {
	return currentObjects;
};

// Test seam only. Production code must never call this.
export const setGameObjects = function setGameObjects(replacement: GameObjects): void {
	currentObjects = replacement;
};

export const resetGameObjects = function resetGameObjects(): void {
	currentObjects = realGameObjects;
};
