# RefPro 0.17 · Spielplanabgleich und Vereinslogos

## Zuordnung

EasyRef liefert in der Regel Datum, Beginn, Mannschaften und Spielstätte. RefPro sucht die Paarung am selben Tag im freigegebenen offiziellen Spielplan. Die Suche vergleicht Heim- und Gastmannschaft in der richtigen Reihenfolge, darunter zentrale Vereinsaliase und Kürzel aus der offiziellen Antwort. Wenn beide Beginnzeiten bekannt sind, sind höchstens 15 Minuten Abweichung zulässig. Übereinstimmende Hallen und Orte stützen den Treffer. Widersprüchliche Hallen, Orte oder bekannte Altersklassen schließen ihn aus. Bei ähnlich guten Treffern bietet RefPro eine Auswahl an. Aus einem noch unvollständigen aktuellen DEB-LIVE-Cache wird ein Treffer automatisch übernommen, wenn genau eine passende Paarung gefunden wurde und Halle und Beginn stimmen. Wenn EasyRef keine Halle oder Stadt liefert, setzt die automatische Zuordnung denselben Beginn voraus. Schwächere Treffer und importierte Dateien mit unvollständiger Abdeckung erscheinen zur Prüfung. Ohne Treffer wartet die Einteilung auf einen späteren Abgleich.

Bei bestätigter Zuordnung speichert RefPro die offizielle ID, den Verband, die Liga, die verfügbaren Angaben zu Altersklasse, Gruppe, Phase und Spielnummer sowie verfügbare Links. Für ein offenes Honorar verwendet RefPro den persönlichen Standardeinsatz und den gültigen Tarif. In einem EasyRef-Spiel ohne eindeutigen Treffer steht **Spielklasse manuell auswählen** zur Verfügung. Die Auswahl füllt die bekannte Altersklasse und Division, den passenden Standardeinsatz und das Honorar aus. Wenn die Vergütung von der Phase abhängt, zeigt die Auswahl die reguläre Hauptrunde an, sofern dafür ein verifizierter Tarif vorliegt. Die Phase bleibt bearbeitbar. Geänderte Systeme und Funktionen berechnen den Vorschlag sofort neu. Historische, bezahlte und bestätigte Beträge, manuelle Abweichungen, Notizen und Kilometer werden bei der Zuordnung geschützt.

Sobald ein Spiel eine offizielle ID hat, wird die Ergebniszeile anhand dieser Kennung aktualisiert. Der Spielplanfeed kann Endstand, Drittelergebnisse und verfügbare Angaben zu Verlängerung und Penaltyschießen liefern. Vollständige Endergebnisse und bestätigte manuelle Ergebnisse bleiben gespeichert. Offene Ergebnisse werden beim Abgleich einer geöffneten App ergänzt, wenn der Feed neue Informationen liefert.

## Datenanbindung und Status

Der Entwicklungsbranch verwendet `DEB_ACCESS_ENABLED=true`. `DEB_SCHEDULE_SOURCES=default` lädt den mitgelieferten [Katalog der DEB-LIVE-Quellen](worker/deb-sources17.json). Er enthält 65 veröffentlichte Wettbewerbsseiten und Staffeln, darunter DEB Oberliga, DNL, U17, U15, DFEL und die auf DEB LIVE erfassten BEV-Gruppen der Senioren, Frauen und Jugend. Die bestätigte Abruf- und Cachefreigabe gilt für die DEB-LIVE-Daten. Eigenständige Verbandsseiten sind über diesen Worker-Pfad nicht eingebunden.

### Cloudflare-Zugang prüfen

