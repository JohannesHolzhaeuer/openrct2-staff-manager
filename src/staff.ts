import {
	type PathTileInfo,
	groupPathComponents,
	isValidStationExit,
	lastAllPathTiles,
	lastGardenAreas,
	pathNodeKey,
	pathWorkTileCount,
} from "./scan";
import {
	computeNeeded,
	entertainersAssignedStore,
	entertainersEnabledStore,
	entertainersHiredStore,
	entertainersIncludeQueueStore,
	entertainersNeededStore,
	entertainersPerAreaStore,
	entertainersTilesPerStaffStore,
	guardsAssignedStore,
	guardsEnabledStore,
	guardsHiredStore,
	guardsNeededStore,
	guardsTilesPerStaffStore,
	handymenAssignedStore,
	handymenCleanupNeededStore,
	handymenEnabledStore,
	handymenGardeningNeededStore,
	handymenHiredStore,
	handymenMowerTilesPerStaffStore,
	handymenTilesPerStaffStore,
	mechanicsAssignedStore,
	mechanicsEnabledStore,
	mechanicsHiredStore,
	mechanicsNeededStore,
	progressStore,
	statusTextStore,
} from "./store";
import { gameContext, gameMap, gameObjects } from "./game";
import { rideExitToPathTile } from "./paths/path-graph";
import { t } from "./i18n";

// --- Handyman orders bitmasks ------------------------------------------------
// Handyman "orders" bitmask values (see StaffHireArgs/StaffSetOrdersArgs):
// Sweeping = 1, Watering flowers = 2, Empty bins = 4, Mowing = 8.
const HANDYMAN_ORDER_SWEEPING = 1;
const HANDYMAN_ORDER_WATERING = 2;
const HANDYMAN_ORDER_EMPTY_BINS = 4;
const HANDYMAN_ORDER_MOWING = 8;
// Cleanup handymen empty bins and sweep litter.
export const HANDYMAN_ORDERS_CLEANUP = HANDYMAN_ORDER_SWEEPING | HANDYMAN_ORDER_EMPTY_BINS;
// Gardening handymen water flowers and mow lawns.
export const HANDYMAN_ORDERS_GARDENING = HANDYMAN_ORDER_WATERING | HANDYMAN_ORDER_MOWING;

// Mechanic "orders" bitmask values: Inspect rides = 1, Fix rides = 2.
export const MECHANIC_ORDERS_DEFAULT = 1 | 2;

// Staff type ids used by the "staffhire" game action.
export const STAFF_TYPE_ID_HANDYMAN = 0;
export const STAFF_TYPE_ID_MECHANIC = 1;
export const STAFF_TYPE_ID_SECURITY = 2;
export const STAFF_TYPE_ID_ENTERTAINER = 3;

export type HandymanPurpose = "cleanup" | "gardening";

// A handyman is considered a "gardening" handyman if any of their orders are
// watering/mowing, and a "cleanup" handyman otherwise (this also covers
// freshly hired handymen with no orders set yet).
export const classifyHandyman = function classifyHandyman(member: Handyman): HandymanPurpose {
	if (0 !== (member.orders & HANDYMAN_ORDERS_GARDENING)) {
		return "gardening";
	}
	return "cleanup";
};

export const getHandymenByPurpose = function getHandymenByPurpose(
	purpose: HandymanPurpose,
): Handyman[] {
	const staff = gameMap().getAllEntities("staff");
	const result: Handyman[] = [];
	for (const member of staff) {
		if ("handyman" === member.staffType && classifyHandyman(member) === purpose) {
			result.push(member);
		}
	}
	return result;
};

export const getStaffByType = function getStaffByType(staffType: StaffType): Staff[] {
	const staff = gameMap().getAllEntities("staff");
	const result: Staff[] = [];
	for (const member of staff) {
		if (member.staffType === staffType) {
			result.push(member);
		}
	}
	return result;
};

// A single queued hire/fire game action. Collected up-front by
// adjustStaffCounts and then dispatched a few per tick (see applyInBatches),
// because `context.executeAction` runs the action synchronously in
// single-player: issuing every hire/fire in one loop blocks the game loop for
// the entire batch (`staffhire` with autoPosition additionally searches the
// map for a spawn tile), which froze the game for seconds and prevented the
// status row from ever repainting.
type StaffAdjustTask =
	| { kind: "hire"; staffTypeId: number; orders: number }
	| { kind: "fire"; id: number };

// Collects the fire tasks for the given number of staff members, oldest first
// (lowest entity id first, since entity ids are assigned in creation order and
// are not reused while the entity is alive).
const collectFireOldestStaffTasks = function collectFireOldestStaffTasks(
	members: Staff[],
	countToFire: number,
): StaffAdjustTask[] {
	const tasks: StaffAdjustTask[] = [];
	const sorted = [...members].toSorted(function byEntityIdAscending(a, b) {
		return (a.id ?? 0) - (b.id ?? 0);
	});
	// -difference = current.length - needed and a needed count is never
	// negative, so countToFire can never exceed sorted.length: the second test
	// only ever fails together with the first.
	/* v8 ignore next */
	for (let i = 0; i < countToFire && i < sorted.length; i++) {
		const id = sorted[i].id;
		if (null !== id) {
			tasks.push({ kind: "fire", id: id });
		}
	}
	return tasks;
};

// Identifiers (or parts thereof) of peep_animations objects that represent
// entertainer costumes, as opposed to handyman/mechanic/security costumes.
// Mirrors the non-staff entries of the StaffCostume type.
const ENTERTAINER_COSTUME_IDENTIFIER_PARTS = [
	"panda",
	"tiger",
	"elephant",
	"roman",
	"gorilla",
	"snowman",
	"knight",
	"astronaut",
	"bandit",
	"sheriff",
	"pirate",
];

// Finds all loaded peep_animations object indices that are valid entertainer
// costumes (mirrors the non-staff entries of the StaffCostume type).
const findEntertainerCostumeIndices = function findEntertainerCostumeIndices(): number[] {
	const peepAnimationObjects = gameObjects().getAllObjects("peep_animations");
	const result: number[] = [];
	for (const peepAnimationObject of peepAnimationObjects) {
		const identifier = peepAnimationObject.identifier.toLowerCase();
		for (const costumePart of ENTERTAINER_COSTUME_IDENTIFIER_PARTS) {
			if (identifier.includes(costumePart)) {
				result.push(peepAnimationObject.index);
				break;
			}
		}
	}
	return result;
};

// Finds a loaded peep_animations object index that is a valid costume for the
// given staff type. Handymen/mechanics/security use costume index 0 (their
// default costume); entertainers must use one of the loaded entertainer
// costume objects (picked at random), since costume 0 is the handyman
// costume and is rejected by the game for entertainers. Returns -1 if no
// valid costume exists (only possible for entertainers when no entertainer
// costume objects are loaded), so the caller can skip the hire instead of
// issuing one with costume 0 that the game would silently reject.
const findCostumeIndexForStaffType = function findCostumeIndexForStaffType(
	staffTypeId: number,
): number {
	if (staffTypeId !== STAFF_TYPE_ID_ENTERTAINER) {
		return 0;
	}

	const entertainerCostumeIndices = findEntertainerCostumeIndices();
	if (0 === entertainerCostumeIndices.length) {
		return -1;
	}

	return entertainerCostumeIndices[Math.floor(Math.random() * entertainerCostumeIndices.length)];
};

// Collects hire tasks for the given number of new staff of the given type,
// applying the given orders bitmask (only relevant for handymen/mechanics).
// The costume is picked when the task is actually dispatched, so each hired
// staff member still gets its own randomly picked costume (entertainers).
const collectHireStaffTasks = function collectHireStaffTasks(
	staffTypeId: number,
	orders: number,
	countToHire: number,
): StaffAdjustTask[] {
	const tasks: StaffAdjustTask[] = [];
	for (let i = 0; i < countToHire; i++) {
		tasks.push({ kind: "hire", staffTypeId: staffTypeId, orders: orders });
	}
	return tasks;
};

let pluginStaffActionsInFlight = 0;

// Whether a staffhire/stafffire action event is expected to originate from this
// plugin. Auto reconciliation uses this to avoid reacting to its own actions.
export const isPluginStaffActionInFlight = function isPluginStaffActionInFlight(): boolean {
	return 0 < pluginStaffActionsInFlight;
};

const actionError = function actionError(error: unknown): GameActionResult {
	return {
		error: 1,
		errorTitle: "Staff Manager action failed",
		errorMessage: error instanceof Error ? error.message : String(error),
	};
};

// Executes a single queued hire/fire action. The result (including its error
// fields and, for hires, the new peep id) is preserved for the caller.
const runStaffAdjustTask = function runStaffAdjustTask(
	task: StaffAdjustTask,
	onActionComplete: (result: StaffHireNewActionResult) => void,
): void {
	if ("fire" === task.kind) {
		pluginStaffActionsInFlight++;
		let completed = false;
		const done = function done(result: GameActionResult): void {
			if (completed) {
				return;
			}
			completed = true;
			pluginStaffActionsInFlight--;
			onActionComplete(result);
		};
		try {
			gameContext().executeAction("stafffire", { id: task.id }, done);
		} catch (error) {
			done(actionError(error));
		}
		return;
	}

	const costumeIndex = findCostumeIndexForStaffType(task.staffTypeId);
	if (0 > costumeIndex) {
		onActionComplete({
			error: 1,
			errorTitle: "Cannot hire staff",
			errorMessage: "No valid costume is loaded for this staff type.",
		});
		return;
	}

	pluginStaffActionsInFlight++;
	let completed = false;
	const done = function done(result: StaffHireNewActionResult): void {
		if (completed) {
			return;
		}
		completed = true;
		pluginStaffActionsInFlight--;
		onActionComplete(result);
	};
	try {
		gameContext().executeAction(
			"staffhire",
			{
				autoPosition: true,
				staffType: task.staffTypeId,
				costumeIndex: costumeIndex,
				staffOrders: task.orders,
			},
			done,
		);
	} catch (error) {
		done(actionError(error));
	}
};

