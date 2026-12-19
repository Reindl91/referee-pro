# RefPro Beta-Update RP-001 bis RP-005

> Historischer Beta-Stand. Für 0.18.0 gilt [RP-005 in der aktuellen Übersicht](FEEDBACK.md). Es bleiben ausschließlich persönlich erhaltene Coachingberichte.


**Release 0.18.0-rc.4** für den isolierten Beta-Zweig `test/refpro-0.17-isolated`. Grundlage ist der geprüfte Stand `06dce33` aus `feature/rp-001-005`. Der Service Worker lädt den neuen App-Stand unter `refpro-shell-0.18.0-rc.4-10`. [Cloudflare-Beta](https://test-refpro-0-17-isolated.ref-pro-7k9.pages.dev/)

## Umsetzung und Prüfgrenzen

| Punkt | Umsetzung | Prüfgrenze |
| --- | --- | --- |
| RP-001 | Die vorhandenen Felder für Anrede und Titel wurden um einen individuellen Titel ergänzt. Beide Felder sind im Profil und in der Einrichtung freiwillig. Neu erstellte Abrechnungen übernehmen Anrede und Titel samt Profilsnapshot. Neue Steuerberichte berücksichtigen die Angaben ebenfalls. | Die vorhandenen Abrechnungen behalten ihren gespeicherten Stand und die bisherige PDF-Ausgabe. |
| RP-002 | Ein EasyRef-Import oder eine neue Cache-Version während eines laufenden Abgleichs löst einen zusammengefassten Folgeabgleich aus. Die Oberfläche zeigt den Import, laufenden Abgleich, den letzten erfolgreichen Abgleich und die Anzahl offiziell zugeordneter EasyRef-Spiele. Die Spielkarten unterscheiden Wartezustand, fehlende Begegnung, nötige Auswahl und gestörten Abruf. | Der konkrete Vorgang im gemeldeten Benutzerkonto war über die verfügbaren Daten nicht reproduzierbar. |
| RP-003 | Private Standardstrecken übernehmen getrennte Kilometer und Fahrzeiten, Summen, Quelle und Änderungszeitpunkt. Das gilt auch rückwirkend für künftige Einteilungen mit fehlenden Angaben. Bekannte Hallen werden über die gemeinsame Stadionkennung oder eindeutige Adresse erkannt. Bei neuem Startort wird die alte Strecke zur Prüfung markiert. | Die Streckenberechnung erfolgt bei Bedarf über die vorhandenen Kartenlinks mit manueller Übernahme. In diesem Beta-Stand ist keine serverseitige Straßenentfernungs-API aktiv. |
| RP-004 | Planung je Spielklasse und Spiel, kompakter Zeitplan im Spiel, getrennte erfasste Stadionzeiten und Monats-, Saison- sowie Spielklassenwerte. Der Stundenverdienst wird aus Summen berechnet. Gemeinsame Fahrten zählen einmal und überschneidende Stadionintervalle werden vereinigt. | Automatisch zusammengefasst werden nur zeitlich überlappende Aufenthalte mit derselben gespeicherten Route. Für andere gemeinsam gefahrene Einsätze gibt es die bestehende Funktion „Gemeinsame Fahrt am Spieltag“. |
| RP-005 | Fiktive bzw. anonymisierte Coachingbögen lassen sich als JPEG, PNG, HEIC/HEIF oder PDF einem Coaching und optional einem Spiel zuordnen. Mehrfachauswahl, Bildzoom, PDF-Vorschau, Umbenennen, Teilen oder Download und Löschung sind verfügbar. Die existierende private Synchronisation speichert identische Dateibytes pro Konto nur einmal. | Die HEIC-Vorschau und PDF-Einbettung hängen vom Gerät ab. Der Download des Originals bleibt verfügbar. Ein Test über die Dateien-App und Fotomediathek auf einem echten iPhone steht aus. |

### Ursache des verzögerten Abgleichs

Der Scheduler reichte während einer laufenden Prüfung dasselbe Promise zurück. Traf in dieser Zeit ein EasyRef-Import oder eine Rückmeldung über einen aktualisierten Cache ein, wurde kein Folgeabgleich zugesichert. Der Browser-Regressionstest simuliert genau diese Reihenfolge und prüft, dass der zweite Durchlauf die inzwischen hinzugefügte Einteilung sieht. Der bestehende Ende-zu-Ende-Browsertest verwendet eine veröffentlichte U17-Begegnung in einem gespeicherten, pausierten Cache und prüft Zuordnung, Honorar und Abruf auf einem zweiten Gerät. Der Fix fordert keinen zusätzlichen Browser-Run-Abruf an. Er verwendet weiterhin die bestehenden Sperrzeiten und die gemeinsame Cache-Strecke.

Im privaten Konto können zusätzlich die Ladezeit des relevanten DEB-/BEV-Spielplans, die Verfügbarkeit auf dem Gerät und tatsächlich mehrdeutige Spielpaarungen Einfluss haben. Die Lesekontrolle im isolierten Beta-Projekt zeigte drei Workspaces mit dauerhaft gespeichertem Spielplanabgleich und offiziellen Einteilungen sowie keine gemeldeten Kontosynchronisationsfehler in den letzten 24 Stunden. Die aggregierten Werte erlauben keine Aussage über den konkreten Importvorgang.

## Prüfung und Datenwirkung

- Profil-, Fahrt- und Coachingdaten bleiben im vorhandenen Workspace des jeweiligen Benutzerkontos. Neue Felder sind optional. Für das Update wurden keine SQL-Migration, neue Buckets oder zusätzliche Anbieter eingeführt.
- Die Dateiprüfung akzeptiert beim Coaching nur Dateisignaturen der vorgesehenen Formate und bereinigt Dateinamen. Große Bilder werden möglichst verkleinert. Die vorhandene Grenze von 50 MiB pro Datei und das Kontolimit gelten weiter. Identische Inhalte desselben Kontos werden im bestehenden privaten Storage nach Hash referenziert.
- Löschungen entfernen die Referenz aus dem synchronisierten Konto. Sobald keine weitere Datei auf denselben Inhalt verweist, greift die vorhandene Storage-Bereinigung. Eine vorübergehend offline befindliche eigene Sitzung übernimmt die Löschung beim nächsten Abgleich. Exportierte Kopien verbleiben beim Besitzer.
- Bestehende Schutzregeln für abgeschlossene, abgerechnete und manuell abweichende Fahrten bleiben wirksam. Für den Zeitplan gelten 60 + 120 Minuten für Nachwuchs und 90 + 135 Minuten für Oberliga. Weitere Klassen können individuell konfiguriert werden. Fehlende Zeiten erscheinen als offen.
- Die Storage- und Kontotrennung wurde mit den bestehenden lokalen SQL-/Worker-Tests und mit fiktiven Browsersitzungen überprüft. Die isolierte Supabase-Instanz meldete einen privaten Dokumentenbucket. Die laufende Beta blieb während der Tests in Einladungsbetrieb. Es wurden dort keine Testkonten oder Dokumente angelegt.
- Es entstehen keine neuen Dienste, laufenden Gebühren oder zusätzlichen Browser-Run-Abrufe. Coachingdateien beanspruchen das bisherige private Speicherkontingent. Zu den Kartenanbietern gehen Adressen nur beim ausdrücklich ausgeführten Öffnen einer Route.
- Der Release ist für die isolierte Cloudflare-Beta vorgesehen. Die Freigabe ändert keine Registrierungseinstellungen und benötigt keine Migration. Die Abnahme auf einem echten iPhone steht weiterhin aus.

### Funktionstest-Abdeckung

| Szenarien aus dem Auftrag | Nachweis |
| --- | --- |
| 1–6 Anmeldung, Registrierung, optionale Namensangaben, neue und alte Abrechnung | Browser mit fiktiven Beta-Sitzungen, Einladungs- und Authentifizierungsfixtures. Neuer und archivierter PDF-Namensstand gesondert geprüft. |
| 7–10 EasyRef, späterer Abgleich, Liefer- und Zuordnungsfehler, manuelle Korrekturen | Browser mit Legacy-Worker-Spielpaarung und pausiertem U17-Cache, Regression für Imports während eines laufenden Abgleichs, Matching- und Gebühren-Tests. Kein Zugriff auf den privaten Kalender des betroffenen Kontos. |
| 11–16 neue und bekannte Hallen, Streckenübernahme, Änderungen und Startadresse | Streckentests und vorhandene Browserabläufe; nachträgliche Übernahme asymmetrischer Fahrzeiten, abweichende und abgerechnete Fahrten sowie Adresswechsel in den neuen Regressionen. |
| 17–22 Nachwuchs, Oberliga, Doppelspiel, Mitternacht, offene Zeit und Stundenverdienst | Rechentests und kompakte Oberliga-Planung im Browser. |
| 23–28 Coaching-Screenshot, PDF, mehrere Dateien, Öffnen und Löschung, zwei Sitzungen, Zugriffsschutz | Browser mit fiktiven Dokumenten, privaten Storage-Fixtures, getrennten Sitzungen, Hash-Deduplizierung und verweigertem Zugriff durch ein zweites Konto. |
| 29–30 Hell-/Dunkelmodus und vorhandene Kernfunktionen | iPhone-Viewport und Desktop-Viewport mit getrennten Browsersitzungen sowie bestehende Browser-, SQL-, Worker- und App-Regressionen. Echtes Safari/PWA und Live-Storage für diese Änderung stehen aus. |

## Geänderte Dateien

- Profil, Einrichtung und Namensformatierung in `assets/app17.js`, `assets/setup17.js`, `assets/data17.js`, `assets/reports17.js` und `index.html`.
- EasyRef-Abgleich in `assets/features17.js`.
- Strecken und Zeitstatistik in `assets/trips17.js`, `assets/time19.js` und `assets/statistics18.js`.
- Coachingbögen, lokale Wiederherstellung und Offline-Bereitstellung in `assets/coaching-files19.js`, `assets/sync17.js` und `sw.js`.
- Regressionen in `tests/beta-updates.test.cjs`, `tests/browser.test.cjs`, `tests/package.json` und CI ohne Deployment in `.github/workflows/refpro-invite-mail-ci.yml`.

## Release Notes für Beta-Tester

- Wenn du möchtest, kannst du Anrede und Titel hinterlegen. Neu erstellte Abrechnungen übernehmen beide Angaben.
- EasyRef-Spiele werden nachträglich abgeglichen, sobald der offizielle Spielplan im gemeinsamen Cache verfügbar ist. In der Spielübersicht siehst du den Fortschritt.
- RefPro übernimmt gespeicherte Hin- und Rückfahrten für bekannte Eishallen. In den Spieldetails findest du deine voraussichtliche Abfahrt, Ankunft und Gesamtabwesenheit.
- Die Statistik zeigt den erfassten und geschätzten Zeitaufwand sowie den Stundenverdienst für Einsätze mit vollständigen Daten.
- Im Coaching kannst du mehrere Fotos oder PDFs privat hinterlegen und auf deinen Geräten aufrufen. Verwende in der geschlossenen Beta bitte nur fiktive oder anonymisierte Bewertungen anderer Personen.
