import type { Translations } from "./types";

// German dictionary. Typed to the same shape as en-GB, so a missing or
// mistyped key fails the TypeScript build.
export const deDE: Translations = {
	"window.title": "Personalverwaltung",
	"menu.title": "Personalverwaltung",

	"parkEntrance.notFound": "Parkeingang: nicht gefunden.",
	"parkEntrance.paths": "Wege",
	"parkEntrance.queues": "Warteschlangen",
	"parkEntrance.garden": "Garten",
	"parkEntrance.rideExits": "Ausgänge",
	"parkEntrance.ownedTiles": "Grundstücksfliesen",
	"parkEntrance.water": "Wasser",
	"parkEntrance.tooltip":
		"Zusammenfassung der letzten Kartenabtastung: Weg-, Warteschlangen-, Garten-, Fahrgeschäftsausgangs-, Grundstücks- und Wasserfliesen. Aktualisiert durch Personalanzahl anpassen/Zuweisen.",

	"applyMessage.tooltip": "Reserviert für Statusmeldungen nach Personalanzahl anpassen/Zuweisen.",
	"apply.preview": "Vorschau: {0} einstellen, {1} entlassen, bis zu {2} neu zuweisen.",
	"confirm.title": "Personalanpassung bestätigen",
	"confirm.fireWarning":
		"Diese Anpassung entlässt {0} Personalmitglied(er). Erst nach Bestätigung wird Personal verändert.",
	"confirm.cancel": "Abbrechen",
	"confirm.adjust": "{0} entlassen und anpassen",
	"progress.tooltip": "Fortschritt des laufenden Vorgangs Personalanzahl anpassen/Zuweisen.",

	"auto.on": "Automatische Zuweisung ist AN",
	"auto.off": "Automatische Zuweisung ist AUS",
	"auto.tooltip":
		"Den Park automatisch neu scannen und Personal sowie Enten abgleichen, sobald sich Wege, Fahrgeschäfte, Ausgänge, der Parkeingang, Grundstücke oder der Wasserstand ändern.",

	"status.assigningHandymen": "Hausmeister werden zugewiesen...",
	"status.assigningGuards": "Wachleute werden zugewiesen...",
	"status.assigningEntertainers": "Entertainer werden zugewiesen...",
	"status.assigningMechanics": "Mechaniker werden zugewiesen...",
	"status.adjusting": "Personalanzahl wird angepasst...",
	"status.done": "Fertig",
	"status.scanning": "Der Park wird gescannt...",
	"status.reconciling": "Personal wird mit dem Park abgeglichen...",
	"status.autoError": "Automatische Personalzuweisung konnte nicht abgeschlossen werden",
	"status.duckError": "Entenbestand konnte nicht aktualisiert werden",

	"button.adjustAndAssign": "Anpassen und zuweisen",
	"button.adjustAndAssign.tooltip":
		"Zeigt zuerst eine Vorschau und verlangt Bestätigung vor Entlassungen. Passt die Personalanzahl an, behält passende Positionen und ändert nur tatsächlich abweichende Patrouillenflächen.",

	"staffGroup.enabled": "Aktiviert",
	"staffGroup.enabledTooltip":
		"Ob dieser Personaltyp verwaltet wird. Deaktivieren setzt Bedarf auf null und lässt vorhandenes Personal bei Anpassen und zuweisen sowie beim automatischen Abgleich unverändert.",
	"staffGroup.handymen.title": "Hausmeister",
	"staffGroup.guards.title": "Wachen",
	"staffGroup.mechanics.title": "Mechaniker",
	"staffGroup.entertainers.title": "Maskottchen",
	"staffGroup.entertainers.enabledTooltip":
		"Ob Maskottchen verwaltet werden. Deaktivieren setzt Bedarf auf null und lässt vorhandene Maskottchen bei Anpassen und zuweisen sowie beim automatischen Abgleich unverändert.",
	"staffGroup.ducks.title": "Enten",
	"staffGroup.ducks.enabledTooltip":
		"Ob Enten verwaltet werden. Deaktivieren setzt Benötigt auf null; die nächste bestätigte Anpassung oder der nächste automatische Abgleich entfernt alle Enten.",

	"spinnerLabel.cleanup": "Reinigung",
	"spinnerLabel.gardening": "Gartenarbeit",
	"spinnerLabel.tilesPerStaff": "Fliesen / Personal",
	"spinnerLabel.staffPerArea": "Personal / Bereich",
	"spinnerLabel.waterTilesPerDuck": "Wasser / Ente",
	"spinnerLabel.maximumDucks": "Maximale Entenzahl",
	"checkbox.queue": "Warteschlange",

	"tooltip.handymenCleanupSpinner":
		"Die Anzahl der Weg-/Warteschlangenfliesen, die ein für Reinigung eingeteilter Hausmeister patrouillieren soll (Fliesen pro Personal). Wird verwendet, um zu berechnen, wie viele Reinigungs-Hausmeister benötigt werden.",
	"tooltip.handymenGardeningSpinner":
		"Die Anzahl der Gartenfliesen (Fliesen, die gemäht oder bewässert werden müssen), die ein für Gartenarbeit eingeteilter Hausmeister patrouillieren soll (Fliesen pro Personal). Wird verwendet, um zu berechnen, wie viele Garten-Hausmeister benötigt werden.",
	"tooltip.guardsSpinner":
		"Die Anzahl der einfachen Wegfliesen (ohne Warteschlangenfliesen), die eine Wache patrouillieren soll (Fliesen pro Personal). Wird verwendet, um zu berechnen, wie viele Wachen benötigt werden.",
	"tooltip.entertainersTilesSpinner":
		"Die Anzahl der Wegfliesen (und, falls das Warteschlangen-Kästchen aktiviert ist, Warteschlangenfliesen), die ein Maskottchen patrouillieren soll (Fliesen pro Personal). Wird verwendet, um zu berechnen, wie viele Maskottchen benötigt werden.",
	"tooltip.entertainersPerAreaSpinner":
		"Die Anzahl der Maskottchen, die pro Patrouillenbereich zugewiesen werden; mehr als 1 lässt Bereiche überlappen, damit die Fliesen-pro-Personal-Dichte erhalten bleibt.",
	"tooltip.entertainersQueueCheckbox":
		"Ob Maskottchen zusätzlich zu einfachen Wegfliesen auch Warteschlangenfliesen patrouillieren.",
	"tooltip.ducksSpinner":
		"Wasserfliesen im Parkeigentum pro Ente. Benötigt wird pro Gewässer aufgerundet und durch die maximale Entenzahl begrenzt; 0 bedeutet keine Enten. Jedes Gewässer erhält zuerst eine Ente. Alle Enten werden direkt auf dem Wasser platziert, dürfen aber frei schwimmen oder davonfliegen.",
	"tooltip.maximumDucks":
		"Maximale Gesamtzahl der Enten in allen Gewässern (Standard 200). Jedes Gewässer erhält zuerst eine Ente; wenn das Limit kleiner als die Gewässerzahl ist, hat das Limit Vorrang. 0 entfernt alle Enten.",

	"statRow.hired": "Angestellt",
	"statRow.hired.tooltip": "Die Anzahl des derzeit im Park angestellten Personals dieses Typs.",
	"statRow.current": "Vorhanden",
	"statRow.current.tooltip": "Der aktuelle Entenbestand, einschließlich manuell platzierter Enten.",
	"statRow.needed": "Benötigt",
	"statRow.needed.tooltip":
		'Die Anzahl des Personals dieses Typs, das benötigt wird, um das erreichbare Wegnetz zu patrouillieren, unter der Annahme, dass das Netz in aufeinanderfolgende (zusammenhängende) Abschnitte von jeweils "Fliesen pro Personal" Fliesen aufgeteilt wird.',
	"statRow.difference": "Differenz",
	"statRow.difference.tooltip":
		"Benötigt minus Angestellt: eine positive Zahl bedeutet, dass Personal dieses Typs eingestellt werden muss, eine negative Zahl bedeutet, dass Personal entlassen werden kann.",
};