// Hires the given number of new staff of the given type, applying the given
// orders bitmask (only relevant for handymen/mechanics). Each hired staff
// member gets its own randomly picked costume (relevant for entertainers).
// The actions are dispatched a few per tick so hiring many staff at once
// doesn't block the game loop. Invokes onActionComplete once per action after
// its callback has fired, with the original action result.
export const hireStaff = function hireStaff(
	spec: { staffTypeId: number; orders: number; countToHire: number },
	onActionComplete: (result: StaffHireNewActionResult) => void,
): void {
	const tasks = collectHireStaffTasks(spec.staffTypeId, spec.orders, spec.countToHire);
	applyInBatches(
		tasks,
		function runAdjustTask(task) {
			runStaffAdjustTask(task, onActionComplete);
		},
		function noopOnComplete() {
			/* per-action callbacks already reported completion */
		},
	);
};

// Collects the hire/fire tasks needed to bring handymen of a specific purpose
// (cleanup/gardening) to the needed count, firing the oldest first when there
// is a surplus.
const ordersForPurpose = function ordersForPurpose(purpose: HandymanPurpose): number {
	if ("cleanup" === purpose) {
		return HANDYMAN_ORDERS_CLEANUP;
	}
	return HANDYMAN_ORDERS_GARDENING;
};

const collectHandymanTasks = function collectHandymanTasks(
	purpose: HandymanPurpose,
	needed: number,
): StaffAdjustTask[] {
	const current = getHandymenByPurpose(purpose);
	const difference = needed - current.length;
	if (0 < difference) {
		const orders = ordersForPurpose(purpose);
		return collectHireStaffTasks(STAFF_TYPE_ID_HANDYMAN, orders, difference);
	}
	if (0 > difference) {
		return collectFireOldestStaffTasks(current, -difference);
	}
	return [];
};

// Collects the hire/fire tasks needed to bring staff of a given type to the
// needed count, firing the oldest first when there is a surplus.
const collectStaffOfTypeTasks = function collectStaffOfTypeTasks(spec: {
	staffType: StaffType;
	staffTypeId: number;
	orders: number;
	needed: number;
}): StaffAdjustTask[] {
	const current = getStaffByType(spec.staffType);
	const difference = spec.needed - current.length;
	if (0 < difference) {
		return collectHireStaffTasks(spec.staffTypeId, spec.orders, difference);
	}
	if (0 > difference) {
		return collectFireOldestStaffTasks(current, -difference);
	}
	return [];
};

// Adjusts the number of hired staff of every type to match the currently
// calculated Needed counts: hires more if understaffed, fires the oldest
// staff first if overstaffed. The hire/fire game actions are dispatched a few
// per game tick (applyInBatches) instead of all at once, so the game keeps
// rendering/simulating and the status row stays responsive while a large
// number of staff is being adjusted. The Hired/Assigned/Difference stats are
// refreshed once all the queued hire/fire game actions have completed.
let staffAdjustmentErrors: string[] = [];

export const adjustStaffCounts = function adjustStaffCounts(onComplete?: () => void): void {
	staffAdjustmentErrors = [];
	// Snapshot the needed counts and collect every hire/fire action to run
	// before issuing any of them, so the task list isn't affected by staff
	// created/removed while it is being worked through. Disabled staff types
	// are not managed at all: leave their existing staff untouched rather than
	// treating Needed = 0 as a request to fire everyone.
	const tasks: StaffAdjustTask[] = [];
	if (handymenEnabledStore.get()) {
		// Reuse existing handymen for a changed cleanup/gardening split before
		// deciding that one purpose must be fired and the other newly hired.
		reassignHandymenOrders();
		tasks.push(
			...collectHandymanTasks("cleanup", handymenCleanupNeededStore.get()),
			...collectHandymanTasks("gardening", handymenGardeningNeededStore.get()),
		);
	}
	if (guardsEnabledStore.get()) {
		tasks.push(
			...collectStaffOfTypeTasks({
				staffType: "security",
				staffTypeId: STAFF_TYPE_ID_SECURITY,
				orders: 0,
				needed: guardsNeededStore.get(),
			}),
		);
	}
	if (entertainersEnabledStore.get()) {
		tasks.push(
			...collectStaffOfTypeTasks({
				staffType: "entertainer",
				staffTypeId: STAFF_TYPE_ID_ENTERTAINER,
				orders: 0,
				needed: entertainersNeededStore.get(),
			}),
		);
	}
	if (mechanicsEnabledStore.get()) {
		tasks.push(
			...collectStaffOfTypeTasks({
				staffType: "mechanic",
				staffTypeId: STAFF_TYPE_ID_MECHANIC,
				orders: MECHANIC_ORDERS_DEFAULT,
				needed: mechanicsNeededStore.get(),
			}),
		);
	}

	if (0 === tasks.length) {
		refreshHiredAndAssignedStaffCounts();
		setProgress(PROGRESS_ADJUST_DONE);
		if (onComplete) {
			onComplete();
		}
		return;
	}

	let pendingCount = tasks.length;
	let allDispatched = false;
	const finishIfDone: () => void = function finishIfDone() {
		if (allDispatched && 0 >= pendingCount) {
			refreshHiredAndAssignedStaffCounts();
			if (onComplete) {
				onComplete();
			}
		}
	};
	const onActionComplete = function onActionComplete(result: GameActionResult): void {
		if (result.error !== undefined && result.error !== 0) {
			staffAdjustmentErrors.push(
				result.errorMessage ?? result.errorTitle ?? `Staff action ${result.error} failed`,
			);
		}
		pendingCount--;
		finishIfDone();
	};

	setStatus(`${t("status.adjusting")} (0/${tasks.length.toString()})`);
	setProgress(0);
	applyInBatches(
		tasks,
		function runAdjustTaskWithStatus(task, index) {
			runStaffAdjustTask(task, onActionComplete);
			setStatus(`${t("status.adjusting")} (${(index + 1).toString()}/${tasks.length.toString()})`);
			setProgress(PROGRESS_ADJUST_DONE * ((index + 1) / tasks.length));
		},
		function onAllDispatched() {
			allDispatched = true;
			finishIfDone();
		},
	);
};

// --- Staff counting (Hired / Assigned) ---------------------------------------
// Counts the number of currently hired staff of a given type (e.g. handyman,
// security), and how many of those already have a non-empty patrol area
// (i.e. are already "assigned" to patrol a section of the park).
const countHiredStaff = function countHiredStaff(staffType: StaffType): number {
	const staff = gameMap().getAllEntities("staff");
	let count = 0;
	for (const member of staff) {
		if (member.staffType === staffType) {
			count++;
		}
	}
	return count;
};

const countAssignedStaff = function countAssignedStaff(staffType: StaffType): number {
	const staff = gameMap().getAllEntities("staff");
	let count = 0;
	for (const member of staff) {
		if (member.staffType === staffType && 0 < member.patrolArea.tiles.length) {
			count++;
		}
	}
	return count;
};

// Refreshes the Hired/Assigned stores for Handymen, Guards and Mechanics from
// the current, real-time staff roster. Unlike Needed (which depends on the
// potentially slow tile scan), this is cheap and can be refreshed whenever
// Calculate is pressed.
export const refreshHiredAndAssignedStaffCounts =
	function refreshHiredAndAssignedStaffCounts(): void {
		handymenHiredStore.set(countHiredStaff("handyman"));
		handymenAssignedStore.set(countAssignedStaff("handyman"));
		guardsHiredStore.set(countHiredStaff("security"));
		guardsAssignedStore.set(countAssignedStaff("security"));
		entertainersHiredStore.set(countHiredStaff("entertainer"));
		entertainersAssignedStore.set(countAssignedStaff("entertainer"));
		mechanicsHiredStore.set(countHiredStaff("mechanic"));
		mechanicsAssignedStore.set(countAssignedStaff("mechanic"));
	};

// --- Assign patrol areas --------------------------------------------------------
// Converts a tile coordinate to the world (32-per-tile) coordinate used by
// patrol areas.
const tileToWorldXY = function tileToWorldXY(x: number, y: number): CoordsXY {
	return { x: x * 32, y: y * 32 };
};

const patrolTileKey = function patrolTileKey(tile: CoordsXY): string {
	return `${Math.floor(tile.x / 32)},${Math.floor(tile.y / 32)}`;
};

// Applies only the difference between the current and desired patrol areas.
// This avoids needless game actions and preserves staff orders/positions when a
// recalculation produces effectively the same area (including stacked paths,
// whose patrol coordinates are necessarily duplicate x/y entries).
export const updatePatrolArea = function updatePatrolArea(
	member: Staff,
	desired: CoordsXY[],
): void {
	const current = [...member.patrolArea.tiles];
	const currentKeys = new Set(current.map(patrolTileKey));
	const desiredByKey = new Map<string, CoordsXY>();
	for (const tile of desired) {
		const key = patrolTileKey(tile);
		if (!desiredByKey.has(key)) {
			desiredByKey.set(key, tile);
		}
	}
	const stale = current.filter(function isStale(tile) {
		return !desiredByKey.has(patrolTileKey(tile));
	});
	const additions: CoordsXY[] = [];
	for (const [key, tile] of desiredByKey) {
		if (!currentKeys.has(key)) {
			additions.push(tile);
		}
	}
	if (0 < stale.length) {
		member.patrolArea.remove(stale);
	}
	if (0 < additions.length) {
		member.patrolArea.add(additions);
	}
};

