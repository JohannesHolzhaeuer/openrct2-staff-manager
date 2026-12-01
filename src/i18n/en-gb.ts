import type { Translations } from "./types";

// Canonical/fallback dictionary. Every other language must implement the
// exact same shape (Translations), so the compiler catches missing keys.
export const enGB: Translations = {
	"window.title": "Staff Manager",
	"menu.title": "Staff Manager",

	"parkEntrance.notFound": "Park entrance: not found.",
	"parkEntrance.paths": "Paths",
	"parkEntrance.queues": "Queues",
	"parkEntrance.garden": "Garden",
	"parkEntrance.rideExits": "Ride exits",
	"parkEntrance.ownedTiles": "Owned tiles",
	"parkEntrance.tooltip":
		"Summary of the most recent map scan: path tiles, queue tiles, garden tiles, ride exits and total owned tiles. Refreshed by Adjust staff count/Assign.",

	"applyMessage.tooltip": "Reserved for status messages after Adjust staff count/Assign.",
	"apply.preview": "Adjustment preview: hire {0}, fire {1}, reassign up to {2}.",
	"confirm.title": "Confirm staff adjustment",
	"confirm.fireWarning":
		"This adjustment fires {0} staff member(s), including anyone made surplus by disabled management groups. No staff are changed until you confirm.",
	"confirm.cancel": "Cancel",
	"confirm.adjust": "Fire {0} and adjust",
	"progress.tooltip": "Progress of the running Adjust staff count/Assign pass.",

	"auto.on": "Automatic assignment is ON",
	"auto.off": "Automatic assignment is OFF",
	"auto.tooltip":
		"Automatically re-scan the park and adjust/assign staff whenever a path, ride, exit or park entrance changes.",

	"status.assigningHandymen": "Assigning handymen...",
	"status.assigningGuards": "Assigning guards...",
	"status.assigningEntertainers": "Assigning entertainers...",
	"status.assigningMechanics": "Assigning mechanics...",
	"status.adjusting": "Adjusting staff count...",
	"status.done": "Done",
	"status.scanning": "Scanning the park...",
	"status.reconciling": "Reconciling staff with the park...",
	"status.autoError": "Automatic staff assignment could not be completed",

	"button.adjustAndAssign": "Adjust and assign",
	"button.adjustAndAssign.tooltip":
		"Preview the staffing change first, confirming any firings. Hire or fire every enabled type to match Needed, preserve suitable positions, and apply only patrol-area differences.",

	"staffGroup.enabled": "Enabled",
	"staffGroup.enabledTooltip":
		"Whether this staff type is managed. Unticking sets Needed to zero; the next confirmed adjustment fires its staff.",
	"staffGroup.handymen.title": "Handymen",
	"staffGroup.guards.title": "Guards",
	"staffGroup.mechanics.title": "Mechanics",
	"staffGroup.entertainers.title": "Entertainers",
	"staffGroup.entertainers.enabledTooltip":
		"Whether entertainers are managed. Unticking sets Needed to zero; the next confirmed adjustment fires them.",

	"spinnerLabel.cleanup": "Cleanup",
	"spinnerLabel.gardening": "Gardening",
	"spinnerLabel.tilesPerStaff": "Tiles / Staff",
	"spinnerLabel.staffPerArea": "Staff / Area",
	"checkbox.queue": "Queue",

	"tooltip.handymenCleanupSpinner":
		"The number of pathway/queue tiles a single cleanup-assigned handyman is expected to patrol (tiles per staff). Used to calculate how many cleanup handymen are Needed.",
	"tooltip.handymenGardeningSpinner":
		"The number of gardening tiles (tiles that need mowing or watering) a single gardening-assigned handyman is expected to patrol (tiles per staff). Used to calculate how many gardening handymen are Needed.",
	"tooltip.guardsSpinner":
		"The number of plain pathway tiles (excluding queue tiles) a single guard is expected to patrol (tiles per staff). Used to calculate how many guards are Needed.",
	"tooltip.entertainersTilesSpinner":
		"The number of pathway (and, if the Queue checkbox is on, queue) tiles a single entertainer is expected to patrol (tiles per staff). Used to calculate how many entertainers are Needed.",
	"tooltip.entertainersPerAreaSpinner":
		"The number of entertainers to assign per patrol area; more than 1 makes areas overlap so the tiles-per-staff density is preserved.",
	"tooltip.entertainersQueueCheckbox":
		"Whether entertainers also patrol ride queue tiles, in addition to plain pathway tiles.",

	"statRow.hired": "Hired",
	"statRow.hired.tooltip": "The number of staff of this type currently hired in the park.",
	"statRow.needed": "Needed",
	"statRow.needed.tooltip":
		'The number of staff of this type needed to patrol the reachable pathway network, assuming the network is split into consecutive (contiguous) sections of "tiles per staff" tiles each.',
	"statRow.difference": "Difference",
	"statRow.difference.tooltip":
		"Needed minus Hired: a positive number means staff of this type need to be hired, a negative number means staff can be fired.",
};
