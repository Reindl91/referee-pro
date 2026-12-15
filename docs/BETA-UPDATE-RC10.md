# RefPro 0.18.0-rc.10 · Historische Spielpläne

RP-014 schließt an den Excel-Spielplanabgleich an. Fehlt im gemeinsamen Cache eine Begegnung, merkt RefPro die passenden offiziellen Spielpläne vor. Öffne in der Statistik „Spieldaten vervollständigen“, um den Fortschritt zu sehen. Bei eindeutigen Treffern erscheinen die verifizierten Spieldaten automatisch. Für mehrere plausible Begegnungen gibt es eine Auswahl. Persönliche Angaben, Honorare, Kilometer, Abrechnungen und Anhänge bleiben erhalten. Bei einem normalen Neustart oder einer Rückkehr aus dem Hintergrund setzt die App die Nachprüfung fort. Eine erneute Einfuhr der Tabellen ist nicht erforderlich.

## Quellen und Beispielspiele

Die öffentlichen DEB-LIVE-Seiten für DNL, DEB U17, Oberliga Süd und BEV Bayernliga antworteten mit HTTP 200. Die HTML-Seiten enthalten die Wettbewerbe und Divisionen. Der vollständige dynamische Datensatz der angefragten historischen Spiele blieb im öffentlichen Prüfpfad ohne belastbare Spielzeilen. Die Originalantworten für DNL Division 1 belegen, dass die bestehenden Endpunkte des DEB-Workers getrennte Spielplan- und Ergebnisdaten mit offiziellen Spielkennungen liefern. Die archivierten BEV-Originalzeilen belegen zusätzlich die Bayernliga-Integration. Die vorliegenden Originalantworten belegen keine der sechs angefragten Begegnungen eindeutig.

| Datum | Excel-Angabe | Zu prüfende offizielle Quellen | Ergebnis |
| --- | --- | --- | --- |
| 06.12.2026 | Garmisch-Partenkirchen, DNL | DNL-Gruppen und Saisonphasen | Keine eindeutige Begegnung belegt |
| 05.12.2026 | Bad Tölz, U17 | DEB U17 und BEV U17, solange der Verband offen ist | Keine eindeutige Begegnung belegt |
| 29.11.2026 | Garmisch-Partenkirchen, U17 | DEB U17 und BEV U17, solange der Verband offen ist | Keine eindeutige Begegnung belegt |
| 04.09.2026 | Miesbach, BYL | BEV Bayernliga Senioren | Keine eindeutige Begegnung belegt |
| 19.08.2026 | Eisstadion Bad Tölz, Oberliga | Oberliga, gegebenenfalls Vorbereitungsspielplan | Kein verifizierter Vorbereitungsspielplan für diesen Termin |
| 16.08.2026 | ROFA-Stadion, DNL | DNL, gegebenenfalls Vorbereitungsspielplan | Kein verifizierter Vorbereitungsspielplan für diesen Termin |

