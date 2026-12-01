import {
	BATCH_TICK_DELAY,
	adjustStaffCounts,
	assignStaff,
	isPluginStaffActionInFlight,
	resetTeleports,
} from "./staff";
import {
	autoEnabledStore,
	entertainersEnabledStore,
	entertainersIncludeQueueStore,
	entertainersPerAreaStore,
	entertainersTilesPerStaffStore,
	guardsEnabledStore,
	guardsTilesPerStaffStore,
	handymenEnabledStore,
	handymenMowerTilesPerStaffStore,
	handymenTilesPerStaffStore,
	mechanicsEnabledStore,
	statusTextStore,
} from "./store";
import {
	handleBoughtLandTile,
	handlePlacedPathTile,
	isAutoHireInFlight,
	resetAutoAreas,
} from "./staff-auto";
import {
	hasNonGhostFootpathElements,
	isQueueTile,
	resetScanResults,
	scanFootpathNetwork,
	worldToTile,
} from "./scan";
import { DEFAULT_AUTO_ENABLED } from "./config";
import { gameContext } from "./game";
import { reloadStaffSettings } from "./settings";
import { t } from "./i18n";

// The storage key backing the persisted auto flag.
const AUTO_STORAGE_KEY = "staffManager.autoEnabled.v1";
const DEBOUNCE_MS = 250;
const TILES_PER_TICK = 16;

interface PendingTile {
	x: number;
	y: number;
	kind: "path" | "queue" | "land";
}

// These edits can invalidate existing areas or reduce the desired staff count.
// They require a debounced full reconciliation rather than an incremental add.
const RECONCILE_ACTIONS = new Set<string>([
	"footpathremove",
	"footpathadditionplace",
	"footpathadditionremove",
	"bannerplace",
	"bannerremove",
	"landsetrights",
	"landlower",
	"landraise",
	"landsmooth",
	"surfacesetstyle",
	"smallsceneryplace",
	"smallsceneryremove",
	"waterlower",
	"waterraise",
	"rideentranceexitremove",
	"ridedemolish",
	"parkentranceplace",
	"parkentranceremove",
	"staffhire",
	"stafffire",
]);

let actionSubscription: IDisposable | undefined = undefined;
let mapChangeSubscription: IDisposable | undefined = undefined;
let settingsSubscribed = false;
let settingsUnsubscribes: (() => void)[] = [];
let pendingTimer: number | undefined = undefined;
let workTimer: number | undefined = undefined;
let pendingTiles: PendingTile[] = [];
const ghostPreviewTiles = new Map<string, number>();
let needsReconcile = false;
let isWorking = false;
let generation = 0;

const clearTimer = function clearTimer(handle: number | undefined): undefined {
	if (handle !== undefined) {
		gameContext().clearTimeout(handle);
	}
	return undefined;
};

const actionSucceeded = function actionSucceeded(e: GameActionEventArgs): boolean {
	return !e.result || e.result.error === undefined || e.result.error === 0;
};

const reportAutoError = function reportAutoError(error: unknown): void {
	statusTextStore.set(
		error instanceof Error
			? `${t("status.autoError")}: ${error.message}`
			: `${t("status.autoError")}: ${String(error)}`,
	);
};

// Deduplicates by x/y/kind while preserving the first occurrence's order.
const dedupeTiles = function dedupeTiles(tiles: PendingTile[]): PendingTile[] {
	const seen = new Set<string>();
	const result: PendingTile[] = [];
	for (const tile of tiles) {
		const key = `${tile.x}:${tile.y}:${tile.kind}`;
		if (!seen.has(key)) {
			seen.add(key);
			result.push(tile);
		}
	}
	return result;
};

const finishWork = function finishWork(workGeneration: number): void {
	if (workGeneration !== generation) {
		return;
	}
	workTimer = undefined;
	isWorking = false;
	if (needsReconcile || 0 < pendingTiles.length) {
		schedule();
	}
};

