# RefPro 0.17 · Spielplanabgleich und Vereinslogos

## Zuordnung

EasyRef liefert in der Regel Datum, Beginn, Mannschaften und Spielstätte. RefPro sucht die Paarung am selben Tag im freigegebenen offiziellen Spielplan. Die Suche vergleicht Heim- und Gastmannschaft in der richtigen Reihenfolge, darunter zentrale Vereinsaliase und Kürzel. Wenn beide Beginnzeiten bekannt sind, sind höchstens 15 Minuten Abweichung zulässig. Übereinstimmende Hallen und Orte stützen den Treffer. Widersprüchliche Hallen, Orte oder bekannte Altersklassen schließen ihn aus. Bei ähnlich guten Treffern bietet RefPro eine Auswahl an. Ohne bestätigte Abdeckung wird ein möglicher Treffer zur Prüfung angezeigt. Ohne Treffer wartet die Einteilung auf einen späteren Abgleich.

Bei bestätigter Zuordnung speichert RefPro die offizielle ID, den Verband, die Liga, die verfügbaren Angaben zu Altersklasse, Gruppe, Phase und Spielnummer sowie verfügbare Links. Der offizielle Betrag wird bei bekannten Angaben vorgeschlagen. Fehlt bei einem zukünftigen Spiel die Funktion oder das System, fragt RefPro im Spiel nur die fehlenden Angaben ab. Historische und bestätigte Beträge, Notizen und Kilometer werden bei der Zuordnung geschützt.

Sobald ein Spiel eine offizielle ID hat, wird die Ergebniszeile anhand dieser Kennung aktualisiert. Der Spielplanfeed kann Endstand, Drittelergebnisse und verfügbare Angaben zu Verlängerung und Penaltyschießen liefern. Vollständige Endergebnisse und bestätigte manuelle Ergebnisse bleiben gespeichert. Offene Ergebnisse werden beim Abgleich einer geöffneten App ergänzt, wenn der Feed neue Informationen liefert.

## Datenanbindung

Der Standard ist ein zur Nutzung freigegebener JSON-Feed. `DEB_ACCESS_ENABLED` und `DEB_FEED_URL` steuern den Zugang. `DEB_FEED_TOKEN` ist bei einem geschützten Feed als Cloudflare-Secret vorgesehen. Der Abruf erfolgt über das vorhandene `BUDGET`-Binding in einem gemeinsamen Durable Object. Gleichzeitige Anfragen teilen einen Abruf. Ein frischer Stand gilt sechs Stunden, Fehler werden mit einer Wartezeit abgefangen. Ein zwischengespeicherter älterer Stand dient höchstens sieben Tage als Prüfgrundlage. Sowohl im Worker als auch im Browser werden unveränderte Stände wiederverwendet. Der Spielplanabgleich startet keine Browser-Run-Sitzungen. Die bestehenden Browser-Kontingentgrenzen für den früheren Zugang gelten weiter.

Ein freigegebener Spielplan kann unter **Administration → Zentrale Inhalte → Öffentliche Spielergebnisse** auch als JSON mit Nutzungsnachweis veröffentlicht werden. Der bestehende zentrale Inhaltsdatensatz hat ein gemeinsames Limit von 1 MB. Die Live-Quelle eignet sich für größere oder häufiger aktualisierte Ausschnitte. Sie sollte stets ein begrenztes Datumsfenster liefern und Personen- oder Zugangsdaten aussparen. RefPro speichert öffentliche Spielzeilen und keine Einsatzlisten anderer Schiedsrichter.

Das Format ist unten mit fiktiven Daten dargestellt. `coverage.complete` ist nur bei vollständiger Abdeckung aller für den Abgleich freigegebenen DEB- und BEV-Wettbewerbe im angegebenen Zeitraum zu setzen, wenn sie für die automatische Zuordnung der importierten Spiele verwendet werden darf. Ohne diese Angabe zeigt RefPro mögliche neue Zuordnungen zunächst zur Auswahl an. Die von RefPro gespeicherten IDs müssen je Datenanbieter stabil sein. Vorhandene Felder wie `report`, `number`, `age`, `division`, `phase`, `venue`, `city`, `homeAliases`, `awayAliases`, `homeClub` und `awayClub` sind optional. `scheduleSource` oder `report` muss zur offiziellen Quelle führen.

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

Die Zuordnung für Oberliga, DNL, DEB U17, DFEL sowie BEV-Landesliga und BEV-Nachwuchs ist mit realistischen fiktiven Spielplanzeilen geprüft. Die Fälle umfassen gleichlautende Paarungen am selben Tag in derselben Halle, belegte Altersunterschiede, fehlende Liga im ICS, abweichende Uhrzeiten, Auswahl bei mehreren Treffern, spätere Ergebnisse und den Schutz bestätigter Honorare. Ein echter durchgängiger Live-Abgleich dieser Wettbewerbe setzt die Freigabe und Einrichtung eines Spielplanfeeds voraus. Ein veröffentlichter Spielplan lässt sich alternativ zentral laden, sofern seine Verwendung freigegeben ist.
