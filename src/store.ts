import {
	DEFAULT_AUTO_ENABLED,
	DEFAULT_DUCKS_ENABLED,
	DEFAULT_ENTERTAINERS_ENABLED,
	DEFAULT_ENTERTAINERS_INCLUDE_QUEUE,
	DEFAULT_ENTERTAINERS_PER_AREA,
	DEFAULT_ENTERTAINERS_TILES_PER_STAFF,
	DEFAULT_GUARDS_ENABLED,
	DEFAULT_GUARDS_TILES_PER_STAFF,
	DEFAULT_HANDYMEN_ENABLED,
	DEFAULT_HANDYMEN_MOWER_TILES_PER_STAFF,
	DEFAULT_HANDYMEN_TILES_PER_STAFF,
	DEFAULT_MAXIMUM_DUCK_COUNT,
	DEFAULT_MECHANICS_ENABLED,
	DEFAULT_WATER_TILES_PER_DUCK,
} from "./config";
import { type Store, compute, store as flexStore } from "openrct2-flexui";
import { gameContext } from "./game";

// --- Raw scan-result stores -------------------------------------------------
// Raw tile/entity counts produced by the scan functions. Needed staff counts
// are derived from these via `compute`, so they automatically recompute
// whenever a scan re-runs or a "tiles per staff"-style spinner changes.
export const pathTilesCountStore = flexStore<number>(0);
export const queueTilesCountStore = flexStore<number>(0);
// Connected-component work sizes for path+queue and plain-path networks.
export const cleanupAreaSizesStore = flexStore<number[]>([]);
export const plainPathAreaSizesStore = flexStore<number[]>([]);
export const gardenTilesCountStore = flexStore<number>(0);
// Tile counts of each disconnected gardening area (connected component), so
// the needed-gardener count can guarantee at least one gardener per
// component instead of just dividing the grand total by tiles-per-staff
// (which could round down to fewer gardeners than there are components,
// leaving some areas with none).
export const gardenAreaSizesStore = flexStore<number[]>([]);
export const rideExitCountStore = flexStore<number>(0);
// Total number of tiles owned by the park (or under construction rights),
// shown in the top status line alongside path/queue/garden/ride-exit counts.
export const ownedTilesCountStore = flexStore<number>(0);
// Tiles with real park ownership and a non-zero surface water height.
export const ownedWaterTilesCountStore = flexStore<number>(0);
// Sizes of disconnected same-height water components ("lakes").
export const ownedWaterAreaSizesStore = flexStore<number[]>([]);

// --- User settings stores ---------------------------------------------------
export const handymenTilesPerStaffStore = flexStore<number>(DEFAULT_HANDYMEN_TILES_PER_STAFF);
export const handymenMowerTilesPerStaffStore = flexStore<number>(
	DEFAULT_HANDYMEN_MOWER_TILES_PER_STAFF,
);
export const guardsTilesPerStaffStore = flexStore<number>(DEFAULT_GUARDS_TILES_PER_STAFF);
export const entertainersTilesPerStaffStore = flexStore<number>(
	DEFAULT_ENTERTAINERS_TILES_PER_STAFF,
);
export const entertainersPerAreaStore = flexStore<number>(DEFAULT_ENTERTAINERS_PER_AREA);
export const entertainersIncludeQueueStore = flexStore<boolean>(DEFAULT_ENTERTAINERS_INCLUDE_QUEUE);
export const waterTilesPerDuckStore = flexStore<number>(DEFAULT_WATER_TILES_PER_DUCK);
export const maximumDuckCountStore = flexStore<number>(DEFAULT_MAXIMUM_DUCK_COUNT);

