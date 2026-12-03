import { FakeContext, fakeObjects } from "./fake-context";
import {
	HANDYMAN_ORDERS_CLEANUP,
	STAFF_TYPE_ID_ENTERTAINER,
	STAFF_TYPE_ID_HANDYMAN,
	adjustStaffCounts,
	hireStaff,
	isPluginStaffActionInFlight,
	teleportStaffToTile,
} from "../src/staff";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeMap, fakeStaff } from "./fake-map";
import {
	resetGameContext,
	resetGameMap,
	resetGameObjects,
	setGameContext,
	setGameMap,
	setGameObjects,
} from "../src/game";

let ctx: FakeContext = new FakeContext();

beforeEach(() => {
	ctx = new FakeContext();
	setGameContext(ctx);
	setGameMap(fakeMap({ x: 16, y: 16 }));
	// A loaded entertainer costume, so entertainer hires are possible by default.
	setGameObjects(fakeObjects(["rct2.peep_animations.handyman", "rct2.peep_animations.panda"]));
});

afterEach(() => {
	resetGameContext();
	resetGameMap();
	resetGameObjects();
});

describe("hireStaff", () => {
	it("issues one staffhire action per requested staff member", () => {
		hireStaff(
			{ staffTypeId: STAFF_TYPE_ID_HANDYMAN, orders: HANDYMAN_ORDERS_CLEANUP, countToHire: 3 },
			() => {
				/* noop */
			},
		);
		ctx.runAllTimers();
		expect(ctx.actionsOfType("staffhire")).toHaveLength(3);
	});

	it("passes the staff type and orders through to the game action", () => {
		hireStaff(
			{ staffTypeId: STAFF_TYPE_ID_HANDYMAN, orders: HANDYMAN_ORDERS_CLEANUP, countToHire: 1 },
			() => {
				/* noop */
			},
		);
		ctx.runAllTimers();
		const args = ctx.actionsOfType("staffhire")[0].args;
		expect(args.staffType).toBe(STAFF_TYPE_ID_HANDYMAN);
		expect(args.staffOrders).toBe(HANDYMAN_ORDERS_CLEANUP);
		expect(args.autoPosition).toBe(true);
	});

	it("invokes the completion callback once per hire", () => {
		let completed = 0;
		hireStaff({ staffTypeId: STAFF_TYPE_ID_HANDYMAN, orders: 0, countToHire: 5 }, () => {
			completed++;
		});
		ctx.runAllTimers();
		expect(completed).toBe(5);
	});

	it("hires nothing when zero are requested", () => {
		hireStaff({ staffTypeId: STAFF_TYPE_ID_HANDYMAN, orders: 0, countToHire: 0 }, () => {
			/* noop */
		});
		ctx.runAllTimers();
		expect(ctx.actions).toHaveLength(0);
	});

	it("picks a valid entertainer costume rather than the handyman default", () => {
		hireStaff({ staffTypeId: STAFF_TYPE_ID_ENTERTAINER, orders: 0, countToHire: 1 }, () => {
			/* noop */
		});
		ctx.runAllTimers();
		// Index 1 is the only entertainer ("panda") costume; index 0 is the
		// handyman costume, which the game rejects for entertainers.
		expect(ctx.actionsOfType("staffhire")[0].args.costumeIndex).toBe(1);
	});

	it("tracks an outstanding plugin action and ignores duplicate callbacks", () => {
		const completions: ((result: StaffHireNewActionResult) => void)[] = [];
		ctx.executeAction = (_action, _args, callback): void => {
			completions.push(callback);
		};
		let completed = 0;
		hireStaff({ staffTypeId: STAFF_TYPE_ID_HANDYMAN, orders: 0, countToHire: 1 }, () => {
			completed++;
		});
		expect(isPluginStaffActionInFlight()).toBe(true);
		const complete = completions[0];
		complete({} as StaffHireNewActionResult);
		complete({} as StaffHireNewActionResult);
		expect(completed).toBe(1);
		expect(isPluginStaffActionInFlight()).toBe(false);
	});

	it("converts thrown action failures into callback results", () => {
		ctx.executeAction = (): void => {
			throw new Error("hire failed");
		};
		const results: StaffHireNewActionResult[] = [];
		hireStaff({ staffTypeId: STAFF_TYPE_ID_HANDYMAN, orders: 0, countToHire: 1 }, (r) => {
			results.push(r);
		});
		expect(results[0].errorMessage).toBe("hire failed");
		expect(isPluginStaffActionInFlight()).toBe(false);
	});

	it("stringifies non-Error action failures", () => {
		ctx.executeAction = (): void => {
			throw "hire failed";
		};
		const results: StaffHireNewActionResult[] = [];
		hireStaff({ staffTypeId: STAFF_TYPE_ID_HANDYMAN, orders: 0, countToHire: 1 }, (r) => {
			results.push(r);
		});
		expect(results[0].errorMessage).toBe("hire failed");
	});

	it("skips the hire but still reports completion when no entertainer costume is loaded", () => {
		setGameObjects(fakeObjects(["rct2.peep_animations.handyman"]));
		let completed = 0;
		hireStaff({ staffTypeId: STAFF_TYPE_ID_ENTERTAINER, orders: 0, countToHire: 2 }, () => {
			completed++;
		});
		ctx.runAllTimers();
		// No action is issued, but the counter must stay balanced or the UI
		// would never re-enable.
		expect(ctx.actionsOfType("staffhire")).toHaveLength(0);
		expect(completed).toBe(2);
	});

	it("keeps fire bookkeeping balanced after an exception and late callback", () => {
		const completions: ((result: GameActionResult) => void)[] = [];
		ctx.executeAction = (_action, _args, callback): void => {
			completions.push(callback);
			throw new Error("fire failed");
		};
		setGameMap(
			fakeMap({ x: 8, y: 8 }, {}, { staff: [fakeStaff(1, "handyman", HANDYMAN_ORDERS_CLEANUP)] }),
		);
		adjustStaffCounts();
		completions[0]({});
		expect(isPluginStaffActionInFlight()).toBe(false);
	});
});