// Teleports a staff member to the centre of the given tile, at the given
// world z height, via the "peeppickup" game action (pick the staff member
// up, then place them down at the target position).
//
// The game only supports one peep being "picked up" at a time (it's the same
// mechanic as the player dragging a peep with the cursor), so pickup/place
// requests for different staff members must never overlap - otherwise a
// later pickup can clobber an earlier one before its "place" has fired,
// causing staff to be placed at each other's target tiles. All teleports are
// therefore funnelled through a single queue that only runs one pickup+place
// pair at a time (see processTeleportQueue below).
interface PendingTeleport {
	id: number;
	x: number;
	y: number;
	z: number;
}
const teleportQueue: PendingTeleport[] = [];
let teleportInProgress = false;
let teleportOperation = 0;
const TELEPORT_WATCHDOG_MS = 2000;

const processTeleportQueue = function processTeleportQueue(): void {
	if (teleportInProgress) {
		return;
	}
	const next = teleportQueue.shift();
	if (!next) {
		return;
	}
	teleportInProgress = true;
	const operation = ++teleportOperation;
	let finished = false;
	let watchdog: number | undefined = undefined;
	// Idempotent per operation: a late callback from an abandoned operation must
	// not clear the watchdog or alter the next operation's state.
	const finish = function finish(): void {
		if (finished || operation !== teleportOperation) {
			return;
		}
		finished = true;
		/* v8 ignore else -- the watchdog is assigned before peeppickup can finish. */
		if (watchdog !== undefined) {
			gameContext().clearTimeout(watchdog);
		}
		teleportInProgress = false;
		gameContext().setTimeout(processTeleportQueue, BATCH_TICK_DELAY);
	};
	watchdog = gameContext().setTimeout(finish, TELEPORT_WATCHDOG_MS);
	try {
		gameContext().executeAction(
			"peeppickup",
			{ type: 0, id: next.id, x: 0, y: 0, z: 0, playerId: 0 },
			function onPickupComplete(pickupResult) {
				if (pickupResult.error) {
					finish();
					return;
				}
				try {
					gameContext().executeAction(
						"peeppickup",
						{ type: 2, id: next.id, x: next.x, y: next.y, z: next.z, playerId: 0 },
						function onPlaceComplete() {
							finish();
						},
					);
				} catch {
					finish();
				}
			},
		);
	} catch {
		finish();
	}
};

export const teleportStaffToTile = function teleportStaffToTile(
	member: Staff,
	target: CoordsXYZ,
): void {
	const id = member.id;
	if (null === id) {
		return;
	}
	teleportQueue.push({ id: id, x: target.x * 32 + 16, y: target.y * 32 + 16, z: target.z });
	processTeleportQueue();
};

export const resetTeleports = function resetTeleports(): void {
	teleportQueue.length = 0;
	teleportOperation++;
	teleportInProgress = false;
};

// Splits the given tile list into contiguous (spatially connected) chunks,
// each roughly totalTiles/staffCount tiles large. Unlike a naive index-based
// slice of the (DFS/BFS) visitation order - which can silently jump between
// unrelated branches or unrelated connected components and produce a "chunk"
// made of disjoint patches - this grows each chunk outward tile-by-tile via
// cardinal adjacency, so every chunk it returns is guaranteed to be one
// connected group of tiles. If the tile network is itself split into several
// disconnected pockets (e.g. separate garden areas), a chunk's growth simply
// stops once its local pocket is exhausted, which can result in more chunks
// than staffCount; callers should merge/ignore any surplus as appropriate.
export const chunkTilesForStaffCount = function chunkTilesForStaffCount(
	tiles: PathTileInfo[],
	staffCount: number,
): PathTileInfo[][] {
	if (0 >= staffCount || 0 === tiles.length) {
		return [];
	}
	const targetSize = Math.ceil(tiles.length / staffCount);

	const tileByKey = new Map<string, PathTileInfo>();
	const order: string[] = [];
	for (const tile of tiles) {
		const key = pathNodeKey(tile.x, tile.y, tile.baseZ);
		if (!tileByKey.has(key)) {
			tileByKey.set(key, tile);
			order.push(key);
		}
	}

	const remaining = new Set<string>(order);
	const chunks: PathTileInfo[][] = [];

	// Index of the earliest entry in `order` that may still be in `remaining`.
	// Without this the search for the next region's start tile rescans `order`
	// from the beginning for every chunk, which is quadratic on large parks.
	let scanIndex = 0;

	while (0 < remaining.size) {
		let startKey: string | undefined = undefined;
		// remaining only ever holds keys from order, so while it is nonempty the
		// scan below always finds an unconsumed entry before running off the end.
		/* v8 ignore next */
		for (; scanIndex < order.length; scanIndex++) {
			if (remaining.has(order[scanIndex])) {
				startKey = order[scanIndex];
				break;
			}
		}
		// The loop above always finds one while `remaining` is nonempty.
		const initialKey = startKey as string;
		const region: PathTileInfo[] = [];
		const queue: string[] = [initialKey];
		remaining.delete(initialKey);
		let queueIndex = 0;

		// The in-body break stops the loop as soon as the region reaches
		// targetSize, so this second test is only ever observed true.
		/* v8 ignore next */
		while (queueIndex < queue.length && region.length < targetSize) {
			const key = queue[queueIndex];
			queueIndex++;
			const current = tileByKey.get(key) as PathTileInfo;
			region.push(current);
			if (region.length >= targetSize) {
				break;
			}
			for (const neighbourKey of current.neighbourKeys) {
				if (remaining.has(neighbourKey)) {
					remaining.delete(neighbourKey);
					queue.push(neighbourKey);
				}
			}
		}

		// Any tiles enqueued but not yet processed (because the region hit
		// targetSize first) haven't actually been consumed - put them back
		// so later chunks can still use them.
		for (; queueIndex < queue.length; queueIndex++) {
			remaining.add(queue[queueIndex]);
		}

		chunks.push(region);
	}

	// The tile set may consist of several disconnected pockets (e.g.
	// separate lawn patches split apart by paths or rides, or paths at
	// heights that cannot be reached from one another), each of which
	// produces its own chunk above. If that leaves more chunks than
	// there are staff to assign them to, the surplus chunks would
	// otherwise be silently dropped by callers that only iterate up to
	// staffCount, leaving some areas with no assigned staff at all. To
	// avoid that, repeatedly merge the smallest chunk into a chunk it
	// is actually *connected* to, so every resulting patrol area stays
	// one contiguous, fully walkable piece. Chunks that share no
	// walkable link are never merged (that is exactly what used to
	// produce patrol areas a handyman got stuck in); if nothing can be
	// merged any more, the surplus chunks are kept and the largest
	// areas are assigned first.
	//
	// The connectivity graph between chunks is built once (O(total tiles))
	// and maintained incrementally as chunks are merged, instead of
	// recomputing every chunk's key set and testing every chunk pair on
	// each merge - that was quadratic in chunks *and* linear in tiles per
	// iteration, and was the single biggest source of the multi-second
	// freeze when assigning staff in a large park.
	if (chunks.length > staffCount) {
		mergeSurplusChunks(chunks, staffCount);
	}

	// With fewer staff than (unmergeable) areas, cover the biggest
	// areas first instead of whichever happened to be found first.
	if (chunks.length > staffCount) {
		chunks.sort(function byLengthDescending(a, b) {
			return b.length - a.length;
		});
	}

	return chunks;
};

// Merges connected chunks together (smallest combined pair first) until at most
// `staffCount` of them remain, or until no two remaining chunks are connected.
// Mutates `chunks` in place.
//
// Connectivity is derived once from the tiles' neighbourKeys: every tile is
// mapped to the chunk owning it, so a chunk's outgoing links can be collected in
// a single pass over all tiles. Merging chunk `b` into chunk `a` then only has
// to rewire the handful of edges touching `b`, rather than re-testing every
// chunk pair against every tile again.
const mergeSurplusChunks = function mergeSurplusChunks(
	chunks: PathTileInfo[][],
	staffCount: number,
): void {
	const chunkIndexByKey = new Map<string, number>();
	for (let i = 0; i < chunks.length; i++) {
		for (const tile of chunks[i]) {
			chunkIndexByKey.set(pathNodeKey(tile.x, tile.y, tile.baseZ), i);
		}
	}

	// linksOut[a] holds every chunk b that chunk a has a walkable link into
	// (mirroring the old chunksConnect(chunks[a], keySets[b]) test), linksIn[b]
	// the reverse, so both directions can be rewired on merge.
	const linksOut: Set<number>[] = chunks.map(function newEmptySet() {
		return new Set<number>();
	});
	const linksIn: Set<number>[] = chunks.map(function newEmptySet2() {
		return new Set<number>();
	});
	for (let a = 0; a < chunks.length; a++) {
		for (const tile of chunks[a]) {
			for (const neighbourKey of tile.neighbourKeys) {
				const b = chunkIndexByKey.get(neighbourKey);
				if (b !== undefined && b !== a) {
					linksOut[a].add(b);
					linksIn[b].add(a);
				}
			}
		}
	}

	const merged: boolean[] = chunks.map(function notMerged() {
		return false;
	});
	let aliveCount = chunks.length;

	while (aliveCount > staffCount) {
		// Pick the connected pair with the smallest combined size, preferring
		// the lowest indices on ties (as the previous pairwise scan did).
		let bestA = -1;
		let bestB = -1;
		let bestSize = Number.POSITIVE_INFINITY;
		for (let a = 0; a < chunks.length; a++) {
			if (!merged[a]) {
				for (const b of linksOut[a]) {
					// Absorbed chunks have every edge touching them rewired away from
					// them, so an out-link is never seen pointing at a merged chunk.
					/* v8 ignore next */
					if (!merged[b] && b > a) {
						const size = chunks[a].length + chunks[b].length;
						if (size < bestSize) {
							bestSize = size;
							bestA = a;
							bestB = b;
						}
					}
				}
			}
		}

		if (-1 === bestA) {
			break;
		}

		chunks[bestA] = [...chunks[bestA], ...chunks[bestB]];
		merged[bestB] = true;
		aliveCount--;

		// Rewire every edge that pointed at (or came from) the absorbed chunk
		// so it now refers to the surviving one.
		for (const b of linksOut[bestB]) {
			linksIn[b].delete(bestB);
			if (b !== bestA) {
				linksOut[bestA].add(b);
				linksIn[b].add(bestA);
			}
		}
		for (const a of linksIn[bestB]) {
			linksOut[a].delete(bestB);
			if (a !== bestA) {
				linksIn[bestA].add(a);
				linksOut[a].add(bestA);
			}
		}
		linksOut[bestA].delete(bestB);
		linksIn[bestA].delete(bestB);
		linksOut[bestB].clear();
		linksIn[bestB].clear();
	}

	// Drop the absorbed chunks, keeping the surviving ones in their original order.
	for (let i = chunks.length - 1; 0 <= i; i--) {
		if (merged[i]) {
			chunks.splice(i, 1);
		}
	}
};