// Whether each staff type is enabled. When a staff type is disabled, it is
// treated as needing 0 staff, "Adjust staff count" and automatic reconciliation
// leave its existing staff untouched, and "Assign" skips it entirely. Its
// spinners/toggles/labels are also disabled in the UI.
export const handymenEnabledStore = flexStore<boolean>(DEFAULT_HANDYMEN_ENABLED);
export const guardsEnabledStore = flexStore<boolean>(DEFAULT_GUARDS_ENABLED);
export const entertainersEnabledStore = flexStore<boolean>(DEFAULT_ENTERTAINERS_ENABLED);
export const mechanicsEnabledStore = flexStore<boolean>(DEFAULT_MECHANICS_ENABLED);
export const ducksEnabledStore = flexStore<boolean>(DEFAULT_DUCKS_ENABLED);

// --- Hired / assigned stores -------------------------------------------------
export const handymenHiredStore = flexStore<number>(0);
export const handymenAssignedStore = flexStore<number>(0);
export const guardsHiredStore = flexStore<number>(0);
export const guardsAssignedStore = flexStore<number>(0);
export const entertainersHiredStore = flexStore<number>(0);
export const entertainersAssignedStore = flexStore<number>(0);
export const mechanicsHiredStore = flexStore<number>(0);
export const mechanicsAssignedStore = flexStore<number>(0);
export const ducksCountStore = flexStore<number>(0);

// --- UI state stores ---------------------------------------------------------
// Whether the tile counts have been calculated yet. Until this is true, all
// spinners and stat text within the staff group boxes are disabled.
export const tilesCalculatedStore = flexStore<boolean>(false);
export const scanInProgressStore = flexStore<boolean>(false);
export const staffControlsDisabledStore = compute(
	tilesCalculatedStore,
	function staffControlsDisabled(calculated) {
		return !calculated;
	},
);

// Text shown at the top of the window describing where the park entrance was
// found (only used when no entrance is found; otherwise the top row shows a
// table of individual tile counts bound directly to the stores below).
export const parkEntranceInfoStore = flexStore<string>("");

// Text shown in the status row during "Adjust and assign". Updated as each
// staff type's processing step runs, so the player can see which step is
// being done. Empty when idle.
export const statusTextStore = flexStore<string>("");

// Progress of the running "Adjust and assign" pass, as a fraction between 0
// and 1. Drives the progress bar drawn above the status row. Reset to 0 when
// a new pass starts and set to 1 once everything is done.
export const progressStore = flexStore<number>(0);

// Whether the "Adjust and assign" button has been executed at least once.
// The automatic-management toggle is enabled only until this has run, so the
// player can't start auto mode before they've done an initial manual pass.
export const hasRanAdjustAndAssignStore = flexStore<boolean>(false);

export const AUTO_STORAGE_KEY = "staffManager.autoEnabled.v1";

// Whether automatic adjust+assign is enabled, persisted per park through the
// game context adapter. Loaded at startup from the saved value.
const initialAutoEnabled = function initialAutoEnabled(): boolean {
	if ("undefined" !== typeof context) {
		try {
			return gameContext().getSetting(AUTO_STORAGE_KEY, DEFAULT_AUTO_ENABLED);
		} catch {
			return DEFAULT_AUTO_ENABLED;
		}
	}
	return DEFAULT_AUTO_ENABLED;
};
export const autoEnabledStore = flexStore<boolean>(initialAutoEnabled());

// Per-staff-type "disabled" stores for the spinners/toggles/labels within
// each staff group box: disabled whenever the general controls are disabled
// (tiles not yet calculated) OR the staff type's own "Enabled" toggle is off.
const controlsDisabledFor = function controlsDisabledFor(enabled: Store<boolean>): Store<boolean> {
	return compute(
		staffControlsDisabledStore,
		enabled,
		function controlsDisabledOrNotEnabled(controlsDisabled: boolean, isEnabled: boolean) {
			return controlsDisabled || !isEnabled;
		},
	);
};
export const handymenControlsDisabledStore = controlsDisabledFor(handymenEnabledStore);
export const guardsControlsDisabledStore = controlsDisabledFor(guardsEnabledStore);
export const entertainersControlsDisabledStore = controlsDisabledFor(entertainersEnabledStore);
export const mechanicsControlsDisabledStore = controlsDisabledFor(mechanicsEnabledStore);
export const ducksControlsDisabledStore = controlsDisabledFor(ducksEnabledStore);