describe("hire batching across ticks", () => {
	it("dispatches at most TASKS_PER_TICK actions before yielding to the game loop", () => {
		hireStaff({ staffTypeId: STAFF_TYPE_ID_HANDYMAN, orders: 0, countToHire: 10 }, () => {
			/* noop */
		});
		// The first chunk runs synchronously; the rest must be deferred.
		expect(ctx.actionsOfType("staffhire")).toHaveLength(4);
		expect(ctx.pendingTimers).toBe(1);
	});

	it("spreads the remaining hires over subsequent ticks", () => {
		hireStaff({ staffTypeId: STAFF_TYPE_ID_HANDYMAN, orders: 0, countToHire: 10 }, () => {
			/* noop */
		});
		ctx.runPendingTimers();
		expect(ctx.actionsOfType("staffhire")).toHaveLength(8);
		ctx.runPendingTimers();
		expect(ctx.actionsOfType("staffhire")).toHaveLength(10);
		// Everything is done, so nothing further should be scheduled.
		expect(ctx.pendingTimers).toBe(0);
	});

	it("never schedules a follow-up tick when the work fits in one chunk", () => {
		hireStaff({ staffTypeId: STAFF_TYPE_ID_HANDYMAN, orders: 0, countToHire: 4 }, () => {
			/* noop */
		});
		expect(ctx.actionsOfType("staffhire")).toHaveLength(4);
		expect(ctx.pendingTimers).toBe(0);
	});

	it("uses a non-zero delay so the engine can render between chunks", () => {
		// A delay of 0 would be re-entered within the same tick, defeating the
		// batching entirely (see BATCH_TICK_DELAY).
		hireStaff({ staffTypeId: STAFF_TYPE_ID_HANDYMAN, orders: 0, countToHire: 8 }, () => {
			/* noop */
		});
		expect(ctx.delays.length).toBeGreaterThan(0);
		expect(ctx.delays.every((d) => 0 < d)).toBe(true);
	});
});

describe("teleportStaffToTile", () => {
	it("picks the staff member up and puts them down on the target tile", () => {
		teleportStaffToTile(fakeStaff(7, "handyman"), { x: 3, y: 4, z: 32 });
		ctx.runAllTimers();
		const pickups = ctx.actionsOfType("peeppickup");
		expect(pickups).toHaveLength(2);
		// type 0 = pick up, type 2 = place.
		expect(pickups[0].args.type).toBe(0);
		expect(pickups[1].args.type).toBe(2);
		// The tile coordinates are converted to world coordinates centred on
		// the tile (tile * 32 + 16), which is where the peep is placed.
		expect([pickups[1].args.x, pickups[1].args.y, pickups[1].args.z]).toEqual([
			3 * 32 + 16,
			4 * 32 + 16,
			32,
		]);
	});

	it("does not attempt to place the staff member when the pickup fails", () => {
		ctx.actionResult = { error: 1 };
		teleportStaffToTile(fakeStaff(7, "handyman"), { x: 3, y: 4, z: 32 });
		ctx.runAllTimers();
		expect(ctx.actionsOfType("peeppickup")).toHaveLength(1);
	});

	it("ignores a staff member without an entity id", () => {
		// eslint-disable-next-line unicorn/no-null -- OpenRCT2 uses null for a missing entity id.
		const member = { ...fakeStaff(7, "handyman"), id: null } as unknown as Staff;
		teleportStaffToTile(member, { x: 3, y: 4, z: 32 });
		ctx.runAllTimers();
		expect(ctx.actions).toHaveLength(0);
	});

	it("releases the queue when pickup throws", () => {
		ctx.executeAction = (): void => {
			throw new Error("pickup failed");
		};
		expect(() =>
			teleportStaffToTile(fakeStaff(7, "handyman"), { x: 3, y: 4, z: 32 }),
		).not.toThrow();
		ctx.runAllTimers();
		expect(ctx.pendingTimers).toBe(0);
	});

	it("releases the queue when placement throws", () => {
		ctx.executeAction = (_action, args, callback): void => {
			if ("type" in args && args.type === 2) {
				throw new Error("placement failed");
			}
			callback({});
		};
		expect(() =>
			teleportStaffToTile(fakeStaff(7, "handyman"), { x: 3, y: 4, z: 32 }),
		).not.toThrow();
		ctx.runAllTimers();
		expect(ctx.pendingTimers).toBe(0);
	});

	it("recovers the queue after callbacks never arrive", () => {
		ctx.deferActions = true;
		teleportStaffToTile(fakeStaff(7, "handyman"), { x: 1, y: 1, z: 0 });
		teleportStaffToTile(fakeStaff(8, "handyman"), { x: 2, y: 2, z: 0 });
		ctx.runAllTimers();
		expect(ctx.pendingTimers).toBe(0);

		ctx.deferActions = false;
		teleportStaffToTile(fakeStaff(9, "handyman"), { x: 3, y: 3, z: 0 });
		ctx.runAllTimers();
		const actions = ctx.actionsOfType("peeppickup");
		expect(actions.slice(-2).map((action) => [action.args.type, action.args.id])).toEqual([
			[0, 9],
			[2, 9],
		]);
	});
});