// Clears every given staff member's patrol area. Used at the start of each
// staff type's (re-)assignment so stale patrol areas don't linger.
const clearPatrolAreas = function clearPatrolAreas(members: Staff[]): void {
	for (const member of members) {
		member.patrolArea.clear();
	}
};

// Applies `perTask` to each task, but only a bounded number per game tick, so
// assigning patrol areas to (or moving) many staff members doesn't block the game
// loop for the whole duration. Each step is re-scheduled with `context.setTimeout`
// using BATCH_TICK_DELAY, letting the game render/simulate in between.
// `onComplete` runs once every task has been processed.
// Kept deliberately small: each task issues a `patrolArea.add` game action for
// a whole chunk of tiles and may search for a placeable teleport tile, so a
// larger batch produces a visible stutter on each tick.
const TASKS_PER_TICK = 4;

// Delay used whenever work is deliberately deferred to a later tick. This must
// NOT be 0: a timer scheduled with delay 0 is already due when the engine's
// timer loop next looks at it, so it is re-entered within the *same* tick's
// timer-processing pass. That made every "batched" step run back-to-back in one
// tick - the game loop never got to render or simulate, so "Adjust and assign"
// still froze the game for seconds despite the batching.
export const BATCH_TICK_DELAY = 1;

// Helper to set the window's status row while "Adjust and assign" is running.
const setStatus = function setStatus(text: string): void {
	statusTextStore.set(text);
};

// Fractions of the overall "Adjust and assign" pass that each phase has
// completed by the time it finishes. The adjust phase animates smoothly from
// 0 up to PROGRESS_ADJUST_DONE as its hire/fire tasks are dispatched; the
// assignment steps step through the remaining fractions.
export const PROGRESS_ADJUST_DONE = 0.4;
export const PROGRESS_HANDYMEN_DONE = 0.55;
export const PROGRESS_GUARDS_DONE = 0.7;
export const PROGRESS_ENTERTAINERS_DONE = 0.85;

// Helper to set the window's progress bar (a fraction between 0 and 1).
const setProgress = function setProgress(fraction: number): void {
	progressStore.set(Math.max(0, Math.min(1, fraction)));
};

const applyInBatches = function applyInBatches<T>(
	tasks: T[],
	perTask: (task: T, index: number) => void,
	onComplete: () => void,
): void {
	let index = 0;
	const step = function step(): void {
		const end = Math.min(tasks.length, index + TASKS_PER_TICK);
		for (; index < end; index++) {
			perTask(tasks[index], index);
		}
		if (index < tasks.length) {
			gameContext().setTimeout(step, BATCH_TICK_DELAY);
		} else {
			onComplete();
		}
	};
	step();
};

// Whether a staff member can likely be placed on the given tile via
// "peeppickup". A tile with a walkable footpath element is accepted unless
// something genuinely blocks the column: a ride entrance/exit element (even
// from an unrelated ride placed on a bridge/tunnel above or below), an
// embedded ride track element (e.g. mini golf holes, which are technically
// "footpath" but belong to the ride), or a large scenery item. Footpath
// additions (bench, lamp, bin, queue TV, swamp plant) are NOT treated as
// blockers here - staff walk over them in-game, and excluding them made the
// teleport search bounce staff to the nearest unadorned path park-wide
// (clustering them on one far tile). If a place on a genuinely-blocked tile
// still fails, the async queue simply leaves the staff where they are.
//
// A tile with no footpath but a bare grass/surface (used for gardening
// areas, which have no footpath of their own) is also accepted, as long as
// it isn't blocked the same way and has no small scenery on it either -
// unlike mowing/watering (see hasBlockingElement/hasWaterableSceneryElement
// in scan.ts, which deliberately do NOT treat small scenery as a blocker so
// flower beds still count as garden tiles), "peeppickup" placement itself
// fails outright on any small scenery item (e.g. a tree), so such a tile
// must never be chosen as a teleport target even though a handyman can
// still walk across/around it once already patrolling the area normally.
export const isPeepPlaceableTile = function isPeepPlaceableTile(x: number, y: number): boolean {
	if (0 > x || 0 > y || x >= gameMap().size.x || y >= gameMap().size.y) {
		return false;
	}
	const tile = gameMap().getTile(x, y);
	let footpath: FootpathElement | undefined = undefined;
	let hasSurface = false;
	for (let e = 0; e < tile.numElements; e++) {
		const element = tile.getElement(e);
		if ("footpath" === element.type) {
			footpath = element;
		} else if (
			"entrance" === element.type ||
			"track" === element.type ||
			"large_scenery" === element.type ||
			"small_scenery" === element.type
		) {
			return false;
		} else if ("surface" === element.type) {
			hasSurface = true;
		}
	}
	return undefined !== footpath || hasSurface;
};

const nearestPlaceableTile = function nearestPlaceableTile(
	tiles: PathTileInfo[],
	x: number,
	y: number,
): PathTileInfo | undefined {
	let best: PathTileInfo | undefined = undefined;
	let bestDistance = Number.POSITIVE_INFINITY;
	for (const tile of tiles) {
		if (0 <= tile.x && 0 <= tile.y && tile.x < gameMap().size.x && tile.y < gameMap().size.y) {
			const distance = Math.abs(tile.x - x) + Math.abs(tile.y - y);
			// Do not query placeability for anything that cannot win. Equal-distance
			// candidates preserve the scan order, matching the old stable sort.
			if (distance < bestDistance && isPeepPlaceableTile(tile.x, tile.y)) {
				best = tile;
				bestDistance = distance;
			}
		}
	}
	return best;
};

// Finds the walkable footpath tile (from lastAllPathTiles) closest to the
// given tile, by Manhattan distance, that is actually clear enough for a
// staff member to be placed on (see isPeepPlaceableTile). Used to find a
// safe spot to teleport a staff member to when the tile they'd otherwise be
// placed on (e.g. a gardening tile covered in scenery, or a path tile with
// an obstruction) isn't safe/placeable, since "peeppickup" place fails (e.g.
// "Can't place person here... Swamp Plant in the way") when targeting
// obstructed tiles.
//
// Candidates are tested nearest-first and the search stops at the first
// placeable one. Testing every tile instead (isPeepPlaceableTile does a
// `map.getTile` plus an element scan) meant one engine query per path tile in
// the park *per staff member*, which was a major source of stutter while
// patrol areas were being assigned.
const findNearestPathTile = function findNearestPathTile(
	x: number,
	y: number,
): PathTileInfo | undefined {
	return nearestPlaceableTile(lastAllPathTiles, x, y);
};

// Finds the walkable footpath tile closest to (x, y) among only the given
// tiles (typically the chunk/area being assigned to the staff member), that
// is actually clear enough for a staff member to be placed on. Fall back to
// the global nearest placeable tile if the area has none.
export const findNearestPathInOrderedTiles = function findNearestPathInOrderedTiles(
	tiles: PathTileInfo[],
	x: number,
	y: number,
): PathTileInfo | undefined {
	return nearestPlaceableTile(tiles, x, y) ?? findNearestPathTile(x, y);
};

export const findNearestGardenTileInOrderedTiles = function findNearestGardenTileInOrderedTiles(
	tiles: PathTileInfo[],
	x: number,
	y: number,
): PathTileInfo | undefined {
	return (
		nearestPlaceableTile(tiles, x, y) ??
		nearestPlaceableTile(lastGardenAreas.flat(), x, y) ??
		nearestPlaceableTile(
			lastAllPathTiles.filter(function nonQueuePath(tile) {
				return !tile.isQueue;
			}),
			x,
			y,
		)
	);
};

const nearestTileNode = function nearestTileNode(
	member: Staff,
	tiles: PathTileInfo[],
): PathTileInfo | undefined {
	const x = Math.floor(member.x / 32);
	const y = Math.floor(member.y / 32);
	let best: PathTileInfo | undefined = undefined;
	let bestDistance = Number.POSITIVE_INFINITY;
	for (const tile of tiles) {
		// Prefer a real level on the member's current tile, then use the closest
		// scan node when they are temporarily standing outside the path network.
		const distance =
			(tile.x === x && tile.y === y ? 0 : 10_000 + Math.abs(tile.x - x) + Math.abs(tile.y - y)) +
			Math.abs(tile.baseZ - member.z) / 1000;
		if (distance < bestDistance) {
			best = tile;
			bestDistance = distance;
		}
	}
	return best;
};

const graphDistancesFrom = function graphDistancesFrom(
	byKey: Map<string, PathTileInfo>,
	start: PathTileInfo,
): Map<string, number> {
	const startKey = pathNodeKey(start.x, start.y, start.baseZ);
	const distances = new Map<string, number>([[startKey, 0]]);
	const queue = [startKey];
	for (const key of queue) {
		// Queue entries are seeded from allTileIndex and only added after the
		// membership check below, so both lookups are guaranteed to succeed.
		const tile = byKey.get(key) as PathTileInfo;
		for (const neighbour of tile.neighbourKeys) {
			if (byKey.has(neighbour) && !distances.has(neighbour)) {
				distances.set(neighbour, (distances.get(key) as number) + 1);
				queue.push(neighbour);
			}
		}
	}
	return distances;
};