1. Öffne **Cloudflare → Workers & Pages → refpro-api → Settings → Variables and Secrets**. Stelle sicher, dass `DEB_UPSTREAM_TOKEN` als **Secret** hinterlegt ist. Dafür wird der bereits gültige Token des bestehenden Workers `referee-pro-deb` benötigt. Die Browser-App und das Repository enthalten den Token nicht.
2. Die Branch-Konfiguration liefert `DEB_UPSTREAM`, `DEB_ACCESS_ENABLED` und die Standardquellen mit. Für eine eigene Teilmenge kann `DEB_SCHEDULE_SOURCES` im Worker mit einem kleinen JSON-Objekt wie unten gesetzt oder in `wrangler.toml` angepasst werden. Bei einem dauerhaften abweichenden Dashboard-Wert nach dem nächsten Build im Systemstatus prüfen, welche Konfiguration wirksam ist. Die vollständige Liste liegt als Datei vor, damit sie das Größenlimit für Cloudflare-Variablen nicht belastet. Ein explizit eingerichteter `DEB_FEED_URL` hat Vorrang vor Browser Run. Für diesen Pfad ist ein etwaiger `DEB_FEED_TOKEN` ebenfalls ein Secret.
3. Prüfe unter **RefPro → Administration → Systemstatus**, ob der DEB-Worker-Zugang und die Anzahl eingerichteter Wettbewerbe angezeigt werden. Im eingeloggten RefPro-Konto startet **Spiele → Liga und Honorar neu prüfen** den gemeinsamen Abgleich. Zum autorisierten Funktionstest zuerst einen bekannten aktiven Wettbewerb und danach dessen Ergebnisliste prüfen. Der Status `401` ohne Bearer-Token bestätigt nur, dass der vorhandene Upstream geschützt ist. Ein authentifizierter Live-Test mit diesem Worker setzt das in Cloudflare hinterlegte Secret voraus.

```json
{
  "sources": [
    {"url":"https://deb-online.live/liga/herren/oberliga-sued/?divisionId=21614",
     "league":"Oberliga Süd","org":"DEB","division":"Süd","age":"Senioren","phase":"Hauptrunde"}
  ]
}
```

### Abruf und Verbrauch

`/competitions` und `/divisions` dienen im geschützten Administrationszugang zur Quellprüfung. Das gemeinsame Durable Object verarbeitet `/schedule` und `/results` je freigegebener Wettbewerbsadresse. Ergebniszeilen werden über die offizielle Spiel-ID zum Plan ergänzt. Neuere Planabfragen verwerfen bereits erfasste Endstände nicht. Ein gültiger offizieller Berichtslink wird übernommen. Wenn nur die offizielle Spiel-ID und die DEB-LIVE-Division vorliegen, folgt der Link dem veröffentlichten DEB-LIVE-Berichtsmuster `gameId` plus `divisionId`.

Standardmäßig stehen je UTC-Tag 50 DEB-Abrufe zur Verfügung, davon bis zu 40 für die gemeinsame Warteschlange. Zwischen zentralen Abrufen liegen mindestens fünf Minuten. Administratoren können die drei Werte im Systemstatus ändern. Die Laufzeiteinstellungen werden im gemeinsamen Durable Object gespeichert. Die kostenlosen Browser-Run-Grenzen gelten unabhängig davon. Vor jedem Browserabruf liest der Worker Cloudflares Angaben und reserviert vorsorglich 75 Sekunden für den Abruf und das Schließen der Browsersitzung. Sobald der prognostizierte Verbrauch neun Minuten überschreiten würde, pausiert die Warteschlange bis zur UTC-Rücksetzung. Bei aktiven Sitzungen oder einem nicht zuverlässig lesbaren Verbrauch wartet RefPro ebenfalls. Der zentrale Browser-Pfad hält ein rollierendes Fenster von 120 Tagen rückwärts und 90 Tagen vorwärts bereit. Übernommene endgültige Resultate verbleiben im privaten Spielbestand. Private EasyRef-Kalender bleiben im separaten, kontobezogenen Cache.

Der Worker plant den nächsten fälligen Abruf über einen Durable-Object-Alarm. Nach Aktivität in RefPro arbeitet die gemeinsame Warteschlange bis zu sieben Tage auch bei geschlossener App weiter. Pro Durchlauf wird eine Quelle bearbeitet. Der Abruf bevorzugt fällige Wettbewerbe, für die beide Mannschaften einer offenen Einteilung gemeldet sind. Der Browser übermittelt dafür ausschließlich eine Liste öffentlicher Wettbewerbsadressen. Bei laufender App oder beim Wiederöffnen werden offene Einteilungen automatisch gegen den gemeinsamen Cache abgeglichen. Der Systemstatus unterscheidet ausstehende Spielpläne, fehlende Begegnungen innerhalb geprüfter Spielpläne, mehrdeutige Zuordnungen und Abruffehler. Die Spielzahlen beziehen sich auf das eigene synchronisierte Konto.

