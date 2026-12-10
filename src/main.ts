import { hydrateStaffSettings } from "./settings";
import { initAuto } from "./auto";
import { openWindow } from "./ui";
import { t } from "./i18n";

const main = function main(): void {
	if ("undefined" !== typeof ui) {
		ui.registerMenuItem(t("menu.title"), function openStaffManagerWindow() {
			openWindow();
		});
	}
	hydrateStaffSettings();
	initAuto();
};

registerPlugin({
	name: "Staff Manager",
	version: STAFF_MANAGER_VERSION,
	authors: ["Johannes Holzhäuer"],
	type: "local",
	licence: "MIT",
	minApiVersion: 127,
	targetApiVersion: 127,
	main: main,
});
