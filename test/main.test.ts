import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// main.ts registers the plugin as a side effect of being imported, and calls
// registerPlugin({ ... main: main }) at module scope. To exercise main()
// without a real game runtime, the OpenRCT2 globals it touches (registerPlugin,
// ui, initAuto's dependencies) are stubbed on globalThis before importing it.
interface TestGlobal {
	registerPlugin?: (metadata: {
		main: () => void;
		minApiVersion: number;
		targetApiVersion: number;
	}) => void;
	ui?: { registerMenuItem: (name: string, callback: () => void) => void };
	context?: {
		sharedStorage: {
			get: (key: string, fallback: unknown) => unknown;
			set: (key: string, value: unknown) => void;
		};
		subscribe: (hook: string, callback: (event: unknown) => void) => { dispose: () => void };
		configuration: { get: (key: string, fallback: string) => string };
	};
}

const testGlobal = globalThis as unknown as TestGlobal;

let capturedMain: (() => void) | undefined = undefined;
let capturedApiVersions: number[] = [];

beforeEach(() => {
	capturedMain = undefined;
	capturedApiVersions = [];
	testGlobal.registerPlugin = (metadata): void => {
		capturedMain = metadata.main;
		capturedApiVersions = [metadata.minApiVersion, metadata.targetApiVersion];
	};
	testGlobal.context = {
		sharedStorage: {
			get: (_key: string, fallback: unknown): unknown => fallback,
			set: (): void => {
				/* no-op */
			},
		},
		subscribe: (): { dispose: () => void } => ({
			dispose: (): void => {
				/* no-op */
			},
		}),
		configuration: {
			get: (_key: string, fallback: string): string => fallback,
		},
	};
});

afterEach(() => {
	delete testGlobal.registerPlugin;
	delete testGlobal.ui;
	delete testGlobal.context;
	vi.doUnmock("../src/ui");
	vi.resetModules();
});

describe("main", () => {
	it("registers the plugin with a main entrypoint on import", async () => {
		await import("../src/main");
		expect(capturedMain).toBeTypeOf("function");
		expect(capturedApiVersions).toEqual([127, 127]);
	});

	it("registers a menu item when the ui global is available", async () => {
		const registerMenuItem = vi.fn();
		testGlobal.ui = { registerMenuItem: registerMenuItem };

		await import("../src/main");
		capturedMain?.();

		expect(registerMenuItem).toHaveBeenCalledTimes(1);
		expect(registerMenuItem).toHaveBeenCalledWith("Staff Manager", expect.any(Function));
	});

	it("opens the staff manager window from the registered menu callback", async () => {
		const openWindow = vi.fn();
		const registerMenuItem = vi.fn();
		vi.doMock("../src/ui", () => ({ openWindow: openWindow }));
		testGlobal.ui = { registerMenuItem: registerMenuItem };

		await import("../src/main");
		capturedMain?.();
		registerMenuItem.mock.calls[0][1]();

		expect(openWindow).toHaveBeenCalledTimes(1);
	});

	it("does not throw and skips menu registration when the ui global is unavailable", async () => {
		delete testGlobal.ui;

		await import("../src/main");
		expect(() => capturedMain?.()).not.toThrow();
	});

	it("hydrates persisted staffing settings before initialising auto mode", async () => {
		const context = testGlobal.context;
		if (context) {
			context.sharedStorage.get = (key: string, fallback: unknown): unknown =>
				"staffManager.settings.v2.guardDensity" === key ? 37 : fallback;
		}
		await import("../src/main");
		capturedMain?.();
		const { guardsTilesPerStaffStore } = await import("../src/store");
		expect(guardsTilesPerStaffStore.get()).toBe(37);
	});
});