// --- Needed staff computations ------------------------------------------------
export const computeNeeded = function computeNeeded(
	totalTiles: number,
	tilesPerStaff: number,
): number {
	if (0 >= tilesPerStaff || 0 >= totalTiles) {
		return 0;
	}
	return Math.ceil(totalTiles / tilesPerStaff);
};

// Rounding per component guarantees coverage of every disconnected pocket.
// The total fallback also keeps isolated callers/tests that only publish a raw
// tile count backwards-compatible.
export const computeNeededForAreas = function computeNeededForAreas(
	areaSizes: number[],
	totalTiles: number,
	tilesPerStaff: number,
): number {
	if (0 === areaSizes.length) {
		return computeNeeded(totalTiles, tilesPerStaff);
	}
	return areaSizes.reduce(function sumNeeded(sum, size) {
		return sum + computeNeeded(size, tilesPerStaff);
	}, 0);
};

// Allocates ducks by lake. Every lake gets one slot before any lake receives
// extras. If the global cap prevents full density coverage, extras are handed
// out one lake at a time in scan order; a cap below the lake count wins.
export const computeDuckTargetsForAreas = function computeDuckTargetsForAreas(
	areaSizes: number[],
	tilesPerDuck: number,
	maximumDucks: number,
): number[] {
	const desired = areaSizes.map(function desiredDucks(size) {
		return computeNeeded(size, tilesPerDuck);
	});
	const desiredTotal = desired.reduce(function sumDucks(sum, count) {
		return sum + count;
	}, 0);
	let remaining = Math.max(0, maximumDucks);
	if (desiredTotal <= remaining) {
		return desired;
	}
	const targets = desired.map(function noDucksAssigned() {
		return 0;
	});
	// Minimum coverage: one duck per non-empty lake while capacity remains.
	for (let i = 0; i < targets.length && 0 < remaining; i++) {
		if (0 < desired[i]) {
			targets[i] = 1;
			remaining--;
		}
	}
	// Fill the uncapped density targets without ever dropping a lake's minimum.
	while (0 < remaining) {
		let allocated = false;
		for (let i = 0; i < targets.length && 0 < remaining; i++) {
			if (targets[i] < desired[i]) {
				targets[i]++;
				remaining--;
				allocated = true;
			}
		}
		/* v8 ignore next -- Cap arithmetic guarantees progress whenever capacity remains. */
		if (!allocated) {
			break;
		}
	}
	return targets;
};

// Handymen are needed both to clean up the path/queue network (Cleanup) and
// to mow/water the park's garden tiles (Gardening). These are tracked as
// separate needed counts (used when hiring/firing specialised handymen) and
// summed for the single "Needed" row shown in the UI.
const handymenCleanupTilesStore = compute(
	pathTilesCountStore,
	queueTilesCountStore,
	function sumPathAndQueueTiles(path, queue) {
		return path + queue;
	},
);
const handymenCleanupBaseNeededStore = compute(
	handymenCleanupTilesStore,
	cleanupAreaSizesStore,
	handymenTilesPerStaffStore,
	function handymenCleanupBaseNeeded(tiles: number, areas: number[], tilesPerStaff: number) {
		return computeNeededForAreas(areas, tiles, tilesPerStaff);
	},
);
export const handymenCleanupNeededStore = compute(
	handymenCleanupBaseNeededStore,
	handymenEnabledStore,
	function handymenCleanupNeeded(needed: number, enabled: boolean) {
		return enabled ? needed : 0;
	},
);
export const handymenGardeningNeededStore = compute(
	gardenAreaSizesStore,
	handymenMowerTilesPerStaffStore,
	handymenEnabledStore,
	function handymenGardeningNeeded(
		areaSizes: number[],
		mowerTilesPerStaff: number,
		enabled: boolean,
	) {
		if (!enabled) {
			return 0;
		}
		// Sum of each area's own needed count, so every disconnected area
		// gets at least one gardener (as long as it has any tiles), rather
		// than allocating gardeners against the grand total tile count.
		return areaSizes.reduce(function sumNeededPerArea(sum, size) {
			return sum + computeNeeded(size, mowerTilesPerStaff);
		}, 0);
	},
);
export const handymenNeededStore = compute(
	handymenCleanupNeededStore,
	handymenGardeningNeededStore,
	function sumCleanupAndGardening(cleanup: number, gardening: number) {
		return cleanup + gardening;
	},
);

