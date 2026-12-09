# RefPro 0.17 · Spielplanabgleich und Vereinslogos

## Zuordnung

EasyRef liefert in der Regel Datum, Beginn, Mannschaften und Spielstätte. RefPro sucht die Paarung am selben Tag im freigegebenen offiziellen Spielplan. Die Suche vergleicht Heim- und Gastmannschaft in der richtigen Reihenfolge, darunter zentrale Vereinsaliase und Kürzel. Wenn beide Beginnzeiten bekannt sind, sind höchstens 15 Minuten Abweichung zulässig. Übereinstimmende Hallen und Orte stützen den Treffer. Widersprüchliche Hallen, Orte oder bekannte Altersklassen schließen ihn aus. Bei ähnlich guten Treffern bietet RefPro eine Auswahl an. Ohne bestätigte Abdeckung wird ein möglicher Treffer zur Prüfung angezeigt. Ohne Treffer wartet die Einteilung auf einen späteren Abgleich.

Bei bestätigter Zuordnung speichert RefPro die offizielle ID, den Verband, die Liga, die verfügbaren Angaben zu Altersklasse, Gruppe, Phase und Spielnummer sowie verfügbare Links. Für ein offenes Honorar verwendet RefPro den persönlichen Standardeinsatz und den gültigen Tarif. In einem EasyRef-Spiel ohne eindeutigen Treffer steht **Spielklasse manuell auswählen** zur Verfügung. Die Auswahl füllt die bekannte Altersklasse und Division, den passenden Standardeinsatz und das Honorar aus. Wenn die Vergütung von der Phase abhängt, zeigt die Auswahl die reguläre Hauptrunde an, sofern dafür ein verifizierter Tarif vorliegt. Die Phase bleibt bearbeitbar. Geänderte Systeme und Funktionen berechnen den Vorschlag sofort neu. Historische, bezahlte und bestätigte Beträge, manuelle Abweichungen, Notizen und Kilometer werden bei der Zuordnung geschützt.

Sobald ein Spiel eine offizielle ID hat, wird die Ergebniszeile anhand dieser Kennung aktualisiert. Der Spielplanfeed kann Endstand, Drittelergebnisse und verfügbare Angaben zu Verlängerung und Penaltyschießen liefern. Vollständige Endergebnisse und bestätigte manuelle Ergebnisse bleiben gespeichert. Offene Ergebnisse werden beim Abgleich einer geöffneten App ergänzt, wenn der Feed neue Informationen liefert.

## Datenanbindung und Status

