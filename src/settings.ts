import {
	ducksEnabledStore,
	entertainersEnabledStore,
	entertainersIncludeQueueStore,
	entertainersPerAreaStore,
	entertainersTilesPerStaffStore,
	guardsEnabledStore,
	guardsTilesPerStaffStore,
	handymenEnabledStore,
	handymenMowerTilesPerStaffStore,
	handymenTilesPerStaffStore,
	maximumDuckCountStore,
	mechanicsEnabledStore,
	waterTilesPerDuckStore,
} from "./store";
import { MAXIMUM_DUCK_COUNT_LIMIT } from "./config";
import { type WritableStore } from "openrct2-flexui";
import { gameContext } from "./game";

const SETTINGS_PREFIX = "staffManager.settings.v2.";

interface NumberSetting {
	key: string;
	store: WritableStore<number>;
	minimum: number;
	maximum: number;
}
interface BooleanSetting {
	key: string;
	store: WritableStore<boolean>;
}

const NUMBER_SETTINGS: NumberSetting[] = [
	{ key: "guardDensity", store: guardsTilesPerStaffStore, minimum: 0, maximum: 999 },
	{ key: "cleanupDensity", store: handymenTilesPerStaffStore, minimum: 0, maximum: 999 },
	{ key: "gardeningDensity", store: handymenMowerTilesPerStaffStore, minimum: 0, maximum: 999 },
	{ key: "entertainerDensity", store: entertainersTilesPerStaffStore, minimum: 0, maximum: 999 },
	{ key: "entertainersPerArea", store: entertainersPerAreaStore, minimum: 0, maximum: 999 },
	{ key: "duckDensity", store: waterTilesPerDuckStore, minimum: 0, maximum: 999 },
	{
		key: "maximumDuckCount",
		store: maximumDuckCountStore,
		minimum: 0,
		maximum: MAXIMUM_DUCK_COUNT_LIMIT,
	},
];
const BOOLEAN_SETTINGS: BooleanSetting[] = [
	{ key: "entertainersIncludeQueue", store: entertainersIncludeQueueStore },
	{ key: "entertainersEnabled", store: entertainersEnabledStore },
	{ key: "guardsEnabled", store: guardsEnabledStore },
	{ key: "handymenEnabled", store: handymenEnabledStore },
	{ key: "mechanicsEnabled", store: mechanicsEnabledStore },
	{ key: "ducksEnabled", store: ducksEnabledStore },
];

let hydrated = false;
let subscriptions: (() => void)[] = [];

const read = function read<T>(key: string, fallback: T): T {
	try {
		return gameContext().getSetting(SETTINGS_PREFIX + key, fallback);
	} catch {
		return fallback;
	}
};

const persistSetting = function persistSetting<T extends number | boolean>(
	store: WritableStore<T>,
	key: string,
): void {
	subscriptions.push(
		store.subscribe(function onSettingChanged(value) {
			try {
				gameContext().setSetting(SETTINGS_PREFIX + key, value);
			} catch {
				// A storage failure must not break staffing.
			}
		}),
	);
};

export const hydrateStaffSettings = function hydrateStaffSettings(): void {
	if (hydrated) {
		return;
	}
	hydrated = true;
	for (const setting of NUMBER_SETTINGS) {
		const stored = read<unknown>(setting.key, setting.store.get());
		if (
			typeof stored === "number" &&
			Number.isInteger(stored) &&
			setting.minimum <= stored &&
			setting.maximum >= stored
		) {
			setting.store.set(stored);
		}
	}
	for (const setting of BOOLEAN_SETTINGS) {
		const stored = read<unknown>(setting.key, setting.store.get());
		if (typeof stored === "boolean") {
			setting.store.set(stored);
		}
	}
	for (const setting of NUMBER_SETTINGS) {
		persistSetting(setting.store, setting.key);
	}
	for (const setting of BOOLEAN_SETTINGS) {
		persistSetting(setting.store, setting.key);
	}
};

// Local plugins reload per park, so main.ts handles fresh hydration on startup.

// Test seam only: storage, like the game map, is replaced between test cases.
export const resetStaffSettingsForTests = function resetStaffSettingsForTests(): void {
	for (const unsubscribe of subscriptions) {
		unsubscribe();
	}
	subscriptions = [];
	hydrated = false;
};
