# RP-012 · Spiele über einen DEB-LIVE-Link übernehmen

## Bedienung

Unter **Spiel hinzufügen → Über Spiel-Link hinzufügen** einen offiziellen Spielbericht einfügen und **Spiel übernehmen** wählen. RefPro zeigt die Begegnung und die erkannten Daten. System und Funktion lassen sich prüfen oder auswählen. Vor dem Speichern kann man auch Termin, Mannschaften, Spielklasse, Spielort, Fahrt und Honorar ändern. Bei einem vorliegenden Endergebnis lassen sich die Ergebnisangaben im aufklappbaren Bereich korrigieren. Erst **Spiel speichern** legt einen persönlichen Eintrag an. Die bestehenden Optionen **Aus EasyRef importieren** und **Manuell hinzufügen** bleiben Teil desselben Einstiegs.

Die Zwischenablage kann auf unterstützten Browsern über eine Schaltfläche auf ausdrücklichen Wunsch gelesen werden. Je nach iOS- und Safari-Einstellung muss der Benutzer den Zugriff bestätigen. Das normale Einfügen in das Feld steht ebenfalls zur Verfügung.

## Unterstützte Links und Datenquellen

- Offizielles Format `https://deb-online.live/spielbericht/?gameId=<UUID>&divisionId=<ID>`. Dieselbe Route wird von bevorstehenden, laufenden und abgeschlossenen Spielen verwendet. Die Divisions-ID ist für einen vorhandenen Cache-Treffer optional. Zusätzliche Abfrageparameter werden verworfen. Mehrfach gesetzte Spiel- oder Divisions-IDs sowie ein Widerspruch zur gespeicherten Gruppe werden abgewiesen.
- Die 65 eingerichteten zentralen Wettbewerbsquellen umfassen 19 DEB- und 46 BEV-Quellen. Der Import ist unabhängig vom Auswahlfeld der Gebührenordnung. Ein weiterer Verband kann über eine ausdrücklich konfigurierte Spielplanquelle oder einen zentral freigegebenen Feed mit Verbandsangabe berücksichtigt werden. Ein solcher Verband war in der getesteten Umgebung nicht eingerichtet.
- Aufgelöst werden die offizielle ID, Spielnummer, Verband, Liga, Altersklasse, Division bzw. Staffel, Phase, Mannschaften, Spielbeginn, Eishalle, Ort, offizieller Status, offizieller Spielbericht und verfügbare Ergebnisdetails. Fehlende Werte bleiben offen. Die bisherige Freigabelogik entscheidet über die Darstellung der Vereinslogos. Der Anbieter liefert über die verwendete Ergebnisliste keine zuverlässig zuordenbare persönliche Schiedsrichterbesetzung. RefPro zeigt eigene Standardeinsätze und fragt die Funktion und das System ab, sofern sie offen sind.
- Der Test verwendete tatsächlich veröffentlichte Spiel- und Ergebniszeilen aus der BEV-Bayernliga vom 13. und 18. Dezember 2026 sowie archivierte reale Worker-Antworten und Spielpaarungen für DNL/U17 und Oberliga Süd. Der abgeschlossene BEV-Spielbericht zeigte beim öffentlichen Aufruf den realen Gegner. Die bevorstehende Begegnung war im offiziellen Spielplan sichtbar. Die Berichtseite antwortete mit HTTP 200, zeigte beim Test jedoch noch keine Mannschaft im Berichtswidget. [Offizieller Bayernliga-Spielplan](https://deb-online.live/liga/lev/bev/senioren/?divisionId=21620) · [BEV-Ergebnis 6:1](https://deb-online.live/spielbericht/?gameId=19b333aa-3702-4e94-8c3c-62932f6fa382&divisionId=21620) · [BEV-Spielplanbegegnung](https://deb-online.live/spielbericht/?gameId=1e893e09-33e5-476a-a8fd-ec81367b3bab&divisionId=21620)

## Wiederverwendung und Schutz persönlicher Angaben

| Bereich | Umsetzung |
| --- | --- |
| Zentrale Auflösung | Ein angemeldetes und aktives Konto sucht über RefPros eigene API oder im vorhandenen lokalen Spielplan. Die API greift auf den gemeinsam genutzten Durable-Object-Cache zu. Bei einem fehlenden Spiel kann nur die bereits freigegebene, eindeutig konfigurierte Division in der vorhandenen Warteschlange priorisiert werden. |
| Gebühren | Die bestehenden Gebührenregeln und persönlichen Sätze verwenden Verband, Wettbewerb, Funktion, System und Datum. Für eine ungelistete Spielklasse oder einen weiteren Verband kann ein eigener Betrag eingetragen werden. |
| Strecke und Planungszeiten | Die bekannte Eishalle verknüpft RefPro mit der vorhandenen Datenbank. Die gespeicherten persönlichen Strecken sowie Fahrzeiten, kalkulatorischen Fahrtkosten, Abfahrt und Rückkehr kommen aus den vorhandenen Fahrt- und Zeitmodulen. Für neue Ziele kann die bestehende Kartenfunktion genutzt werden. Die Testversion hat keinen aktiven serverseitigen Straßenroutenanbieter. |
| Duplikate | Offizielle Spiel-ID und kanonische interne Spiel-ID für neue Link- und eindeutig zugeordnete EasyRef-Importe. Vor dem Speichern wird erneut gegen den persönlichen Bestand geprüft. Manuelle Einträge werden anhand offizieller Spielnummer oder starker Termin- und Mannschaftsübereinstimmung erkannt. Unsichere Fälle lassen sich prüfen. Bestehende Einträge werden beim Link-Import geöffnet, ihre persönlichen Daten werden beibehalten. |
| Änderungen und Ergebnisse | Der bestehende zentrale RP-009-Abgleich aktualisiert Link-Spiele. Bei bestätigten offiziellen Termin- und Ortsänderungen werden nur Felder fortgeschrieben, die der Benutzer seit dem Import beibehalten hat. Bei einem Wechsel des Spielorts können bereits erfasste Kilometer und Fahrzeiten zur Prüfung markiert werden. Autoritative Ergebniskorrekturen bleiben möglich. Manuell korrigierte Ergebnisse, Notizen, Dokumente, bestätigte Honorare, Coaching und Abrechnungen sind geschützt. |
| Sicherheit | Browser und Worker prüfen HTTPS, Host, Pfad, UUID und optionale Divisions-ID. Der Worker ruft keine vom Benutzer angegebene URL auf und folgt keiner darin genannten Weiterleitung. Die URL wird auf Spiel- und Divisions-ID reduziert. Der vorhandene Dienst erzwingt Authentifizierung, begrenzte Anfragen und Zeitlimits. Nur öffentliche Spielplandaten gehen in den gemeinsamen Cache. Persönliche Strecken und Einsatzdaten verbleiben in den RLS-geschützten privaten Workspaces. |

Das zukünftige Spiel kann gespeichert werden, wenn die Begegnung vollständig identifiziert ist und die persönliche Einsatzart bestätigt wurde. Ein Ergebnis ohne Startzeit bleibt nutzbar. Es erzeugt keine erfundene Abfahrtszeit. Solange ein Spiel außerhalb des verfügbaren bzw. freigegebenen Quellenfensters liegt, kann RefPro über den Link keine verlässlichen Daten übernehmen.

## Kosten und Last

Vereinfachtes Beispiel mit zehn Link-Importen pro Person und Monat. Die Spalte **Eindeutige Spiele** nimmt 2,5 RefPro-Benutzer pro Begegnung an. Bei 4 KiB je gezielter Antwort ergeben sich die angegebenen Datenmengen. Lokale Cache-Treffer werden davon abgezogen.

| Aktive Schiedsrichter | Auflösungen pro Monat, maximal | Eindeutige Spiele, Beispiel | Antwortdaten ohne lokale Treffer |
| ---: | ---: | ---: | ---: |
| 100 | 1.000 | 400 | ca. 4 MiB |
| 500 | 5.000 | 2.000 | ca. 20 MiB |
| 1.000 | 10.000 | 4.000 | ca. 39 MiB |
| 2.000 | 20.000 | 8.000 | ca. 78 MiB |

Ein Treffer verursacht **keinen** Browser-Run-Abruf. Ein fehlender Treffer kann einen bereits vorgesehenen Wettbewerb priorisieren. Die Ergebnis- und Spielplanwarteschlange bündelt alle Benutzer eines Wettbewerbs innerhalb der bestehenden Zeitfenster. Grundbudget in der Testkonfiguration sind 8 gemeinsame Warteschlangenabrufe bei maximal 10 DEB-Aufrufen pro UTC-Tag. Die vorhandene Browserzeitgrenze und Providerpausen haben Vorrang. Ein einzelner fehlender Link erhält dadurch keine garantierte Abrufzeit. Bei 2.000 Personen und starken Nutzungsspitzen sind gemeinsame Worker-/Durable-Object-Aufrufe und Antwortdaten über mehrere Spieltage zu messen. Die Rechnung ist keine Kapazitätsgarantie für den gesamten Dienst.

## Entwicklung, Prüfung und Freigabe

- Branch `feature/rp-012-game-link`, integrierter Beta-Stand `db63533` mit RP-005 bis RP-011 und der korrigierten Statistik abgeschlossener Einsätze. Die Live-Beta und Main werden vom Feature-Workflow nicht veröffentlicht. Der Feature-Workflow braucht keine Supabase- oder Cloudflare-Secrets.
- Einstieg und Spielformular in `index.html`, `assets/game-link17.js` und `assets/assignments17.js`. Cache, Link-Identität, Gebühren und EasyRef-Zusammenführung in `assets/official17.js`, `assets/schedule-data17.js`, `assets/schedule17.js`, `assets/fees17.js` und `assets/easyref17.js`. Serverseitige Auflösung in `worker/index.mjs` und `worker/legacy-schedule.mjs`. Service-Worker-Assetliste in `sw.js`.
- RP-012 benötigt **keine Datenbankmigration**. Die optionale Import-Markierung und Zuordnungsdaten passen in bestehende Spiel-Snapshots. Die beiden davon unabhängigen rc.6-Migrationen für Bibliothek und Freigabe-Mails bleiben Teil des eigenen Freigabevorgangs.
- Automatisiert geprüft sind kanonische echte Links, abgewiesene URLs, zentrale Wiederverwendung über zwei Konten, Priorisierung eines leeren Caches innerhalb der vorhandenen Warteschlange, Dubletten gegen manuelle Einträge und EasyRef, Ergebnisänderungen mit Schutz manueller Werte, iPhone-Ansicht im Dunkelmodus, Desktop im Hellmodus, ein Ausfall vor erfolgreichem Import, Honorar und Zeitplanung. Für Nachweise siehe `tests/schedule.test.cjs`, `tests/worker.test.cjs` und `tests/browser.test.cjs`.
- Ausstehend ist die Abnahme auf einem echten iPhone mit installierter PWA und der Abruf gegen einen bereitgestellten isolierten Worker. Auch die Zwischenablage-Berechtigung unter realem iOS, ein während des Tests live laufendes Spiel und ein weiterer Landesverband sind gesondert abzunehmen. Eine isolierte Cloudflare-Vorschau wurde für diese Branch-Prüfung nicht bereitgestellt.

**Empfohlene Version** · `0.18.0-rc.8` nach Abschluss der Geräteabnahme.

**Hinweis für Beta-Tester** · Öffne **Spiel hinzufügen → Über Spiel-Link hinzufügen** und füge den Link von DEB LIVE ein. Prüfe deinen Einsatz und speichere das Spiel. Wenn RefPro die Begegnung bereits kennt, kannst du direkt zum vorhandenen Eintrag wechseln.

## Nach dem Livegang · 0.18.1

Die Produktionsfreigabe von 0.18.0 unterdrückte die Schaltfläche und den externen Dienst. Die Linksuche nutzt wieder den vorhandenen Ablauf. Ein unbekannter Link kann genau einen zugelassenen Wettbewerb priorisieren. Zwei kurze Folgeprüfungen lesen ausschließlich den gemeinsamen Speicher. Der Link bleibt bei Verzögerung erhalten. Eine ausstehende Veröffentlichung erzeugt kein neues Spiel ohne Bestätigung. Siehe [Betriebsablauf für Ergebnisse](UPDATE-0.18.1.md).

Die isolierte Vorschau enthält je ein bevorstehendes und ein abgeschlossenes BEV- und DEB-Spiel mit gespeicherten Originalantworten. Die öffentliche Quelle antwortete beim aktuellen direkten Abruf aus der Entwicklungsumgebung mit HTTP 403. Ein aktueller Abruf über den autorisierten Dienst und die Safari-Abnahme stehen noch aus.