Die Regressionen verwenden die veröffentlichte Garmischer U17-Paarung vom 12.12.2026 sowie Originalantworten für DNL 22653. Der öffentliche Quellenzugriff und die lokale Prüfung belegen die Formate. Der authentifizierte Abruf der sechs Beispiele muss nach Bereitstellung im isolierten Worker überprüft werden. [DNL](https://deb-online.live/liga/herren/u20-dnl/?divisionId=22653) · [U17](https://deb-online.live/liga/herren/u17/?divisionId=21353) · [Oberliga Süd](https://deb-online.live/liga/herren/oberliga-sued/?divisionId=21614) · [BEV Bayernliga](https://deb-online.live/liga/lev/bev/senioren/?divisionId=21620)

## Abruf, Speicherung und Kontingente

- Die App übermittelt nur Monat und bekannte Wettbewerbskriterien. Benutzerdaten, Namen, Eishallen, persönliche Einteilungen und Excel-Rohdaten werden für die Archivwarteschlange nicht übertragen. Der Worker akzeptiert ausschließlich die konfigurierte DEB-LIVE-Wettbewerbsliste.
- Externe Aufträge werden nach Saison, Wettbewerb und Modus dedupliziert. Ein vorhandener Auftrag oder gespeicherter Datensatz steht allen berechtigten Konten zur Verfügung. Benötigt ein Wettbewerb eine historische Aktualisierung, kann dieselbe Antwort auch seine reguläre Aktualisierung erfüllen. Ergebnisse liefern unter anderem Tore und Drittelergebnisse. Die Spielplanansicht ergänzt Uhrzeit und Halle, soweit veröffentlicht. Die Adress- und Logo-Zuordnung bleibt in den vorhandenen Komponenten.
- Pro kaltem Wettbewerb fallen planmäßig bis zu zwei Aufrufe an, je einer für Ergebnisse und Spielplan. Bei den sechs Beispielen umfasst die Vorauswahl anhand der angegebenen Merkmale und des aktuellen Katalogs 23 verschiedene Divisionen. Das ergibt bei vollständig leerem Archiv bis zu 46 erfolgreiche Aufrufe. Wiederverwendbare Daten reduzieren diesen Wert. Fehler können spätere, begrenzte Wiederholungen erfordern. Die Testkonfiguration erlaubt acht gemeinsame Aufrufe je UTC-Tag. Ohne andere Aufträge und Anbieterpausen wären die 46 Aufrufe somit auf mindestens sechs UTC-Tage verteilt. Die vorhandenen RefPro- und Browser-Run-Grenzen gelten weiterhin.
- Das Archiv speichert normalisierte öffentliche Zeilen zentral im vorhandenen Durable Object nach Saison, Quelle und Monat. Es bleibt unabhängig vom rollierenden Spielplan erhalten. Für die Saison ist der Beginn im Juli maßgeblich. Verifizierte abgeschlossene Saisons werden frühestens nach 90 Tagen erneut geprüft, laufende Wettbewerbe nach 14 Tagen. Für Teilantworten gilt ein Prüfintervall von sieben Tagen. Technische Fehler werden mit wachsendem Abstand erneut versucht. Neu vorgemerkte externe Aufträge werden für bis zu 14 Tage verfolgt und können bei späteren App-Aufrufen erneut aktiviert werden.
- Im Archiveintrag ist erkennbar, welche Daten verfügbar sind. Der Client fragt während der aktiven App mit Abstand nach und wendet eindeutige Zuordnungen anschließend lokal an. Im Hintergrund läuft der serverseitige Abruf unabhängig vom iPhone weiter. Die private Zuordnung und Synchronisierung erfolgt, sobald die App wieder aktiv ist.
- Bei einer leeren oder unvollständigen Quellantwort gilt „offizielle Daten nicht verfügbar“. „Keine passende Begegnung“ setzt eine im Cache belegte Abdeckung des Termins voraus. Technische Abruffehler und mehrere plausible Treffer erscheinen separat. Es gibt keinen zuverlässigen Nachweis, dass DEB LIVE alle Vorbereitungsspiele oder alle vergangenen Spielzeiten veröffentlicht.

## Ältere Spielzeiten

Die Standardquellen im Repository sind für 2026/27 verifiziert. Ein eigener Live-Katalog kann zusätzlich mit `DEB_SCHEDULE_SEASON` auf das Kalenderjahr des Saisonbeginns festgelegt werden. Andere Spielzeiten können über `DEB_HISTORY_SOURCES` eingebunden werden. Die Einstellung erwartet dasselbe JSON-Format mit `sources` wie der vorhandene Katalog. Jede historische Quelle braucht eine offiziell bestätigte Wettbewerbsadresse mit `divisionId`, die Wettbewerbsmetadaten und das numerische Feld `season`, beispielsweise `2025` für 2025/26. Eine veröffentlichte Divisions-ID wird nur einer Saison zugeordnet. Die App probiert keine erfundenen Divisions-IDs oder Jahresparameter aus. Bis zur Verifizierung weiterer Saisonquellen bleibt für diese Spielzeiten auch der vorhandene administrative Spielplanimport nutzbar.

## Freigabe und Rücknahme

- Isolierter Feature-Zweig auf rc.9, Ausgangscommit `0474a4e`. Der letzte rc.9-Deployment-Lauf bestand Regression und Chromium, stoppte vor Cloudflare an der Supabase-Verifikation. [Letzter rc.9-Deployment-Lauf](https://github.com/Reindl91/referee-pro/actions/runs/49559712500)
- Die Version wurde in App, Admin, Service Worker, Wiederherstellung und Update-Test auf 0.18.0-rc.10 gesetzt. Die bestehenden isolierten Supabase-Prüfungen bleiben auch für rc.10 aktiv. RP-014 benötigt keine zusätzliche Supabase-Migration.
- Erst nach den bestehenden Live-Prüfungen in der isolierten Umgebung den authentifizierten DEB-/BEV-Abruf, eine reale Quotenpause, die geräteübergreifende Nachprüfung und die sechs Beispieltermine prüfen. Das vollständige Live-Storage-Verfahren bleibt unverändert im vorhandenen Deployment.
- Bei einer Rücknahme den letzten geprüften Pages- und Worker-Stand wieder bereitstellen. Die zusätzliche Archivablage kann unangetastet bleiben. Persönliche Dokumente und Spiel-IDs werden weder durch das Update noch durch eine Rücknahme des Deployments gelöscht.