Der Mannschaftskatalog enthält 174 Vereine und Spielgemeinschaften mit 527 Mannschaftsmeldungen in 64 der 65 Abrufquellen. Die allgemeine DEB-U15-Seite lieferte bei der Prüfung am 10.12.2026 keine verwertbaren Begegnungen. Neu veröffentlichte Wettbewerbe benötigen eine bestätigte Quelle. Zehn öffentlich geprüfte Begegnungen aus Oberliga Süd, DNL-Qualifikationsrunde, U17-Meisterrunde und U17-Division-2-Qualifikation sind als Regressionstest hinterlegt. Die Spieldaten und Berichte bleiben über die jeweiligen offiziellen Divisionen und Spiel-IDs rückverfolgbar.

Die als Testdatei hinterlegte Originalantwort von `/schedule` für Division 22653 vom 10. Dezember 2026 enthält 68 Zeilen mit `cells`. Datum und Beginn kommen aus Spalte 0 und 1, die Teams und Kürzel aus Spalte 3, 4, 8 und 9. Spalte 10 enthält den veröffentlichten Ort und Hallennamen. Ein Eintrag mit `TBA` bleibt mit offenem Beginn erhalten. Adressen und Vereinslogos werden weiterhin nur über veröffentlichte und freigegebene Quellen zugeordnet.

Die zweite Originalantwort enthält 44 Einträge von `/results` für dieselbe Division. RefPro verwendet die benannten Felder für Teams, Tore und Drittelergebnisse und trennt die veröffentlichten Angaben zu Verlängerung und Penaltyschießen. Über die Spiel-ID verknüpft RefPro die Ergebnisse mit früher geladenen Spielplan-Metadaten. Die Originalantwort enthält keine Beginnzeiten oder Hallen. Fehlen diese Informationen auch im Spielplan und fehlt eine gespeicherte Spiel-ID, bleibt ein Treffer zur Prüfung offen. Der Browser-Regressionstest leitet beide Originalantworten durch den tatsächlichen RefPro-Worker und den gemeinsamen Cache. Er prüft die Honorarzuordnung eines neuen EasyRef-Spiels und die Übernahme eines bestehenden Ergebnisses mit Berichtslink und unverändertem bestätigtem Honorar.

Die Kontingentanzeige trennt Cloudflares tatsächlichen Tagesverbrauch, noch nicht abgeglichene Aufrufe, die letzte beobachtete HTTP-Dauer und die 75 Sekunden für den nächsten möglichen Lauf. Eine steigende Cloudflare-Messung löst vorhandene Reservierungen anteilig auf. Wenn die Verzögerung der Verbrauchsanzeige einen sicheren Abruf verhindert, prüft die Warteschlange erneut. Bei einem tatsächlich erreichten Schutzlimit wartet sie bis zum nächsten UTC-Tag. Die vorhandene DEB-LIVE-Schnittstelle bietet getrennte Endpunkte für Spielplan und Ergebnisse. RefPro startet keine neue Sitzung, solange Cloudflare noch eine aktive Sitzung meldet.

Die öffentlich aufgerufenen Spielplanansichten der beiden DNL-Findungsgruppen, der U17-Vorrundengruppe Süd A und der beiden BEV-U13-Pool-A-Gruppen waren bei der Prüfung leer. Auch der überprüfte U15-Pool A Gruppe 2 war leer. RefPro führt diese Gruppen seit dem 10.12.2026 als historisch und lädt ihre Ergebnislisten bei Bedarf. Eindeutige leere Planantworten gelten als erfolgreicher Abruf. Identische Dopplungen werden zusammengeführt. Widersprüchliche oder unlesbare Zeilen bleiben als Hinweis sichtbar und blockieren die übrigen Daten eines Wettbewerbs nicht.

### Offizielle Spielplandateien zentral übernehmen