const runReconciliation = function runReconciliation(workGeneration: number): void {
	isWorking = true;
	pendingTiles = [];
	resetAutoAreas();
	statusTextStore.set(t("status.reconciling"));
	scanFootpathNetwork(function onScanComplete() {
		if (workGeneration !== generation) {
			return;
		}
		adjustStaffCounts(function onStaffAdjusted() {
			if (workGeneration !== generation) {
				return;
			}
			assignStaff(function onStaffAssigned() {
				resetAutoAreas();
				finishWork(workGeneration);
			});
		});
	});
};

const runTileBatch = function runTileBatch(tiles: PendingTile[], workGeneration: number): void {
	isWorking = true;
	let index = 0;
	let firstError: unknown = undefined;
	const step = function step(): void {
		if (workGeneration !== generation) {
			return;
		}
		const end = Math.min(tiles.length, index + TILES_PER_TICK);
		for (; index < end; index++) {
			try {
				const tile = tiles[index];
				if ("land" === tile.kind) {
					handleBoughtLandTile(tile.x, tile.y);
				} else {
					handlePlacedPathTile(tile.x, tile.y, "queue" === tile.kind);
				}
			} catch (error) {
				// Advance past the bad tile. Re-running it every tick would keep the
				// queue permanently busy and hide every subsequent map edit.
				firstError ??= error;
			}
		}
		if (index < tiles.length) {
			workTimer = gameContext().setTimeout(step, BATCH_TICK_DELAY);
		} else {
			if (firstError !== undefined) {
				reportAutoError(firstError);
			}
			finishWork(workGeneration);
		}
	};
	step();
};

const processPending = function processPending(): void {
	pendingTimer = undefined;
	if (isWorking) {
		return;
	}
	if (needsReconcile) {
		needsReconcile = false;
		runReconciliation(generation);
		return;
	}
	const tiles = dedupeTiles(pendingTiles);
	pendingTiles = [];
	if (0 < tiles.length) {
		runTileBatch(tiles, generation);
	}
};

const schedule = function schedule(): void {
	pendingTimer = clearTimer(pendingTimer);
	const scheduledGeneration = generation;
	pendingTimer = gameContext().setTimeout(function runPendingProcessing() {
		if (scheduledGeneration === generation) {
			processPending();
		}
	}, DEBOUNCE_MS);
};

export const setAutoEnabled = function setAutoEnabled(enabled: boolean): void {
	autoEnabledStore.set(enabled);
	gameContext().setSetting(AUTO_STORAGE_KEY, enabled);
	generation++;
	pendingTimer = clearTimer(pendingTimer);
	workTimer = clearTimer(workTimer);
	pendingTiles = [];
	ghostPreviewTiles.clear();
	needsReconcile = false;
	isWorking = false;
	resetAutoAreas();
	if (actionSubscription) {
		actionSubscription.dispose();
		actionSubscription = undefined;
	}
	if (enabled) {
		subscribeToSettings();
		actionSubscription = gameContext().subscribe("action.execute", onAction);
	}
};

const onAction = function onAction(e: GameActionEventArgs): void {
	if (!actionSucceeded(e)) {
		return;
	}
	// Ignore only this plugin's own staff actions. Player map edits must still be
	// queued while a previous batch is working; otherwise long drags lose hires.
	if (
		("staffhire" === e.action || "stafffire" === e.action) &&
		(isPluginStaffActionInFlight() || isAutoHireInFlight())
	) {
		return;
	}
	collectFromAction(e);
};

const requestReconciliation = function requestReconciliation(): void {
	needsReconcile = true;
	schedule();
};

