import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hydrateStaffSettings, resetStaffSettingsForTests } from "../src/settings";
import { resetGameContext, setGameContext } from "../src/game";
import { FakeContext } from "./fake-context";
import { guardsTilesPerStaffStore } from "../src/store";

let ctx: FakeContext = new FakeContext();

beforeEach(() => {
	ctx = new FakeContext();
	setGameContext(ctx);
	guardsTilesPerStaffStore.set(16);
	resetStaffSettingsForTests();
});

afterEach(() => {
	resetStaffSettingsForTests();
	resetGameContext();
});

describe("staff settings persistence", () => {
	it("hydrates a valid stored value before subscribing", () => {
		ctx.settings.set("staffManager.settings.v2.guardDensity", 42);
		hydrateStaffSettings();
		expect(guardsTilesPerStaffStore.get()).toBe(42);
	});

	it("accepts the zero density allowed by the UI", () => {
		ctx.settings.set("staffManager.settings.v2.guardDensity", 0);
		hydrateStaffSettings();
		expect(guardsTilesPerStaffStore.get()).toBe(0);
	});

	it("rejects out-of-range values", () => {
		ctx.settings.set("staffManager.settings.v2.guardDensity", 1000);
		hydrateStaffSettings();
		expect(guardsTilesPerStaffStore.get()).toBe(16);
	});

	it("persists subsequent changes with the versioned key", () => {
		hydrateStaffSettings();
		guardsTilesPerStaffStore.set(27);
		expect(ctx.settings.get("staffManager.settings.v2.guardDensity")).toBe(27);
	});

	it("does not keep writing after its test reset unsubscribes", () => {
		hydrateStaffSettings();
		resetStaffSettingsForTests();
		guardsTilesPerStaffStore.set(99);
		expect(ctx.settings.has("staffManager.settings.v2.guardDensity")).toBe(false);
	});
});