export interface StaffAreaAssignment {
	member: Staff;
	chunk: PathTileInfo[];
}

// Stable greedy matching: one graph-distance calculation per member, then the
// nearest still-unclaimed area. Equal scores retain scan order.
export const matchStaffToAreas = function matchStaffToAreas(
	members: Staff[],
	chunks: PathTileInfo[][],
): StaffAreaAssignment[] {
	const remaining = chunks.map(function chunkIndex(_, index) {
		return index;
	});
	const result: StaffAreaAssignment[] = [];
	const orderedMembers = [...members].toSorted(function byId(a, b) {
		return (a.id ?? 0) - (b.id ?? 0);
	});
	const allTiles = chunks.flat();
	const allTileIndex = new Map(
		allTiles.map(function indexTile(tile) {
			return [pathNodeKey(tile.x, tile.y, tile.baseZ), tile] as const;
		}),
	);
	for (const member of orderedMembers) {
		if (0 === remaining.length) {
			break;
		}
		const source = nearestTileNode(member, allTiles);
		const distances = source ? graphDistancesFrom(allTileIndex, source) : undefined;
		let bestRemainingIndex = 0;
		let bestScore = Number.POSITIVE_INFINITY;
		for (let i = 0; i < remaining.length; i++) {
			const chunk = chunks[remaining[i]];
			let score = Number.POSITIVE_INFINITY;
			for (const tile of chunk) {
				const key = pathNodeKey(tile.x, tile.y, tile.baseZ);
				const graphDistance = distances?.get(key);
				if (graphDistance !== undefined && graphDistance < score) {
					score = graphDistance;
				}
			}
			if (score === Number.POSITIVE_INFINITY) {
				// A disconnected member may still need teleporting onto this zone.
				// Preserve a deterministic spatial choice without pretending that a
				// straight-line score is a walkable graph distance.
				for (const tile of chunk) {
					const fallback =
						1_000_000 +
						Math.abs(tile.x - Math.floor(member.x / 32)) +
						Math.abs(tile.y - Math.floor(member.y / 32));
					score = Math.min(score, fallback);
				}
			}
			if (score < bestScore) {
				bestScore = score;
				bestRemainingIndex = i;
			}
		}
		const chunkIndex = remaining.splice(bestRemainingIndex, 1)[0];
		result.push({ member: member, chunk: chunks[chunkIndex] });
	}
	return result;
};

const isStandingInChunk = function isStandingInChunk(
	member: Staff,
	chunk: PathTileInfo[],
): boolean {
	return chunk.some(function containsMember(tile) {
		return isStandingOnTile(member, tile) && Math.abs(member.z - tile.baseZ) <= 16;
	});
};

// Assigns one consecutive chunk of the given ordered tile list to each hired
// staff member (only dealing with already-hired staff, per Assign's remit),
// and teleports each staff member to a suitable tile only when they are not
// already in their new area. The chunk's chosen target isn't necessarily placeable (e.g.
// gardening tiles covered by scenery, or path tiles with an obstruction such
// as a ride entrance/exit or a bench), so the nearest actually-placeable
// tile is used as the teleport target instead; the patrol area itself still
// covers the full chunk regardless.
const assignConsecutiveAreas = function assignConsecutiveAreas(options: {
	members: Staff[];
	orderedTiles: PathTileInfo[];
	tilesPerStaff: number;
	onComplete: () => void;
}): void {
	const { members, orderedTiles, tilesPerStaff, onComplete } = options;
	if (0 === members.length) {
		onComplete();
		return;
	}
	const components = groupPathComponents(orderedTiles, true);
	const desiredTotal = components.reduce(function sumDesired(total, component) {
		return total + computeNeeded(pathWorkTileCount(component), tilesPerStaff);
	}, 0);
	let tasks: StaffAreaAssignment[] = [];
	if (desiredTotal === members.length) {
		let memberIndex = 0;
		for (const component of components) {
			const count = computeNeeded(pathWorkTileCount(component), tilesPerStaff);
			const componentMembers = members.slice(memberIndex, memberIndex + count);
			const chunks = chunkTilesForStaffCount(component, count);
			tasks.push(...matchStaffToAreas(componentMembers, chunks));
			memberIndex += count;
		}
	} else {
		// Preserve best-effort coverage while an external roster edit or a failed
		// hire/fire means the actual roster no longer matches Needed.
		const chunks = chunkTilesForStaffCount(orderedTiles, members.length);
		tasks = matchStaffToAreas(members, chunks);
	}
	const assignedMembers = new Set(
		tasks.map(function assignedMember(t) {
			return t.member;
		}),
	);
	clearPatrolAreas(
		members.filter(function unassigned(member) {
			return !assignedMembers.has(member);
		}),
	);
	applyInBatches(
		tasks,
		function assignAreaToMember(task) {
			const area = task.chunk.map(function toWorldCoords(t) {
				return tileToWorldXY(t.x, t.y);
			});
			updatePatrolArea(task.member, area);
			// Staff already anywhere suitable in their area stay where they are.
			if (isStandingInChunk(task.member, task.chunk)) {
				return;
			}
			// Resolved here rather than up-front for every member, so the tile
			// placeability queries are spread across ticks along with the rest of
			// the work instead of all running before the first batch.
			const teleportTarget =
				findNearestPathInOrderedTiles(task.chunk, task.chunk[0].x, task.chunk[0].y) ??
				task.chunk[0];
			teleportStaffToTile(task.member, {
				x: teleportTarget.x,
				y: teleportTarget.y,
				z: teleportTarget.baseZ,
			});
		},
		onComplete,
	);
};

// Whether the given staff member is currently standing on the given tile.
export const isStandingOnTile = function isStandingOnTile(
	member: Staff,
	tile: PathTileInfo,
): boolean {
	const tileX = Math.floor(member.x / 32);
	const tileY = Math.floor(member.y / 32);
	return tileX === tile.x && tileY === tile.y;
};

// The outcome of deciding what to do with a freshly placed tile for one staff type.
export type AreaDecision =
	| { action: "covered" }
	| { action: "enlarge"; areaIndex: number }
	| { action: "hire" };

// Converts a world coordinate to its integer tile coordinate.
export const worldToTileX = function worldToTileX(v: number): number {
	return Math.floor(v / 32);
};

// Cardinal-neighbour world-offsets used to find which areas are adjacent to a tile.
export const ADJACENT_OFFSETS: CoordsXY[] = [
	{ x: 32, y: 0 },
	{ x: -32, y: 0 },
	{ x: 0, y: 32 },
	{ x: 0, y: -32 },
];

// A single walkable node in an auto area: a tile at a specific footpath (or
// surface) height. A tile can carry several stacked footpaths at different
// heights (a bridge over a ground path), each belonging to a separate
// walkable network, so area membership is tracked per (x, y, baseZ) node
// rather than per (x, y) tile - otherwise the two height networks would be
// glued into one patrol area that no handyman can actually walk in one piece.
export interface AreaNode {
	x: number;
	y: number;
	baseZ: number;
}

export interface AreaDecisionIndex {
	coveredNodeKeys: Set<string>;
	areaLevelsByTileKey: Map<string, { areaIndex: number; baseZs: number[] }[]>;
}

export const indexAreaNodeForDecision = function indexAreaNodeForDecision(
	index: AreaDecisionIndex,
	areaIndex: number,
	node: AreaNode,
): void {
	index.coveredNodeKeys.add(pathNodeKey(node.x, node.y, node.baseZ));
	const key = `${node.x},${node.y}`;
	let byArea = index.areaLevelsByTileKey.get(key);
	if (byArea === undefined) {
		byArea = [];
		index.areaLevelsByTileKey.set(key, byArea);
	}
	let entry = byArea.find(function matchingArea(e) {
		return e.areaIndex === areaIndex;
	});
	if (entry === undefined) {
		entry = { areaIndex: areaIndex, baseZs: [] };
		byArea.push(entry);
	}
	if (!entry.baseZs.includes(node.baseZ)) {
		entry.baseZs.push(node.baseZ);
	}
};

export const createAreaDecisionIndex = function createAreaDecisionIndex(
	areas: AreaNode[][],
): AreaDecisionIndex {
	const index: AreaDecisionIndex = {
		coveredNodeKeys: new Set<string>(),
		areaLevelsByTileKey: new Map<string, { areaIndex: number; baseZs: number[] }[]>(),
	};
	for (let i = 0; i < areas.length; i++) {
		for (const node of areas[i]) {
			indexAreaNodeForDecision(index, i, node);
		}
	}
	return index;
};