Die bisherige Branch-Konfiguration setzt `DEB_ACCESS_ENABLED=false` und enthält keine `DEB_FEED_URL`. Der bisherige RefPro-Abgleich rief `deb/feed` auf, während der Browser-Run-Worker die separaten Routen `/competitions`, `/divisions`, `/schedule` und `/results` anbietet. Der Browser-Run-Worker antwortete bei einem Test ohne Zugangstoken auf alle vier Routen mit HTTP 401. Das prüft den Zugangsschutz. Ein autorisierter erneuter Abruf über diese Routen wurde in der Entwicklungsumgebung nicht durchgeführt. Der öffentliche Spielplan ist als Webseite erreichbar. [DEB LIVE Oberliga Süd](https://deb-online.live/liga/herren/oberliga-sued/)

Der automatische Live-Abgleich benötigt die Freigabe zur automatisierten Nutzung und gemeinsamen Zwischenspeicherung der Spielplan- und Ergebnisdaten. Danach können `DEB_ACCESS_ENABLED=true` und die autorisierte HTTPS-Adresse in `DEB_FEED_URL` gesetzt werden. `DEB_FEED_TOKEN` ist bei einem geschützten Feed als Cloudflare-Secret vorgesehen. Der Abruf erfolgt über das vorhandene `BUDGET`-Binding mit gemeinsamem Cache. Ein frischer Stand gilt sechs Stunden. Fehler werden mit einer Wartezeit abgefangen. Ein zwischengespeicherter älterer Stand dient höchstens sieben Tage als Prüfgrundlage. Dieser Pfad startet keine Browser-Run-Sitzungen.

### Den vorhandenen Browser-Run-Worker als Quelle anschließen

Die vorhandene Logo-Freigabe betrifft Bilddateien. Für den laufenden automatischen Abruf braucht RefPro eine belastbare Freigabe des zuständigen Anbieters für die konkreten Spielplandaten, den automatisierten Abruf über den vorhandenen Worker und die gemeinsame Zwischenspeicherung und Nutzung in RefPro. Am 9. Dezember 2026 waren die öffentlichen Wettbewerbsseiten erreichbar. Die vier Worker-Routen gaben ohne Token jeweils `401 Unauthorized` zurück. Die Anmeldung und das Antwortschema des produktiven Legacy-Workers konnten ohne das serverseitige Secret nicht erneut live geprüft werden. Der DEB bietet einen Kontaktweg über seine Plattform an. [DEB LIVE Kontakt](https://deb-online.live/kontakt/)

Nach der Freigabe kann **derselbe Browser-Run-Worker** als automatische Quelle dienen. Dazu werden `DEB_ACCESS_ENABLED=true`, die vorhandene `DEB_UPSTREAM`-Adresse, das Cloudflare-Secret `DEB_UPSTREAM_TOKEN` und die Variable `DEB_SCHEDULE_SOURCES` benötigt. Ein eingerichteter direkter HTTPS-Feed hat Vorrang. `/competitions` und `/divisions` helfen beim Ermitteln der offiziell veröffentlichten Wettbewerbs-URLs. Der gemeinsame Abgleich ruft `/schedule` mit einer dieser vorab eingetragenen URLs auf, wertet Spiel-IDs, Termin, Teams und verfügbare Ortsdaten aus und ergänzt die eindeutig bezeichnete Division und Phase aus der Konfiguration. `/results` bleibt für Ergebnisabfragen über das vorhandene Gateway verfügbar. Der automatische Spielplan übernimmt Ergebnisfelder, soweit sie bereits in `/schedule` enthalten sind. Für den Legacy-Adapter muss `/schedule` `success: true` und `games` mit stabiler `id` oder offiziellem Berichtslink mit `gameId`, Datum und Heim- und Gastmannschaft liefern. Diese Voraussetzung lässt sich nach Freigabe mit einem einzigen autorisierten Testaufruf prüfen.

`DEB_SCHEDULE_SOURCES` ist JSON mit bis zu 30 eindeutig abgegrenzten Wettbewerbs-URLs. Erlaubt sind offizielle DEB-LIVE-Wettbewerbsseiten, bei Bedarf mit `divisionId`. Die folgende Form zeigt den Anschluss einer testweise betrachteten Division. Ein optionaler `coverage`-Zeitraum darf als vollständig markiert werden, sobald alle zum automatischen Abgleich freigegebenen Wettbewerbe in diesem Zeitraum tatsächlich vollständig erfasst werden. Während des Cache-Aufbaus oder ohne vollständige Abdeckung erscheinen Treffer zur Auswahl.

```json
{
  "sources": [
    {"url":"https://deb-online.live/liga/herren/oberliga-sued/?divisionId=21614",
     "league":"Oberliga Süd","org":"DEB","division":"Süd","age":"Senioren","phase":"Hauptrunde"}
  ]
}
```

Ein gemeinsames Durable Object arbeitet die Wettbewerbe nacheinander ab und beantwortet die Anfragen aller Konten mit demselben Cache. Zwischen zwei Abrufen liegen mindestens 15 Minuten. Der Aktualisierungszeitraum beträgt bei regelmäßigem App-Betrieb je nach Anzahl der Wettbewerbe ein bis drei Tage. Die bestehenden Tageslimits und die 10-Minuten-Grenze von Browser Run gelten weiter. Bei ausgeschöpftem oder nicht zuverlässig messbarem Kontingent pausieren neue Browser-Sitzungen. Der vorhandene Stand kann bis zu sieben Tage für manuelle Prüfungen angezeigt werden. Im Admin-Systemstatus stehen der Zugangsstatus und die Anzahl der für diese Variante eingerichteten Wettbewerbe.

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

Die neue schriftliche DEB-Online-Freigabe erlaubt den automatisierten Abruf und die unveränderte Verwendung der dort veröffentlichten Logos zur Mannschaftsidentifikation in RefPro. Die Freigabe gilt für die kostenlose, nichtkommerzielle App, einschließlich Anzeige, Zwischenspeicherung, automatischer Zuordnung und regelmäßiger Aktualisierung. Die freigegebenen Originale werden in der App auf der Startseite, in Spielen und Spieldetails, in der Importübersicht und in der Vereinsstatistik verwendet. Die Freigabe betrifft die Logos. Ein offizieller oder separat zur Nutzung freigegebener Spielplanfeed wird weiterhin über den beschriebenen Datenanschluss eingebunden. [DEB LIVE](https://deb-online.live/) · [Quellen und Logoabdeckung](QUELLEN-0.17.md)

Im aktiven Konto lädt RefPro Logos erst, wenn die betreffende Ansicht sichtbar wird. Der Worker akzeptiert nur Vereinskennungen und löst sie gegen den zentralen Katalog auf. Er übernimmt die PNG-Originale vom öffentlich von DEB LIVE verwendeten Bildserver, ohne Benutzer- oder Zugangsdaten dorthin zu senden. Ein gemeinsames Durable Object je Bild führt identische Anfragen zusammen. Ein Original wird nach sieben Tagen erneut geprüft. Soweit vorhanden, werden ETag und Last-Modified zur bedingten Aktualisierung gesendet. Bei Störungen kann RefPro bis zu 30 Tage den letzten Stand nutzen. Der globale Abruf ist auf 96 neue oder bedingte Originalabrufe pro UTC-Tag begrenzt. Der Worker taktet die Abrufe und berücksichtigt `Retry-After`. Der Pfad verwendet keine Browser-Run-Sitzungen. Der Offline-Cache speichert die Originalbytes getrennt von persönlichen Daten.

## Geprüfte Abdeckung

Die Zuordnung für Oberliga, DNL, DEB U17, DFEL sowie BEV-Landesliga und BEV-Nachwuchs ist mit realistischen fiktiven Spielplanzeilen geprüft. Die Fälle umfassen gleichlautende Paarungen am selben Tag in derselben Halle, belegte Altersunterschiede, fehlende Liga im ICS, abweichende Uhrzeiten, Auswahl bei mehreren Treffern, spätere Ergebnisse und den Schutz bestätigter Honorare.

Der zusätzliche Browser-Praxistest verwendete die am 9. Dezember 2026 öffentlich angezeigten Spielplanzeilen zweier Wettbewerbe für den 11. und 12. Dezember. Der lokale Testserver lieferte diese Zeilen nach der Normalisierung durch den Legacy-Adapter im gemeinsamen Format an die App. Nach einer EasyRef-ICS ohne Liga wurden EC Peiting gegen Höchstadt Alligators automatisch als Oberliga Süd und EJ Kassel gegen EHC 80 Nürnberg als DNL Division II, U20, zugeordnet. Mit eigens hinterlegten Testprofil-Standards ergaben sich 230 € im 4-Mann-System und 135 € im 3-Mann-System, jeweils als Linienrichter. Das bereits gespeicherte DNL-Spiel wurde unter derselben lokalen ID ergänzt. Der Funktionswechsel setzte das vorgeschlagene Honorar auf 240 €. Der anschließende Systemwechsel setzte es auf 160 €. Ein daraufhin manuell bestätigter Betrag blieb beim wiederholten Abgleich erhalten. Der zweite ICS-Import erzeugte keine zusätzlichen Spiele. Damit ist die Verarbeitung mit echten Paarungen lokal geprüft. Der automatische Abruf über den geschützten Produktions-Worker ist nach Freigabe und Konfiguration separat zu verifizieren. [Oberliga Süd](https://deb-online.live/liga/herren/oberliga-sued/?divisionId=21614) · [DNL Division II](https://deb-online.live/liga/herren/u20-dnl/?divisionId=21358)
