import { hydrateStaffSettings } from "./settings";
import { initAuto } from "./auto";
import { openWindow } from "./ui";

const main = function main(): void {
	if ("undefined" !== typeof ui) {
		ui.registerMenuItem("Staff Manager", function openStaffManagerWindow() {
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
	minApiVersion: 122,
	targetApiVersion: 124,
	main: main,
});