// Pure decision logic for a freshly placed (or bought) tile LEVEL against one
// staff type's already-assigned patrol areas, using that type's configured
// maximum area size:
//  - If the node (x/y AND height level) is already in any area -> "covered"  (do nothing)
//  - Else if a walkable-adjacent area node's area is under the max size -> "enlarge"
//  - Else                                                    -> "hire"  (new staff + assign)
// `areas` is a list of node arrays, one per already-hired staff member of the
// type. `newNode` is the placed tile level in tile coordinates. The optional
// `connect` predicate decides whether the new node is genuinely walkable to an
// existing area node: when supplied, only actually-connected cardinal neighbours
// count as adjacent (so a bridge level is never merged into a ground-level
// area); when omitted (tests), plain cardinal adjacency is used.
export const decideAreaAction = function decideAreaAction(options: {
	areas: AreaNode[][];
	newNode: AreaNode;
	maxSize: number;
	connect?: (areaNode: AreaNode, newNode: AreaNode, areaIndex: number) => boolean;
	index?: AreaDecisionIndex;
	areaSizes?: number[];
}): AreaDecision {
	const { areas, newNode, maxSize, connect } = options;
	const index = options.index ?? createAreaDecisionIndex(areas);
	if (0 > newNode.x || 0 > newNode.y) {
		return { action: "hire" };
	}
	const coveredNodeKeys = index.coveredNodeKeys;
	const areaLevelsByTileKey = index.areaLevelsByTileKey;
	// 1. Already covered? A node is covered only when that exact (x/y AND
	// height level) is in an area: a stacked bridge level on a tile whose
	// ground level is already patrolled is NOT covered, and must be decided
	// on its own merits below (usually ending up in the bridge's own area).
	if (coveredNodeKeys.has(pathNodeKey(newNode.x, newNode.y, newNode.baseZ))) {
		return { action: "covered" };
	}
	// 2. Adjacent to a genuinely-walkable area node whose area is under the
	// cap -> enlarge that area.
	for (const offset of ADJACENT_OFFSETS) {
		const neighbourX = newNode.x + worldToTileX(offset.x);
		const neighbourY = newNode.y + worldToTileX(offset.y);
		const byArea = areaLevelsByTileKey.get(`${neighbourX},${neighbourY}`);
		if (byArea !== undefined) {
			for (const entry of byArea) {
				for (const baseZ of entry.baseZs) {
					const areaNode: AreaNode = { x: neighbourX, y: neighbourY, baseZ: baseZ };
					if (!connect || connect(areaNode, newNode, entry.areaIndex)) {
						const areaSize = options.areaSizes?.[entry.areaIndex] ?? areas[entry.areaIndex].length;
						if (areaSize < maxSize) {
							return { action: "enlarge", areaIndex: entry.areaIndex };
						}
						// A full neighbour must not hide a later under-cap one.
					}
				}
			}
		}
	}
	return { action: "hire" };
};

// Returns the patrol-area tile arrays for every currently hired member of the
// given staff type (in order, one entry per member).
export const getStaffAreas = function getStaffAreas(staffType: StaffType): CoordsXY[][] {
	return getStaffByType(staffType).map(function toPatrolAreaTiles(m) {
		return [...m.patrolArea.tiles];
	});
};

// Only mowable/waterable tiles (work tiles) count toward staffing; footpath
// connector tiles in an area are reachability only and don't add staffing.
const workSize = function workSize(area: PathTileInfo[]): number {
	let count = 0;
	for (const t of area) {
		if (!t.isConnector) {
			count++;
		}
	}
	return count;
};

// Assigns gardening areas built from the garden tiles' connected components.
// Unlike a flat/naive approach (concatenating every component into one tile
// list before chunking), each connected component is allocated its own
// dedicated gardener(s) and chunked entirely on its own. This guarantees a
// component that isn't reachable from the rest of the park's lawn (e.g. a
// patch of grass cut off by a path/building) always gets its own patrol
// area and gardener, rather than being merged with a spatially "nearby" but
// actually disconnected component - which would otherwise produce a patrol
// area whose tiles aren't all reachable from one another. Staff are
// allocated across components proportionally to each component's tile
// count (largest-remainder rounding), with at least one gardener per
// component when there are enough gardeners to go around; if there are
// fewer gardeners than components, the smallest components are left
// unassigned (logged) rather than silently merged into an unrelated area.
const assignGardeningAreas = function assignGardeningAreas(
	members: Staff[],
	onComplete: () => void,
): void {
	if (0 === members.length) {
		onComplete();
		return;
	}

	const components = lastGardenAreas.filter(function hasWorkTile(area) {
		return area.some(function isNotConnector(t) {
			return !t.isConnector;
		});
	});
	if (0 === components.length) {
		clearPatrolAreas(members);
		onComplete();
		return;
	}

	const totalTiles = components.reduce(function sumWorkSize(sum, area) {
		return sum + workSize(area);
	}, 0);

	// Each component's own needed count (same "max tiles per staff" rule
	// used for the needed-gardener total), guaranteeing every disconnected
	// area gets at least one gardener regardless of its size relative to
	// the others.
	const tilesPerStaff = handymenMowerTilesPerStaffStore.get();
	const desiredCounts = components.map(function desiredCountForArea(area) {
		return computeNeeded(workSize(area), tilesPerStaff);
	});
	const desiredTotal = desiredCounts.reduce(function sumCounts(sum, c) {
		return sum + c;
	}, 0);

	let counts: number[] = desiredCounts;
	if (desiredTotal === members.length) {
		// Exactly enough gardeners hired to cover every area's own need;
		// use the per-area counts directly.
		counts = desiredCounts;
	} else {
		// Hired count doesn't match total need (e.g. hiring/firing hasn't
		// caught up yet); fall back to a largest-remainder allocation of
		// the actually-available gardeners, proportional to tile count.
		const allocations = components.map(function allocationForArea(area) {
			return (workSize(area) / totalTiles) * members.length;
		});
		counts = allocations.map(Math.floor);
		const assignedTotal = counts.reduce(function sumCounts2(sum, c) {
			return sum + c;
		}, 0);
		let remainder = members.length - assignedTotal;

		// Distribute leftover gardeners (from flooring) to the components with
		// the largest fractional remainder first.
		const order = components
			.map(function indexOf(_, i) {
				return i;
			})
			.toSorted(function byRemainderDescending(a, b) {
				return allocations[b] - counts[b] - (allocations[a] - counts[a]);
			});
		// Each allocation floors away less than one gardener, so the leftover is
		// always smaller than the component list: the loop never runs out of
		// components while gardeners remain to place.
		/* v8 ignore next */
		for (let i = 0; i < order.length && 0 < remainder; i++) {
			counts[order[i]]++;
			remainder--;
		}

		// If there are more components than gardeners, some components will
		// have received zero gardeners above; ensure the largest components are
		// prioritized to receive at least one by taking from any
		// multiply-allocated component, largest first.
		if (members.length < components.length) {
			const bySizeDesc = components
				.map(function indexOf2(_, i) {
					return i;
				})
				.toSorted(function byComponentSizeDescending(a, b) {
					return workSize(components[b]) - workSize(components[a]);
				});
			const newCounts = components.map(function zero() {
				return 0;
			});
			for (let i = 0; i < members.length; i++) {
				newCounts[bySizeDesc[i]] = 1;
			}
			counts = newCounts;
		}
	}

	let memberIndex = 0;
	const tasks: { member: Staff; chunk: PathTileInfo[] }[] = [];
	for (let c = 0; c < components.length; c++) {
		const count = counts[c];
		if (0 < count) {
			const componentMembers = members.slice(memberIndex, memberIndex + count);
			memberIndex += count;

			const chunks = chunkTilesForStaffCount(components[c], componentMembers.length);
			tasks.push(...matchStaffToAreas(componentMembers, chunks));
		}
	}
	const assignedMembers = new Set(
		tasks.map(function assignedMember(t) {
			return t.member;
		}),
	);
	clearPatrolAreas(
		members.filter(function unassigned(member) {
			return !assignedMembers.has(member);
		}),
	);
	applyInBatches(
		tasks,
		function assignGardeningChunk(task) {
			updatePatrolArea(
				task.member,
				task.chunk.map(function toWorldCoords2(t) {
					return tileToWorldXY(t.x, t.y);
				}),
			);
			if (isStandingInChunk(task.member, task.chunk)) {
				return;
			}
			// Gardening fallbacks never use queue tiles or unrelated non-garden paths.
			const teleportTarget = findNearestGardenTileInOrderedTiles(
				task.chunk,
				task.chunk[0].x,
				task.chunk[0].y,
			);
			if (!teleportTarget) {
				return;
			}
			teleportStaffToTile(task.member, {
				x: teleportTarget.x,
				y: teleportTarget.y,
				z: teleportTarget.baseZ,
			});
		},
		onComplete,
	);
};

// Assigns consecutive entertainer areas, putting "perArea" entertainers into
// each patrol area (all sharing the same tiles), rather than one staff
// member per area like the other staff types.
const assignEntertainerAreas = function assignEntertainerAreas(options: {
	members: Staff[];
	orderedTiles: PathTileInfo[];
	perArea: number;
	onComplete: () => void;
}): void {
	const { members, orderedTiles, perArea, onComplete } = options;
	if (0 === members.length) {
		onComplete();
		return;
	}
	if (0 === orderedTiles.length || 0 >= perArea) {
		clearPatrolAreas(members);
		onComplete();
		return;
	}
	const components = groupPathComponents(orderedTiles, true);
	const tilesPerStaff = entertainersTilesPerStaffStore.get();
	const desiredTotal = components.reduce(function sumDesired(total, component) {
		return total + computeNeeded(pathWorkTileCount(component), tilesPerStaff) * perArea;
	}, 0);
	const chunkSlots: PathTileInfo[][] = [];
	if (desiredTotal === members.length) {
		for (const component of components) {
			const areaCount = computeNeeded(pathWorkTileCount(component), tilesPerStaff);
			const chunks = chunkTilesForStaffCount(component, areaCount);
			for (const chunk of chunks) {
				for (let p = 0; p < perArea; p++) {
					chunkSlots.push(chunk);
				}
			}
		}
	} else {
		const areaCount = Math.max(1, Math.ceil(members.length / perArea));
		const chunks = chunkTilesForStaffCount(orderedTiles, areaCount);
		for (const chunk of chunks) {
			for (let p = 0; p < perArea && chunkSlots.length < members.length; p++) {
				chunkSlots.push(chunk);
			}
		}
	}
	const tasks = matchStaffToAreas(members, chunkSlots).map(function toEntertainerTask(assignment) {
		return {
			member: assignment.member,
			coords: assignment.chunk.map(function toWorldCoords3(t) {
				return tileToWorldXY(t.x, t.y);
			}),
			chunk: assignment.chunk,
		};
	});
	const assignedMembers = new Set(
		tasks.map(function assignedMember(t) {
			return t.member;
		}),
	);
	clearPatrolAreas(
		members.filter(function unassigned(member) {
			return !assignedMembers.has(member);
		}),
	);
	// Entertainers sharing an area also share a teleport target, so the search
	// result is cached per chunk - it is resolved lazily inside the batch (see
	// assignConsecutiveAreas) rather than up-front for every area.
	const teleportTargetByChunk = new Map<PathTileInfo[], PathTileInfo>();
	applyInBatches(
		tasks,
		function assignEntertainerArea(task) {
			updatePatrolArea(task.member, task.coords);
			if (isStandingInChunk(task.member, task.chunk)) {
				return;
			}
			let teleportTarget = teleportTargetByChunk.get(task.chunk);
			if (!teleportTarget) {
				teleportTarget =
					findNearestPathInOrderedTiles(task.chunk, task.chunk[0].x, task.chunk[0].y) ??
					task.chunk[0];
				teleportTargetByChunk.set(task.chunk, teleportTarget);
			}
			teleportStaffToTile(task.member, {
				x: teleportTarget.x,
				y: teleportTarget.y,
				z: teleportTarget.baseZ,
			});
		},
		onComplete,
	);
};

