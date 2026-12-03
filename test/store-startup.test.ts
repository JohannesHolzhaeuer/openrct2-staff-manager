import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const testGlobal = globalThis as unknown as {
	context?: {
		sharedStorage: {
			get: (key: string, fallback: unknown) => unknown;
		};
	};
};

beforeEach(() => {
	vi.resetModules();
	testGlobal.context = {
		sharedStorage: {
			get: (): never => {
				throw new Error("storage unavailable");
			},
		},
	};
});

afterEach(() => {
	delete testGlobal.context;
	vi.resetModules();
});

describe("auto setting startup", () => {
	it("uses the default when shared storage cannot be read", async () => {
		const { autoEnabledStore } = await import("../src/store");
		expect(autoEnabledStore.get()).toBe(false);
	});
});
