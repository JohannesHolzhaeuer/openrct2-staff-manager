import {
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
} from "../src/config";
import { describe, expect, it } from "vitest";

describe("config defaults", () => {
	it("handymen tiles per staff", () => {
		expect(DEFAULT_HANDYMEN_TILES_PER_STAFF).toBe(8);
	});
	it("handymen mower tiles per staff", () => {
		expect(DEFAULT_HANDYMEN_MOWER_TILES_PER_STAFF).toBe(256);
	});
	it("guards tiles per staff", () => {
		expect(DEFAULT_GUARDS_TILES_PER_STAFF).toBe(16);
	});
	it("entertainers tiles per staff", () => {
		expect(DEFAULT_ENTERTAINERS_TILES_PER_STAFF).toBe(16);
	});
	it("entertainers per area", () => {
		expect(DEFAULT_ENTERTAINERS_PER_AREA).toBe(2);
	});
	it("entertainers include queue", () => {
		expect(DEFAULT_ENTERTAINERS_INCLUDE_QUEUE).toBe(true);
	});
	it("water tiles per duck and maximum ducks", () => {
		expect(DEFAULT_WATER_TILES_PER_DUCK).toBe(10);
		expect(DEFAULT_MAXIMUM_DUCK_COUNT).toBe(200);
	});
	it("all staff types enabled by default", () => {
		expect(DEFAULT_HANDYMEN_ENABLED).toBe(true);
		expect(DEFAULT_GUARDS_ENABLED).toBe(true);
		expect(DEFAULT_ENTERTAINERS_ENABLED).toBe(true);
		expect(DEFAULT_MECHANICS_ENABLED).toBe(true);
		expect(DEFAULT_DUCKS_ENABLED).toBe(true);
	});
});
