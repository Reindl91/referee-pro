# RefPro 0.17

[Zentrale Feedback- und Releaseplanung](docs/FEEDBACK.md) · [Recht und Betriebsfreigabe](docs/RECHTLICHE-FREIGABE-0.18.md)


Deutschsprachige Eishockey-Schiedsrichter-App für Mobilgeräte und Desktop. Die PWA behält den lokalen Betrieb, Kalender- und Excel-Import, Abrechnungen, Coaching und Regelwerke bei. Ein freigeschaltetes Konto synchronisiert persönliche Daten und Dateien zwischen Geräten.

## Daten aus 0.16.1 übernehmen

1. Im bisherigen Browser oder in der installierten App die vollständige private Sicherung mit Dateien exportieren. Die Anzeige unter `backup.html` auf der bisherigen Domain hilft beim Vergleich der Spiel-, Ausgaben- und Dokumentenzahl.
2. RefPro 0.17 öffnen, anmelden und die Freischaltung abwarten. Unter **Profil** die vollständige Sicherung importieren. Wenn 0.17 dieselbe Browser-Datenbank wie die bisherige App erreicht, steht dort auch **Lokale Daten übernehmen** zur Verfügung.
3. Den ersten Abgleich abschließen und den Bestand auf einem zweiten Gerät mit der Sicherung vergleichen. Abweichende importierte Einträge sind im Profil prüfbar. Die bisherige Sicherung enthält private Daten und gehört in einen geschützten Speicher.

Browser speichern Daten pro Domain, Browserprofil und gegebenenfalls pro installierter PWA. Für den Umzug von GitHub Pages zu `ref-pro.de` funktioniert daher der Import der Sicherungsdatei. Ein Wechsel des RefPro-Kontos übernimmt lokale Gastdaten erst nach ausdrücklicher Auswahl. Bereits archivierte Abrechnungen behalten ihren gespeicherten Betrag.

## Bedienung

- Unter **Profil** kannst du den EasyRef-Link und den persönlichen Kilometersatz hinterlegen. Ein aktives Konto kann Einteilungen beim Öffnen und während der Nutzung automatisch abrufen. ICS-Dateien kannst du weiterhin manuell importieren.
- Bei der ersten Fahrt zu einer Eishalle trägst du Hin- und Rückfahrt und optional die Fahrzeit ein. RefPro kann diese Werte als persönliche Standardstrecke speichern. Weitere Einsätze erhalten einen Vorschlag aus deinen Strecken oder früheren Spielen. Unter **Profil → Persönliche Strecken** kannst du Vorschläge übernehmen, Strecken bearbeiten oder nach einem Umzug überprüfen. Der Standard für eigene Fahrtkosten beträgt 0,30 €/km.
- RefPro ergänzt Orte zur PLZ aus der lokalen Liste und ordnet Eishallen beim EasyRef-Import aus dem zentralen Verzeichnis zu. Über **Route in Google Maps öffnen** kannst du bei vollständigen Adressen die Wegbeschreibung in Maps öffnen.
- Unter **Finanzen** kannst du Ausgaben und Belege erfassen und den Jahressteuerbericht als PDF oder XLSX herunterladen. Einnahmen werden dem Spieldatum zugeordnet. Die Vereinsabrechnung verwendet die feste Pauschale. Persönliche Fahrtkosten gehen in den Überschuss und den Steuerbericht ein.
- Der Stundenverdienst verwendet die erfasste Gesamtabwesenheit. Unvollständige Angaben erscheinen als Teilsummen. Altwerte wie Excel-Netto und Genehmigungen bleiben in vorhandenen Daten erhalten. Die neue Statistik berechnet den Überschuss aus Honorar, persönlichen Fahrtkosten und beruflichen Ausgaben.
- Der Abgleich läuft, solange RefPro geöffnet ist. Konflikte zwischen zwei Geräten werden im Profil angezeigt. Bei schlechtem Netz bleiben Änderungen lokal und RefPro versucht den Abgleich erneut.

- **Statistik → Bisherige Spiele importieren** öffnet XLSX, XLS und CSV lokal und fasst erkannte Spiele, Fahrten und berufliche Ausgaben zusammen. Die vollständige Spaltenzuordnung steht unter **Erweiterte Einstellungen**. Dort findest du auch die Excel-Mustervorlage und den Importverlauf.
- Das zentrale Mannschaftsverzeichnis ordnet Teams aus EasyRef und Tabellen anhand ihrer Namen und Aliasse zu. Die App zeigt freigegebene Vereinslogos oder neutrale Platzhalter.

## Bereitstellung

Die [Einrichtung von Supabase, Cloudflare und Gebührenkatalog](RELEASE-0.17.md) gehört zur Bereitstellung. Das Projekt kann lokal ohne Backend als statische PWA ausprobiert werden.

```sh
python3 -m http.server 3000 --bind 0.0.0.0
```

Automatisierte Prüfungen und Browserprüfungen mit fiktiven Daten starten so.

```sh
npm ci --prefix tests
npm test --prefix tests
npx --prefix tests playwright install chromium
npm run browser --prefix tests
```

`REFPRO_CHROMIUM` kann auf ein vorhandenes Chromium zeigen. Die Browsertests verwenden einen lokalen HTTP-Server und simulierte Supabase- und Worker-Antworten. Die SQL-Prüfung wendet die Migration in einer isolierten PostgreSQL-Instanz mit nachgebildeten Alttabellen an.

Die mitgelieferten JavaScript-Bibliotheken sind Supabase JS 2.120.0, fflate 0.8.2 pdf-lib 1.17.1 und PDF.js 4.10.38. Die Lizenzen liegen in `assets/vendor`.