// Finds the footpath element on a tile, if any (mirrors findSurfaceElement).
const findFootpathElement = function findFootpathElement(tile: Tile): FootpathElement | undefined {
	for (let e = 0; e < tile.numElements; e++) {
		const element = tile.getElement(e);
		if ("footpath" === element.type) {
			return element;
		}
	}
	return undefined;
};

// Whether a mechanic can safely be teleported: the API doesn't expose
// whether a mechanic is currently servicing a ride, so this uses the best
// available proxy - a mechanic standing on a footpath tile is walking/idle,
// while one that isn't (e.g. inside a ride's building) is assumed to be
// busy fixing/inspecting it and is left alone.
export const canTeleportMechanic = function canTeleportMechanic(member: Staff): boolean {
	const tileX = Math.floor(member.x / 32);
	const tileY = Math.floor(member.y / 32);
	return undefined !== findFootpathElement(gameMap().getTile(tileX, tileY));
};

// Assigns mechanics to ride exits: each patrol area consists of just the
// ride exit tile and the path tile directly in front of it. An exit element's
// stored direction points from the adjacent path to the exit, so only the
// facing side is probed (height/slope-aware, via rideExitToPathTile), never a
// path on an unrelated side such as an entry/queue path. Only runs when exactly
// enough mechanics are hired to cover every ride exit (difference === 0);
// otherwise does nothing, since there's no sensible way to split a
// single-tile-pair area further.
const assignMechanics = function assignMechanics(onComplete: () => void): void {
	const mechanics = getStaffByType("mechanic");
	const mechanicsNeeded = mechanicsNeededStore.get();
	if (mechanics.length !== mechanicsNeeded) {
		onComplete();
		return;
	}

	// Match mechanics to their nearest connected exit/front zones before applying
	// the same two-tile patrol areas and idle-only teleport rules below.
	const memberByExit = new Map<string, Staff>();
	const staffedExits = getStaffedRideExitFronts();
	const exitByChunk = new Map<PathTileInfo[], StaffedRideExit>();
	const chunks = staffedExits.map(function toExitChunk(exit) {
		const exitKey = pathNodeKey(exit.exitTileX, exit.exitTileY, exit.exitZ);
		const frontKey = pathNodeKey(exit.frontTileX, exit.frontTileY, exit.frontZ);
		const chunk: PathTileInfo[] = [
			{
				x: exit.exitTileX,
				y: exit.exitTileY,
				baseHeight: exit.exitZ,
				baseZ: exit.exitZ,
				isQueue: false,
				neighbourKeys: [frontKey],
			},
			{
				x: exit.frontTileX,
				y: exit.frontTileY,
				baseHeight: exit.frontZ,
				baseZ: exit.frontZ,
				isQueue: false,
				neighbourKeys: [exitKey],
			},
		];
		exitByChunk.set(chunk, exit);
		return chunk;
	});
	for (const assignment of matchStaffToAreas(mechanics, chunks)) {
		const exit = exitByChunk.get(assignment.chunk) as StaffedRideExit;
		memberByExit.set(`${exit.exitTileX},${exit.exitTileY}`, assignment.member);
	}
	const rides = gameMap().rides;
	const tasks: {
		member: Staff;
		patrolTiles: CoordsXY[];
		teleportTarget: { x: number; y: number; z: number } | undefined;
	}[] = [];
	let mechanicIndex = 0;
	for (let i = 0; i < rides.length && mechanicIndex < mechanics.length; i++) {
		if ("ride" === rides[i].classification) {
			const stations = rides[i].stations;
			for (let s = 0; s < stations.length && mechanicIndex < mechanics.length; s++) {
				const exit = stations[s].exit;
				if (isValidStationExit(exit)) {
					const exitTileX = Math.floor(exit.x / 32);
					const exitTileY = Math.floor(exit.y / 32);

					// Use the same canonical PathNavigator lookup as Needed/auto mode.
					// A currently unreachable exit is not assigned until its path exists.
					const frontTile = rideExitToPathTile(exit);
					if (frontTile !== undefined) {
						const frontTileX = frontTile.x;
						const frontTileY = frontTile.y;
						const frontZ = frontTile.z;

						// The patrol area is exactly the exit tile plus its connected front
						// path. A distant fallback tile is used only for teleporting, never
						// added to the patrol area.
						const member = memberByExit.get(`${exitTileX},${exitTileY}`) as Staff;
						const patrolTiles: CoordsXY[] = [
							tileToWorldXY(exitTileX, exitTileY),
							tileToWorldXY(frontTileX, frontTileY),
						];

						// Only teleport idle mechanics. A busy mechanic (one not standing
						// on a footpath - see canTeleportMechanic, the best available proxy
						// for "currently servicing a ride") keeps its correct new patrol
						// area from above but is not physically dragged off mid-repair; it
						// will walk to its assigned area once it finishes its current job.
						let teleportTarget: { x: number; y: number; z: number } | undefined = undefined;
						if (canTeleportMechanic(member)) {
							// Prefer standing on the front tile, but only if a peep can
							// actually be placed there (it may carry a bench/lamp/bin);
							// otherwise drop the mechanic on the nearest placeable footpath.
							// The patrol area still stays on the real front tile regardless
							// of where the mechanic is physically placed.
							let teleportTileX: number | undefined = undefined;
							let teleportTileY: number | undefined = undefined;
							let teleportZ: number | undefined = undefined;
							if (
								// frontTileX/Y derive from the same frontTile whose existence
								// was already checked above, so these two conditions can only
								// ever be false together.
								// v8 ignore next -- see above.
								undefined !== frontTileX &&
								undefined !== frontTileY &&
								isPeepPlaceableTile(frontTileX, frontTileY)
							) {
								teleportTileX = frontTileX;
								teleportTileY = frontTileY;
								teleportZ = frontZ;
							} else {
								const nearestPathTile = findNearestPathTile(exitTileX, exitTileY);
								if (nearestPathTile) {
									teleportTileX = nearestPathTile.x;
									teleportTileY = nearestPathTile.y;
									teleportZ = nearestPathTile.baseZ;
								}
							}
							// teleportTileX/Y are assigned together - either both from the
							// front tile or both from the nearest path tile - so the y test
							// can only ever fail together with the x test.
							/* v8 ignore next */
							if (undefined !== teleportTileX && undefined !== teleportTileY) {
								teleportTarget = {
									x: teleportTileX * 32 + 16,
									y: teleportTileY * 32 + 16,
									z: teleportZ as number,
								};
							}
						}
						tasks.push({
							member: member,
							patrolTiles: patrolTiles,
							teleportTarget: teleportTarget,
						});
						mechanicIndex++;
					}
				}
			}
		}
	}
	applyInBatches(
		tasks,
		function applyMechanicPatrolTask(task) {
			updatePatrolArea(task.member, task.patrolTiles);
			if (task.teleportTarget) {
				const id = task.member.id;
				if (null !== id) {
					teleportQueue.push({
						id: id,
						x: task.teleportTarget.x,
						y: task.teleportTarget.y,
						z: task.teleportTarget.z,
					});
					processTeleportQueue();
				}
			}
		},
		onComplete,
	);
};

// Information about a valid ride exit that has a footpath tile directly in front
// of it. Mechanics are only needed (and only assigned, in automatic mode) for
// exits that actually have a path, since an exit with no path yet has nothing to
// patrol and would leave a mechanic stuck on the exit tile.
interface StaffedRideExit {
	exitTileX: number;
	exitTileY: number;
	exitZ: number;
	frontTileX: number;
	frontTileY: number;
	frontZ: number;
}

// Collects every valid ride exit that has a reachable footpath on its facing
// side, using the same canonical rideExitToPathTile lookup as Needed counts and
// both assignment modes.
const getStaffedRideExitFronts = function getStaffedRideExitFronts(): StaffedRideExit[] {
	const result: StaffedRideExit[] = [];
	const rides = gameMap().rides;
	for (const ride of rides) {
		if ("ride" === ride.classification) {
			const stations = ride.stations;
			for (const station of stations) {
				const exit = station.exit;
				if (isValidStationExit(exit)) {
					const front = rideExitToPathTile(exit);
					if (front) {
						result.push({
							exitTileX: Math.floor(exit.x / 32),
							exitTileY: Math.floor(exit.y / 32),
							exitZ: exit.z,
							frontTileX: front.x,
							frontTileY: front.y,
							frontZ: front.z,
						});
					}
				}
			}
		}
	}
	return result;
};

// The number of ride exits that actually have a footpath in front of them. Used
// by automatic mode to decide how many mechanics are needed; exits without a path
// yet aren't staffed until a path is added at them.
export const countStaffedRideExitFronts = function countStaffedRideExitFronts(): number {
	return getStaffedRideExitFronts().length;
};