Im Bereich **Administration → Zentrale Inhalte → Öffentliche Spielergebnisse** kann ein Administrator einen freigegebenen Spielplan aus JSON, CSV, XLS oder XLSX in den Entwurf aufnehmen. Eine CSV-Vorlage steht dort zur Verfügung. Datum, Heim- und Gastmannschaft, Liga, Verband, offizielle Spiel-ID und offizieller Spielbericht oder Spielplanquelle bilden die Mindestangaben. Fehlen Quelle und Liga in einer Datei für nur einen Wettbewerb, können sie für alle Zeilen eingetragen werden. Die ID kann auch aus `gameId` im offiziellen Bericht übernommen werden. Weitere Angaben wie Spielbeginn, Altersklasse, Division, Phase, Halle und Spielort verbessern die Zuordnung. Gleichnamige Spiel-IDs derselben offiziellen Quelle werden beim Nachladen zusammengeführt. Unvollständige Dateien werden als Trefferliste zur Auswahl verwendet. Eine vollständige Abdeckung kann für ein geprüftes Zeitfenster ausdrücklich bestätigt werden.

Der bestehende zentrale Inhaltsdatensatz hat ein gemeinsames Limit von 1 MB. Die Datei enthält ausschließlich Spielplandaten und einen kurzen Nutzungsnachweis. Die Veröffentlichung erfolgt ausdrücklich über **Veröffentlichen**. Benutzer können anschließend über **Spiele → Liga und Honorar neu prüfen** bestehende Einteilungen ergänzen, ohne sie erneut anzulegen. Der Abgleich lädt dazu auch die zentralen Inhalte erneut.

### JSON-Format

Das Format ist mit fiktiven Daten dargestellt. `coverage.complete` ist nur bei vollständiger Abdeckung aller für den Abgleich freigegebenen Wettbewerbe im angegebenen Zeitraum zu setzen. Ohne diese Angabe zeigt RefPro mögliche neue Zuordnungen zunächst zur Auswahl an. Die von RefPro gespeicherten IDs müssen je Datenanbieter stabil sein. Vorhandene Felder wie `report`, `number`, `age`, `division`, `phase`, `venue`, `city`, `homeAliases`, `awayAliases`, `homeClub` und `awayClub` sind optional. `scheduleSource` oder `report` muss zur offiziellen Quelle führen.

```json
{
  "coverage": {"from": "2027-01-08", "to": "2027-01-08", "complete": false},
  "games": [
    {
      "id": "TEST-4711", "org": "BEV", "league": "Landesliga", "age": "Senioren",
      "division": "Gruppe A", "phase": "Hauptrunde", "number": "4711",
      "date": "2027-01-08", "time": "19:30", "home": "Testverein Heim", "away": "Testverein Gast",
      "venue": "Testarena", "city": "Musterstadt", "status": "Geplant",
      "scheduleSource": "https://deb-online.live/liga/lev/bev/senioren/"
    }
  ]
}
```

Für Ergebnisse liefert der Feed `status: "Beendet"`, `hs`, `as` und bei Verfügbarkeit `periods`, `finish`, `overtime` und `shootout`. `complete: true` je Spiel ist erst sinnvoll, wenn alle vom Anbieter veröffentlichten Ergebnisdetails enthalten sind. Ohne diese Kennzeichnung erkennt RefPro vollständige reguläre und entschiedene Spiele anhand der vorhandenen Ergebnisdetails.

## Vereinslogos