// Guards only patrol plain pathway tiles, not queue tiles.
const guardsBaseNeededStore = compute(
	pathTilesCountStore,
	plainPathAreaSizesStore,
	guardsTilesPerStaffStore,
	function guardsBaseNeeded(path: number, areas: number[], tilesPerStaff: number) {
		return computeNeededForAreas(areas, path, tilesPerStaff);
	},
);
export const guardsNeededStore = compute(
	guardsBaseNeededStore,
	guardsEnabledStore,
	function guardsNeeded(needed: number, enabled: boolean) {
		return enabled ? needed : 0;
	},
);

// Entertainers patrol path tiles (and queue tiles, if the "Queue" toggle is
// on), but multiple entertainers can be assigned to each patrol area.
const entertainersTilesStore = compute(
	pathTilesCountStore,
	queueTilesCountStore,
	entertainersIncludeQueueStore,
	function entertainersTiles(path: number, queue: number, includeQueue: boolean) {
		if (includeQueue) {
			return path + queue;
		}
		return path;
	},
);
const entertainersAreaSizesStore = compute(
	entertainersIncludeQueueStore,
	cleanupAreaSizesStore,
	plainPathAreaSizesStore,
	function selectEntertainerAreas(
		includeQueue: boolean,
		withQueues: number[],
		withoutQueues: number[],
	) {
		return includeQueue ? withQueues : withoutQueues;
	},
);
const entertainersAreaStaffNeededStore = compute(
	entertainersTilesStore,
	entertainersAreaSizesStore,
	entertainersTilesPerStaffStore,
	function entertainersAreaStaffNeeded(tiles: number, areas: number[], tilesPerStaff: number) {
		return computeNeededForAreas(areas, tiles, tilesPerStaff);
	},
);
const entertainersNeededBaseStore = compute(
	entertainersAreaStaffNeededStore,
	entertainersPerAreaStore,
	function entertainersNeededBase(perComponent: number, perArea: number) {
		return perComponent * Math.max(perArea, 0);
	},
);
export const entertainersNeededStore = compute(
	entertainersNeededBaseStore,
	entertainersEnabledStore,
	function entertainersNeeded(needed: number, enabled: boolean) {
		if (!enabled) {
			return 0;
		}
		return needed;
	},
);

// One mechanic is needed per ride exit in the park.
export const mechanicsNeededStore = compute(
	rideExitCountStore,
	mechanicsEnabledStore,
	function mechanicsNeeded(rideExits: number, enabled: boolean) {
		if (!enabled) {
			return 0;
		}
		return rideExits;
	},
);

// Ducks are allocated per lake, with one per lake before density extras.
// Existing ducks, including player-placed ones, count toward this target.
const ducksBaseNeededStore = compute(
	ownedWaterAreaSizesStore,
	waterTilesPerDuckStore,
	maximumDuckCountStore,
	function ducksBaseNeeded(areas: number[], tilesPerDuck: number, maximumDucks: number) {
		const target = computeDuckTargetsForAreas(areas, tilesPerDuck, maximumDucks).reduce(
			function sumTargets(sum, count) {
				return sum + count;
			},
			0,
		);
		return Math.min(Math.max(0, maximumDucks), target);
	},
);
export const ducksNeededStore = compute(
	ducksBaseNeededStore,
	ducksEnabledStore,
	function ducksNeeded(needed: number, enabled: boolean) {
		return enabled ? needed : 0;
	},
);

// The "Adjust and assign" button is intentionally never disabled: even when
// every Needed count already matches its Hired count, the player may still
// want to rebuild the patrol areas, so the action stays available at all times.