const collectFromAction = function collectFromAction(e: GameActionEventArgs): void {
	const action = e.action;
	if ("footpathremove" === action) {
		const args = e.args as { x: number; y: number };
		const tile = worldToTile(args.x, args.y);
		const key = `${tile.x},${tile.y}`;
		const ghostTimestamp = ghostPreviewTiles.get(key);
		ghostPreviewTiles.delete(key);
		const elapsed = ghostTimestamp === undefined ? -1 : Date.now() - ghostTimestamp;
		if (0 <= elapsed && 1000 > elapsed) {
			return;
		}
		requestReconciliation();
		return;
	}
	if (RECONCILE_ACTIONS.has(action)) {
		requestReconciliation();
		return;
	}

	if ("footpathplace" === action) {
		const args = e.args as { x: number; y: number };
		const tile = worldToTile(args.x, args.y);
		queueTileIfPlacedPath(tile.x, tile.y);
		return;
	}

	if ("footpathlayoutplace" === action) {
		const args = e.args as { x: number; y: number };
		const centre = worldToTile(args.x, args.y);
		queueTileIfPlacedPath(centre.x, centre.y);
		return;
	}

	if ("landbuyrights" === action) {
		const args = e.args as { x1: number; y1: number; x2: number; y2: number; setting: number };
		// Only buying LAND (setting 0), not construction rights.
		if (0 !== args.setting) {
			return;
		}
		const bx1 = Math.floor(Math.min(args.x1, args.x2) / 32);
		const by1 = Math.floor(Math.min(args.y1, args.y2) / 32);
		const bx2 = Math.floor(Math.max(args.x1, args.x2) / 32);
		const by2 = Math.floor(Math.max(args.y1, args.y2) / 32);
		for (let x = bx1; x <= bx2; x++) {
			for (let y = by1; y <= by2; y++) {
				pendingTiles.push({ x: x, y: y, kind: "land" });
			}
		}
		schedule();
		return;
	}

	// An exit placed next to an existing path should get a mechanic.
	if ("rideentranceexitplace" === action) {
		const args = e.args as { x: number; y: number; isExit: boolean };
		if (args.isExit) {
			const tile = worldToTile(args.x, args.y);
			pendingTiles.push({ x: tile.x, y: tile.y, kind: "path" });
			schedule();
		}
	}
};

const queueTileIfPlacedPath = function queueTileIfPlacedPath(x: number, y: number): void {
	const key = `${x},${y}`;
	if (!hasNonGhostFootpathElements(x, y)) {
		ghostPreviewTiles.set(key, Date.now());
		return;
	}
	ghostPreviewTiles.delete(key);
	const kind: "queue" | "path" = isQueueTile(x, y) ? "queue" : "path";
	pendingTiles.push({ x: x, y: y, kind: kind });
	schedule();
};

const subscribeToSettings = function subscribeToSettings(): void {
	if (settingsSubscribed) {
		return;
	}
	settingsSubscribed = true;
	const stores: { subscribe(callback: () => void): () => void }[] = [
		entertainersEnabledStore,
		entertainersIncludeQueueStore,
		entertainersPerAreaStore,
		entertainersTilesPerStaffStore,
		guardsEnabledStore,
		guardsTilesPerStaffStore,
		handymenEnabledStore,
		handymenMowerTilesPerStaffStore,
		handymenTilesPerStaffStore,
		mechanicsEnabledStore,
	];
	for (const store of stores) {
		settingsUnsubscribes.push(
			store.subscribe(function onSettingChanged() {
				if (autoEnabledStore.get()) {
					resetAutoAreas();
					requestReconciliation();
				}
			}),
		);
	}
};

// Test seam only: dispose subscriptions tied to a fake context before replacing it.
export const resetAutoForTests = function resetAutoForTests(): void {
	mapChangeSubscription?.dispose();
	mapChangeSubscription = undefined;
	settingsSubscribed = false;
	for (const unsubscribe of settingsUnsubscribes) {
		unsubscribe();
	}
	settingsUnsubscribes = [];
};

const onMapChanged = function onMapChanged(): void {
	generation++;
	pendingTimer = clearTimer(pendingTimer);
	workTimer = clearTimer(workTimer);
	pendingTiles = [];
	needsReconcile = false;
	ghostPreviewTiles.clear();
	isWorking = false;
	resetAutoAreas();
	resetTeleports();
	resetScanResults();
	reloadStaffSettings();
	setAutoEnabled(gameContext().getSetting(AUTO_STORAGE_KEY, DEFAULT_AUTO_ENABLED));
	if (autoEnabledStore.get()) {
		requestReconciliation();
	} else {
		scanFootpathNetwork();
	}
};

export const initAuto = function initAuto(): void {
	if (mapChangeSubscription === undefined) {
		mapChangeSubscription = gameContext().subscribe("map.changed", onMapChanged);
	}
	subscribeToSettings();
	if (autoEnabledStore.get() && undefined === actionSubscription) {
		actionSubscription = gameContext().subscribe("action.execute", onAction);
	}
};