Die neue schriftliche DEB-Online-Freigabe erlaubt den automatisierten Abruf und die unveränderte Verwendung der dort veröffentlichten Logos zur Mannschaftsidentifikation in RefPro. Die Freigabe gilt für die kostenlose, nichtkommerzielle App, einschließlich Anzeige, Zwischenspeicherung, automatischer Zuordnung und regelmäßiger Aktualisierung. Die freigegebenen Originale werden in der App auf der Startseite, in Spielen und Spieldetails, in der Importübersicht und in der Vereinsstatistik verwendet. Die separate Freigabe für Spielplan- und Ergebnisdaten deckt den oben beschriebenen Datenanschluss ab. [DEB LIVE](https://deb-online.live/) · [Quellen und Logoabdeckung](QUELLEN-0.17.md)

Im aktiven Konto lädt RefPro Logos erst, wenn die betreffende Ansicht sichtbar wird. Der Worker akzeptiert nur Vereinskennungen und löst sie gegen den zentralen Katalog auf. Er übernimmt die PNG-Originale vom öffentlich von DEB LIVE verwendeten Bildserver, ohne Benutzer- oder Zugangsdaten dorthin zu senden. Ein gemeinsames Durable Object je Bild führt identische Anfragen zusammen. Ein Original wird nach sieben Tagen erneut geprüft. Soweit vorhanden, werden ETag und Last-Modified zur bedingten Aktualisierung gesendet. Bei Störungen kann RefPro bis zu 30 Tage den letzten Stand nutzen. Der globale Abruf ist auf 96 neue oder bedingte Originalabrufe pro UTC-Tag begrenzt. Der Worker taktet die Abrufe und berücksichtigt `Retry-After`. Der Pfad verwendet keine Browser-Run-Sitzungen. Der Offline-Cache speichert die Originalbytes getrennt von persönlichen Daten.

## Geprüfte Abdeckung

Die Zuordnung für Oberliga, DNL, DEB U17, DFEL sowie BEV-Landesliga und BEV-Nachwuchs ist mit realistischen fiktiven Spielplanzeilen geprüft. Die Fälle umfassen gleichlautende Paarungen am selben Tag in derselben Halle, belegte Altersunterschiede, fehlende Liga im ICS, abweichende Uhrzeiten, Auswahl bei mehreren Treffern, spätere Ergebnisse und den Schutz bestätigter Honorare.

Der zusätzliche Browser-Praxistest verwendete die am 9. Dezember 2026 öffentlich angezeigten Spielplanzeilen zweier Wettbewerbe für den 11. und 12. Dezember. Der lokale Testserver lieferte diese Zeilen nach der Normalisierung durch den Legacy-Adapter im gemeinsamen Format an die App. Nach einer EasyRef-ICS ohne Liga wurden EC Peiting gegen Höchstadt Alligators automatisch als Oberliga Süd und EJ Kassel gegen EHC 80 Nürnberg als DNL Division II, U20, zugeordnet. Mit eigens hinterlegten Testprofil-Standards ergaben sich 230 € im 4-Mann-System und 135 € im 3-Mann-System, jeweils als Linienrichter. Das bereits gespeicherte DNL-Spiel wurde unter derselben lokalen ID ergänzt. Der Funktionswechsel setzte das vorgeschlagene Honorar auf 240 €. Der anschließende Systemwechsel setzte es auf 160 €. Ein daraufhin manuell bestätigter Betrag blieb beim wiederholten Abgleich erhalten. Der zweite ICS-Import erzeugte keine zusätzlichen Spiele. Damit ist die Verarbeitung mit echten Paarungen lokal geprüft. Der automatische Abruf über den geschützten Produktions-Worker ist nach Freigabe und Konfiguration separat zu verifizieren. [Oberliga Süd](https://deb-online.live/liga/herren/oberliga-sued/?divisionId=21614) · [DNL Division II](https://deb-online.live/liga/herren/u20-dnl/?divisionId=21358)

Im zusätzlichen iPhone- und Desktop-Test wurden die freigegebenen Original-PNGs von DEB LIVE geladen. Die Adresse der Eissporthalle Peiting wurde übernommen. In der Stichprobe für Kassel stand keine verifizierte vollständige Straßenadresse bereit. Für bereits abgeglichene historische Spiele erschienen Erding gegen Heilbronn mit 0:4 und SC Riessersee gegen EJ Kassel mit 2:1, inklusive Drittelergebnissen und der DNL-Entscheidung im Penaltyschießen. Der Berichtsbutton führte bei beiden Spielen zum jeweils passenden öffentlichen Spielbericht. Für die App-Prüfung wurde der gemeinsam gecachte Datentransport lokal nachgestellt. [Spielbericht Erding – Heilbronn](https://deb-online.live/spielbericht/?gameId=6f788a53-b8ce-4e67-b51a-9c823d2703e6&divisionId=21614) · [Spielbericht SC Riessersee – EJ Kassel](https://deb-online.live/spielbericht/?gameId=1ce1a0f0-27d8-4d31-8c7f-06c828fd3457&divisionId=21358)