// Whether any already-hired mechanic is assigned to (patrolling) the given exit
// tile - i.e. their patrol area contains that tile. Used by automatic mode to
// only hire/assign a mechanic for a newly-path-added exit that doesn't have one
// yet.
export const isExitAlreadyAssigned = function isExitAlreadyAssigned(
	exitTileX: number,
	exitTileY: number,
): boolean {
	const mechanics = getStaffByType("mechanic");
	for (const member of mechanics) {
		for (const tile of member.patrolArea.tiles) {
			if (Math.floor(tile.x / 32) === exitTileX && Math.floor(tile.y / 32) === exitTileY) {
				return true;
			}
		}
	}
	return false;
};

// Automatic-mode mechanics handling: hires a mechanic + assigns a patrol area for
// every ride exit that has a footpath in front of it and that doesn't already
// have a mechanic assigned. Exits without a front path, and exits already
// covered, are left alone so existing staff aren't disturbed.
export const adjustAndAssignAutoMechanics = function adjustAndAssignAutoMechanics(
	onComplete: () => void,
): void {
	if (!mechanicsEnabledStore.get()) {
		onComplete();
		return;
	}
	const staffedExits = getStaffedRideExitFronts();
	const exitsNeedingMechanic = staffedExits.filter(function isExitUnassigned(exit) {
		return !isExitAlreadyAssigned(exit.exitTileX, exit.exitTileY);
	});
	if (0 === exitsNeedingMechanic.length) {
		onComplete();
		return;
	}
	const currentMechanics = getStaffByType("mechanic");
	const currentFree =
		currentMechanics.length -
		currentMechanics.filter(function hasPatrolTiles(m) {
			return 0 < m.patrolArea.tiles.length;
		}).length;
	const shortfall = Math.max(0, exitsNeedingMechanic.length - currentFree);
	if (0 < shortfall) {
		let pendingHires = shortfall;
		setStatus(t("status.assigningMechanics"));
		hireStaff(
			{
				staffTypeId: STAFF_TYPE_ID_MECHANIC,
				orders: MECHANIC_ORDERS_DEFAULT,
				countToHire: shortfall,
			},
			function onMechanicHired(result) {
				if (result.error !== undefined && result.error !== 0) {
					staffAdjustmentErrors.push(
						result.errorMessage ?? result.errorTitle ?? "Could not hire mechanic",
					);
				}
				pendingHires--;
				if (0 === pendingHires) {
					assignAutoMechanicAreas(exitsNeedingMechanic, onComplete);
				}
			},
		);
	} else {
		assignAutoMechanicAreas(exitsNeedingMechanic, onComplete);
	}
};

// Assigns a patrol area (exit tile + front path tile) to a mechanic for each of
// the given needed exits. Already-assigned mechanics keep their existing areas;
// only unassigned (free) mechanics are reused, and any shortfall is hired by the
// caller. Batching the work across ticks avoids a game freeze.
const assignAutoMechanicAreas = function assignAutoMechanicAreas(
	neededExits: StaffedRideExit[],
	onComplete: () => void,
): void {
	const mechanics = getStaffByType("mechanic");
	const freeMechanics = mechanics.filter(function hasNoPatrolTiles(m) {
		return 0 === m.patrolArea.tiles.length;
	});
	const assignableCount = Math.min(neededExits.length, freeMechanics.length);
	const tasks: { member: Staff; exit: StaffedRideExit }[] = neededExits
		.slice(0, assignableCount)
		.map(function toMechanicTask(exit, i) {
			return { member: freeMechanics[i], exit: exit };
		});
	applyInBatches(
		tasks,
		function applyMechanicAreaTask(task) {
			const patrolTiles: CoordsXY[] = [tileToWorldXY(task.exit.exitTileX, task.exit.exitTileY)];
			patrolTiles.push(tileToWorldXY(task.exit.frontTileX, task.exit.frontTileY));
			task.member.patrolArea.add(patrolTiles);
			if (canTeleportMechanic(task.member)) {
				const id = task.member.id;
				if (null !== id) {
					teleportQueue.push({
						id: id,
						x: task.exit.frontTileX * 32 + 16,
						y: task.exit.frontTileY * 32 + 16,
						z: task.exit.frontZ,
					});
					processTeleportQueue();
				}
			}
		},
		onComplete,
	);
};

// Builds the ordered tile list entertainers patrol: path tiles, plus queue
// tiles too if the "Queue" toggle is on, preserving the original graph traversal
// visitation order across both.
const getEntertainerTiles = function getEntertainerTiles(includeQueue: boolean): PathTileInfo[] {
	if (includeQueue) {
		return lastAllPathTiles;
	}
	return lastAllPathTiles.filter(function isNotQueueTile(t) {
		return !t.isQueue;
	});
};

// Recomputes which currently-hired handymen should be cleanup vs gardening
// handymen and (re-)applies their orders accordingly. A handyman's
// cleanup/gardening purpose is only set once, at hire time (via
// staffOrders), so without this, handymen hired before the needed
// cleanup/gardening tile split changed would keep their original purpose
// forever, and Assign would build patrol areas for the wrong number of
// cleanup/gardening handymen. This reassigns capabilities for every hired
// handyman - not just newly hired ones - every time Assign runs, splitting
// the currently hired handymen (oldest first, for a stable/consistent
// result) between cleanup and gardening in proportion to the needed counts.
const reassignHandymenOrders = function reassignHandymenOrders(): void {
	const handymen = getStaffByType("handyman").toSorted(function byIdAscending(a, b) {
		return (a.id ?? 0) - (b.id ?? 0);
	});
	if (0 === handymen.length) {
		return;
	}

	const cleanupNeeded = handymenCleanupNeededStore.get();
	const gardeningNeeded = handymenGardeningNeededStore.get();
	const totalNeeded = cleanupNeeded + gardeningNeeded;

	let cleanupCount: number = handymen.length;
	if (0 < totalNeeded) {
		cleanupCount = Math.round(handymen.length * (cleanupNeeded / totalNeeded));
	}
	cleanupCount = Math.max(0, Math.min(handymen.length, cleanupCount));

	for (let i = 0; i < handymen.length; i++) {
		const member = handymen[i] as Handyman;
		let desiredOrders = HANDYMAN_ORDERS_GARDENING;
		if (i < cleanupCount) {
			desiredOrders = HANDYMAN_ORDERS_CLEANUP;
		}
		if (member.orders !== desiredOrders) {
			member.orders = desiredOrders;
		}
	}
};

// Handles the "Assign" button: (re-)builds every staff type's patrol areas
// from the most recently scanned tiles, and teleports one staff member to
// the start of each new area. Only deals with already-hired staff; use
// "Adjust staff count" first to hire/fire staff to match the Needed counts.
// Assigns patrol areas for handymen, guards and entertainers (not mechanics).
// Used by both the manual Assign button and automatic mode; mechanics are handled
// separately (manual: assignMechanics; auto: adjustAndAssignAutoMechanics) so auto
// mode never clears/re-assigns already-placed mechanics.
export const assignHandymenGuardsEntertainers = function assignHandymenGuardsEntertainers(
	onComplete: () => void,
): void {
	const next = function next(): void {
		stepIndex++;
		if (stepIndex < steps.length) {
			steps[stepIndex]();
		} else {
			onComplete();
		}
	};

	const steps: (() => void)[] = [
		function assignHandymenStep() {
			if (!handymenEnabledStore.get()) {
				next();
				return;
			}
			reassignHandymenOrders();
			let remaining = 2;
			const done: () => void = function done() {
				remaining--;
				if (0 >= remaining) {
					setProgress(PROGRESS_HANDYMEN_DONE);
					next();
				}
			};
			setStatus(t("status.assigningHandymen"));
			assignConsecutiveAreas({
				members: getHandymenByPurpose("cleanup"),
				orderedTiles: lastAllPathTiles,
				tilesPerStaff: handymenTilesPerStaffStore.get(),
				onComplete: done,
			});
			assignGardeningAreas(getHandymenByPurpose("gardening"), done);
		},
		function assignGuardsStep() {
			if (guardsEnabledStore.get()) {
				setStatus(t("status.assigningGuards"));
				assignConsecutiveAreas({
					members: getStaffByType("security"),
					orderedTiles: lastAllPathTiles.filter(function isNotQueue(t) {
						return !t.isQueue;
					}),
					tilesPerStaff: guardsTilesPerStaffStore.get(),
					onComplete: function onGuardsAssigned() {
						setProgress(PROGRESS_GUARDS_DONE);
						next();
					},
				});
			} else {
				setProgress(PROGRESS_GUARDS_DONE);
				next();
			}
		},
		function assignEntertainersStep() {
			if (entertainersEnabledStore.get()) {
				setStatus(t("status.assigningEntertainers"));
				assignEntertainerAreas({
					members: getStaffByType("entertainer"),
					orderedTiles: getEntertainerTiles(entertainersIncludeQueueStore.get()),
					perArea: entertainersPerAreaStore.get(),
					onComplete: function onEntertainersAssigned() {
						setProgress(PROGRESS_ENTERTAINERS_DONE);
						next();
					},
				});
			} else {
				setProgress(PROGRESS_ENTERTAINERS_DONE);
				next();
			}
		},
	];

	let stepIndex = 0;
	steps[0]();
};

export const assignStaff = function assignStaff(onComplete?: () => void): void {
	const finish: () => void = function finish() {
		setProgress(1);
		setStatus(
			staffAdjustmentErrors.length > 0
				? `Completed with ${staffAdjustmentErrors.length} staff action error(s): ${staffAdjustmentErrors[0]}`
				: t("status.done"),
		);
		if (onComplete) {
			onComplete();
		}
	};
	assignHandymenGuardsEntertainers(function onHandymenGuardsEntertainersAssigned() {
		if (mechanicsEnabledStore.get()) {
			setStatus(t("status.assigningMechanics"));
			assignMechanics(finish);
		} else {
			finish();
		}
	});
};
