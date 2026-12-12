import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	ducksEnabledStore,
	guardsEnabledStore,
	guardsTilesPerStaffStore,
	maximumDuckCountStore,
	waterTilesPerDuckStore,
} from "../src/store";
import { hydrateStaffSettings, resetStaffSettingsForTests } from "../src/settings";
import { resetGameContext, setGameContext } from "../src/game";
import { FakeContext } from "./fake-context";

let ctx: FakeContext = new FakeContext();

beforeEach(() => {
	ctx = new FakeContext();
	setGameContext(ctx);
	guardsTilesPerStaffStore.set(16);
	waterTilesPerDuckStore.set(10);
	maximumDuckCountStore.set(200);
	ducksEnabledStore.set(true);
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

	it("rejects non-number, non-integer and below-minimum stored values", () => {
		ctx.settings.set("staffManager.settings.v2.guardDensity", "42");
		ctx.settings.set("staffManager.settings.v2.duckDensity", 42.5);
		ctx.settings.set("staffManager.settings.v2.maximumDuckCount", -5);
		hydrateStaffSettings();
		expect(guardsTilesPerStaffStore.get()).toBe(16);
		expect(waterTilesPerDuckStore.get()).toBe(10);
		expect(maximumDuckCountStore.get()).toBe(200);
	});

	it("hydrates only once", () => {
		ctx.settings.set("staffManager.settings.v2.guardDensity", 42);
		hydrateStaffSettings();
		ctx.settings.set("staffManager.settings.v2.guardDensity", 63);
		hydrateStaffSettings();
		expect(guardsTilesPerStaffStore.get()).toBe(42);
	});

	it("hydrates valid booleans and ignores invalid stored types", () => {
		ctx.settings.set("staffManager.settings.v2.guardsEnabled", false);
		ctx.settings.set("staffManager.settings.v2.entertainersEnabled", "yes");
		hydrateStaffSettings();
		expect(guardsEnabledStore.get()).toBe(false);
	});

	it("falls back when shared storage cannot be read", () => {
		ctx.getSetting = () => {
			throw new Error("storage unavailable");
		};
		expect(() => hydrateStaffSettings()).not.toThrow();
		expect(guardsTilesPerStaffStore.get()).toBe(16);
	});

	it("persists subsequent changes with the versioned key", () => {
		hydrateStaffSettings();
		guardsTilesPerStaffStore.set(27);
		expect(ctx.settings.get("staffManager.settings.v2.guardDensity")).toBe(27);
	});

	it("keeps staffing usable when shared storage cannot be written", () => {
		ctx.setSetting = () => {
			throw new Error("storage unavailable");
		};
		hydrateStaffSettings();
		expect(() => guardsTilesPerStaffStore.set(27)).not.toThrow();
		expect(guardsTilesPerStaffStore.get()).toBe(27);
	});

	it("does not keep writing after its test reset unsubscribes", () => {
		hydrateStaffSettings();
		resetStaffSettingsForTests();
		guardsTilesPerStaffStore.set(99);
		expect(ctx.settings.has("staffManager.settings.v2.guardDensity")).toBe(false);
	});

	it("rejects duck settings beyond the limits", () => {
		ctx.settings.set("staffManager.settings.v2.duckDensity", 1000);
		ctx.settings.set("staffManager.settings.v2.maximumDuckCount", 6401);
		hydrateStaffSettings();
		expect(waterTilesPerDuckStore.get()).toBe(10);
		expect(maximumDuckCountStore.get()).toBe(200);
	});

	it("hydrates and persists duck settings", () => {
		ctx.settings.set("staffManager.settings.v2.duckDensity", 7);
		ctx.settings.set("staffManager.settings.v2.maximumDuckCount", 321);
		ctx.settings.set("staffManager.settings.v2.ducksEnabled", false);
		hydrateStaffSettings();
		expect(waterTilesPerDuckStore.get()).toBe(7);
		expect(maximumDuckCountStore.get()).toBe(321);
		expect(ducksEnabledStore.get()).toBe(false);

		waterTilesPerDuckStore.set(11);
		maximumDuckCountStore.set(333);
		ducksEnabledStore.set(true);
		expect(ctx.settings.get("staffManager.settings.v2.duckDensity")).toBe(11);
		expect(ctx.settings.get("staffManager.settings.v2.maximumDuckCount")).toBe(333);
		expect(ctx.settings.get("staffManager.settings.v2.ducksEnabled")).toBe(true);
	});
});
