# RefPro 0.17-beta.1 · Beta- und Freigabebericht

## Stand und Vorschau

Die Anwendung wird auf dem Entwicklungsstand von `feature/refpro-0.17` gebaut. Der Stand zur Prüfung liegt auf `preview/refpro-0.17`. Die [feste Cloudflare-Vorschau](https://preview-refpro-0-17.ref-pro-7k9.pages.dev) zeigt den Git-Stand des Vorschau-Branches. Die [Commitliste](https://github.com/Reindl91/referee-pro/commits/preview/refpro-0.17) weist die genaue Revision aus.

Die Vorschau enthält die neue Oberfläche und kann bestehende Konten über die bisherigen Schnittstellen verwenden. Die Beta-Verwaltung, die serverseitigen Freigaben und die neue Löschschnittstelle brauchen einen Worker und eine Datenbank mit den zugehörigen Änderungen. Die produktive Supabase-Datenbank und der produktive Worker werden für diese Vorschau weiterverwendet, solange die Vorschau keine getrennten Bindings erhält. Die neue Registrierung bleibt auf dem bisherigen Serverstand in der Vorschau geschlossen. Die Veröffentlichung als öffentliche Beta setzt die unten beschriebenen Abnahmen voraus.

## Funktionen

| Bereich | Umsetzung |
| --- | --- |
| Konto und Einrichtung | Bestehende Anmeldung, E-Mail-Bestätigung, Passwort-Reset, Anmeldedauer, Passkeys und private Synchronisation. Der Einrichtungsassistent ist fortsetzbar. IBAN und EasyRef sind freiwillig. Im Profil sind Kalender, Fahrt, persönliche Daten und Abrechnung getrennt. |
| Registrierung | Geschlossen, manuelle Freigabe, Einladung oder öffentlich. Die Datenbank prüft neue Auth-Konten vor der Anlage. Einladungscodes sind einmalig, an die E-Mail-Adresse gebunden und sieben Tage gültig. Ein neuer Datensatz erhält keine Adminrechte. Freischaltung setzt eine bestätigte E-Mail voraus. |
| Administration | Kontozahlen und Filter, Kontoansicht mit Rolle, Status, Anmeldung, gemeldeter Aktivität, App-Version, Spiel- und Speicherzahl, individuellen Freigaben und Limits. Die Ansicht zeigt keine privaten Dokumente, IBAN oder Abrechnungen. Kritische Änderungen werden protokolliert. Das vorhandene Administrator-Basiskonto ist geschützt. |
| Berechtigungen | Standardbenutzer, Beta-Tester und Administrator. Der Server prüft Freigaben für API-Abrufe, Diagnosezugänge und Schreibzugriffe auf Coaching- und Excel-Importdaten. Eigene bereits synchronisierte Daten bleiben exportierbar. Ein Browser kann Daten seines eigenen Kontos lokal auswerten. Das Ausblenden der erweiterten Vereinsauswertung ist daher eine Bedienungsfreigabe und keine Geheimhaltung eigener Daten. |
| Dokumente | Kamera und Dateiauswahl werden vor dem Ablegen als verlässliche Bytes gelesen. PDFs und bekannte Bildformate einschließlich HEIC/HEIF werden erkannt. Über 50 MiB versucht die App eine Verkleinerung in einem Browser mit passendem Bilddecoder. Offene Dokument- und Abrechnungsansichten blockieren den Upload nicht. Der Status bestätigt Speicher und Zuordnung. Wiederaufnahme bei verfügbarer Verbindung, Zeitlimit für die Anfrage und manuelle Wiederholung über „Jetzt abgleichen“. Ältere lokale Dokumente werden erneut in die Warteschlange aufgenommen, wenn ihre Spielreferenz und Datei vorhanden sind. |
| Kontolöschung | Eigener Löschantrag oder Antrag durch die Administration. Die endgültige Ausführung erfordert eine Bestätigung und einen getrennt konfigurierten serverseitigen Storage-Schlüssel. Der Server blockiert das geprüfte Konto, entfernt private Storage-Dateien in begrenzten Stapeln und löscht anschließend Auth- und App-Daten. Solange die Ausführung nicht eingerichtet ist, bleibt der Löschantrag sichtbar. Der Löschablauf ist keine automatische Bereinigung einzelner, inzwischen unreferenzierter Storage-Objekte. |
| Vereinsstatistik | Ausschließlich bestätigte Katalogvereine. Historische Spielorte können den Heimverein ergänzen. Unbekannte Texte stehen getrennt zur Prüfung. Kombinierte Filter nach Spielzeit, Verband, Liga und Altersklasse aus den Spieldaten. Ein Verein zählt pro Spiel höchstens einmal. Antippen öffnet Einsätze nach Heim/Gast, Spielzeit, Liga und Funktion. |
| Zentraler Katalog | Vorhandene Vereins-, Logo- und Hallenverwaltung einschließlich alternativer Ortsnamen. Mögliche Vereinsdubletten werden beim Bearbeiten angezeigt. Die Zusammenführung im Entwurf leitet alte Vereinskennungen auf den Zielverein um. Hinweise zu Vereinen und Eishallen laufen über die Rückmeldungen. Veröffentlichung zentraler Inhalte bleibt ein eigener administrativer Schritt. |
| Spielbetrieb | EasyRef, offizieller Spielplan, Ergebnisse, Spielberichte und der zentrale Cache bleiben bestehen. Die optionale Priorisierung nutzt tatsächliche Termine im gemeinsamen Cache sowie erlaubte Wettbewerbshinweise. Kontingente gelten für neue externe Abrufe. Persönliche Synchronisation verwendet diese Kontingente nicht. |
| Feedback und Updates | Rückmeldungen mit Kategorie, optionalem kleinem Screenshot, technischer Vorschau und freiwilliger Diagnoseübertragung. Administration kann den Bearbeitungsstand ändern und antworten. Die Version steht im Profil. Der Service Worker hält den vorgeladenen Satz statischer Dateien zusammen. Ein wartendes Update kann nach Sicherung der Eingaben übernommen werden. |

### Einschränkungen mit praktischer Bedeutung

- Der iPhone-Fehler durch die blockierende Dokumentenansicht war im Code und im automatisierten Ablauf reproduzierbar. Die direkte Übertragung aus Safari und der installierten iPhone-PWA zur tatsächlichen Vorschau muss auf dem echten Gerät bestätigt werden. HEIC-Dateien können auf Geräten ohne passenden Decoder heruntergeladen werden.
- Ein alter lokaler Dateispeicher ist nur unter seiner ursprünglichen Adresse verfügbar. Falls die Datei in einer alten Hash-Vorschau oder in einer anders installierten PWA liegt, dort zuerst eine vollständige private Sicherung exportieren. In der festen Vorschau importieren. Dateireferenzen werden vorhandenen Spielen nach ID hinzugefügt. Bei anderen Abweichungen bleiben Varianten zur Prüfung erhalten.
- Eine dauerhaft abgelehnte Datei bleibt lokal und kann den Cloud-Abgleich des zugehörigen Snapshots verzögern. Speichergründe und Verbindungsfehler werden angezeigt. Der Pilot soll diesen Fall samt Backup praktisch prüfen.
- Der Cloudflare-Cache meldet instrumentierte Treffer für manuelle DEB-Abfragen. Die App stellt keine ungemessene globale Trefferquote dar. Die Aktivität und Synchronisationsanzeige basiert auf freiwillig im Konto genutzten App-Verbindungen und einer gedrosselten Statusmeldung. Verwendete Funktionen lassen sich daraus nicht vollständig erfassen.
- Belege aus alten Versionen, externe Regeldokumente, vorhandene Teamlogos und bestehende manuelle Korrekturen bleiben an ihren bisherigen Datensätzen. Bei unbekannten Vereinen oder mehrdeutigen Orten ist eine manuelle Prüfung nötig. Der Katalog hat dokumentierte Lücken bei älteren oder unveröffentlichten Mannschaftsmeldungen.
- Die Beta-Verwaltung kontrolliert die regulären App-Rollen. Die endgültige Datenlöschung durch den Server setzt den separaten Schlüssel, die Datenbankmigration und eine geprüfte Löschung mit Testdaten voraus. Lokal exportierte Sicherungen und Kopien auf Geräten werden dadurch nicht aus der Ferne entfernt.

## Sicherheitsprüfung und Datenbank

Die lokale SQL-Prüfung prüft den privaten Bucket, Kontoisolation, fremde Pfade, manipulierte Konto-IDs, Rollenwechsel, geschützte Administratoren, Freigabe erst nach E-Mail-Bestätigung, Einladungswiederverwendung, Zugriff auf Feedback sowie Storage- und Arbeitsbereichsgrenzen. Der serverseitige Löschprozess prüft den Zielaccount unabhängig vom Browser und gibt den letzten Schritt erst frei, wenn der private Storage der betreffenden ID bereinigt ist.

Sicherung und bestehende Maßnahmen stehen in der [Rollout-Anleitung 0.17](supabase/ROLLOUT-0.17.md). Die neue [Beta-Migration](supabase/migrations/202612100002_refpro_beta.sql) fügt private Tabellen, RPCs und Prüfregeln hinzu. Sie löscht keine vorhandenen Profile, Spielstände, Dokumente, Honorare oder Fahrtkosten. Der Standard für neue Tabellen und Registrierungen ist geschlossen. Die [Beta-Prüfabfrage](supabase/verify_beta.sql) ist lesend. Der [strukturelle Rollback](supabase/rollback_beta_unused.sql) bricht bei vorhandenen Beta-Daten ab. Nach einem echten Pilotlauf schließt man die Registrierung und stellt die geprüfte frühere App- und Worker-Version wieder bereit. Die Beta-Tabellen werden als Nachweis und zur Datenerhaltung aufbewahrt. Bestehende Storage-Dateien bleiben dabei im privaten Bucket.

## Kosten, Grenzen und Pilotgröße

| Ressource | Vorgabe bzw. Annahme |
| --- | --- |
| Manuelle DEB-Abrufe | Standard 2 pro UTC-Tag und 180 Sekunden Abstand. Beta 6 und 90 Sekunden. Administration 12 und 30 Sekunden. Anpassbar auf 0–30 und 30–3600 Sekunden, sowohl je Rolle als auch je Konto. Treffer im manuellen Cache zählen nicht als externer Abruf. |
| DEB-Warteschlange | Höchstens 50 externe Abrufe pro UTC-Tag. Ausgangswert 40 für den gemeinsamen Anteil und ein Intervall von fünf Minuten. Einstellungen können die globale Grenze nicht erhöhen. |
| Browser Run | Maximal 600 kostenlose Sekunden pro Tag gemäß bestehender Tarifannahme. RefPro stoppt spätestens bei prognostizierten 540 Sekunden. Die interne Grenze ist im isolierten Beta-Worker auf 120–540 Sekunden absenkbar. Unklare Verbrauchsdaten pausieren neue Starts. |
| EasyRef und Logos | Separates Debouncing, privater Kalender-Cache und unabhängige Limits. Bestehende Obergrenzen von 900 Kalenderabrufen und 96 Logoladevorgängen täglich. EasyRef selbst verbraucht für ICS keine Browserzeit. |
| Supabase Storage | Beta-Limits beim Freigabestatus standardmäßig 25 MiB pro Benutzer und 750 MiB gemeinsam. Einzelne Benutzer 0–100 MiB. Bestehendes Oberlimit für einzelne Dateien 50 MiB. Regeln zählen die im privaten Bucket gespeicherten Bytes einschließlich unreferenzierter Dateien. Die Werte im Anbieter-Dashboard sind vor der Freigabe zu prüfen. |
| Supabase Datenbank | Der bestehende Snapshot-Grenzwert von 8 MiB je Konto bleibt bestehen. Screenshots in Rückmeldungen haben ein eigenes Gesamtbudget von 12 MiB. Aktivität wird in Intervallen statt bei jedem Tippen protokolliert. |

**Größenordnung.** Die 750 MiB gemeinsamer privater Speicher entsprechen ohne Vorbestand etwa 30 Konten am jeweiligen Standardlimit von 25 MiB gleichzeitig. Bei durchschnittlich 5–10 MiB privatem Speicher entspräche derselbe Vorrat rechnerisch etwa 75–150 Konten. Das sind Speicherrechnungen und keine zugesicherte gleichzeitige Last. Beispiel für einen kontrollierten Pilot mit 20 Konten und jeweils 5–10 MiB sind 100–200 MiB Speicherbedarf. Mit einem zweiten Gerät kommt bei erstmaligem vollständigem Abruf grob das gleiche Datenvolumen als Egress hinzu. Zentrale Spielpläne und Ergebnisse wachsen mit den Wettbewerben, nicht linear mit der Kontozahl.

Empfohlen ist der erste freigegebene Pilot mit 10–20 Konten und später eine Erweiterung anhand echter Speicher-, SQL-, E-Mail-, Worker- und Browser-Run-Werte. Bei mehreren Stunden geöffneten Clients erzeugt auch der periodische Abgleich Anfragen. Als Rechenbeispiel erzeugen 20 Konten mit zwei Stunden Vordergrund je einem aktiven Gerät rund 2.400 Abgleichzyklen am Tag bei einem Minutenintervall. Die tatsächliche Nutzung, Hintergrundunterbrechungen, Teamlogoauslieferung, Gerätewechsel und Abrechnungsdateien beeinflussen den Wert. Das Dashboard liefert erst nach Pilotstart eine belastbare Messung.

## Freigabeschritte

1. Einen isolierten Testbestand auf einem freigegebenen kostenlosen Supabase-Projekt und mit separater Vorschau-Service-Bindung bereitstellen. Auf der bestehenden Produktionsumgebung keine Migration ohne ausdrückliche Freigabe ausführen. Die erlaubten Auth-Redirects und Preview-CORS pro Testdomain prüfen und gegebenenfalls anpassen.
2. Bestehendes Schema, Konten, Metadaten und Storage separat sichern. Sicherungsexport an einem Testbestand zurückspielen. Original-Administratorkonto mit sicherem Zugang verifizieren.
3. Migration im isolierten SQL Editor anwenden. Lesende Beta-Prüfabfrage ausführen. Auth-Trigger und tatsächliche E-Mail-Zustellung mit Testadressen prüfen. Einmalig kontrollieren, dass Auth beim E-Mail-Update die Freigabe auslöst und dass die Storage-Metadaten `size` beim Schreiben enthalten. Die Dienstleister- und Verarbeitungsdaten für das gewählte Setup dokumentieren.
4. Beta-Worker separat bereitstellen und das Pages-Preview-Binding auf ihn setzen. Für endgültige Kontolöschung ausschließlich im serverseitigen Beta-Worker ein zulässiges `SUPABASE_BETA_STORAGE_KEY`-Secret einrichten. Datenbankfunktionen, das private Bucket und die Löschung mit fiktiven Dateien prüfen. Niemals den Schlüssel im Frontend veröffentlichen.
5. Betreibername, ladungsfähige Anschrift, Kontakt, Datenschutzerklärung, Beta-Bedingungen, Rechtsgrundlage und Aufbewahrungs-/Löschfristen vervollständigen. Hosting-, Auth-, E-Mail- und sonstige Dienstleister, Übermittlungen, Nutzerrechte und Verfahren zur Kontolöschung benennen. Texte und Dienstleisterprüfung müssen vom Betreiber bestätigt werden. In der App werden keine Platzhalter als Rechtsinformationen veröffentlicht.
6. Erst nach dieser Prüfung technische Freigabe im SQL Editor der vorgesehenen Umgebung bestätigen. Danach das gewünschte Registrierungsverfahren in **Administration → Beta-Verwaltung** wählen. Für den ersten realen Pilot **manuelle Freigabe** wählen und Supportweg festlegen. Geschäftliche oder private Rollenrechte nicht aus dem Namen des Benutzers ableiten.
7. Deployments der öffentlichen Website und des produktiven Workers erst nach ausdrücklicher Freigabe. Bis dahin mit dem Vorschau-Link testen.

Die technische Freigabe muss nach erfolgreicher Prüfung bewusst gesetzt werden. Eine Einstellung auf öffentlich im Adminbereich allein öffnet die Registrierung nicht.

```sql
-- Erst nach dokumentierter Prüfung in der vorgesehenen Umgebung.
update rp17_private.beta_settings set operator_ready = true where singleton;
```

Zum Zurückrollen bei einer Laufzeitstörung die Registrierung schließen, die geprüfte vorige App und Worker-Version ausrollen und die Daten erhalten.

```sql
update rp17_private.beta_settings
set registration = 'closed', operator_ready = false where singleton;
```

## Verifikation und Praxistest

Der Freigabestand hat **63 automatisierte Tests und 7 Browsertests** bestanden.

Die automatisierten Tests laufen gegen eine lokale SQL-Instanz, Worker-Fixtures und getrennte Browserprofile mit simuliertem Supabase-Storage. Sie prüfen den vorhandenen Spielablauf und insbesondere Freitextausschluss und Vereinsnormalisierung, kombinierte Statistikfilter, Kontentrennung, Freigabe und Einladung, betroffene Schreibzugriffe, Größen- und Abruflimits, Dokumentenübertragung in beide Richtungen, eine gewöhnliche Datei aus der Dateiauswahl, Kameraeingang, bereits vorhandene Dateien, Statuswechsel, Wiederholung, Offline-Wiederaufnahme, Abrechnung und synchronisierte Entfernung aus dem Spiel. Die Browserprüfung nutzt Desktop und iPhone-Emulation. Ein echtes iPhone, Live-E-Mail-Zustellung, die neue Datenbankmigration in einer getrennten Supabase-Instanz, die Live-Storage-Regel und eine endgültige Kontolöschung dort sind eigene Abnahmeschritte.

- Öffne auf **iPhone und Desktop dieselbe feste Vorschauadresse** und melde dich mit demselben Konto an. Prüfe Safari und die installierte PWA getrennt, falls du beide benutzt.
- Erstelle vom iPhone ein Kamerafoto und füge eine vorhandene PDF aus „Dateien“ hinzu. Lass das Spielfenster geöffnet. Warte auf „Synchronisiert“ und prüfe auf dem PC Öffnen und Inhalt. Prüfe den Rückweg PC → iPhone und das Löschen aus dem Spiel.
- Unterbrich während eines weiteren Uploads die Verbindung. Stelle sie bei geöffneter App wieder her und prüfe den Status und die Datei. Prüfe eine erzeugte PDF-Abrechnung und einen alten lokalen Beleg. Für ausschließlich lokal unter einer alten Vorschau-Adresse sichtbare Dateien verwende die vollständige Sicherung.
- Prüfe in der Vereinsstatistik alle Spielzeiten sowie je einen kombinierten Filter für DEB und BEV. Prüfe den Zusammenfall von Tölz und EC Bad Tölz, die separate Prüfliste und eine nach dem erneuten Laden erhaltene Korrektur. Vergleiche Honorar, Kilometer und die zugrunde liegenden Notizen.
- Mit freigegebener isolierter Infrastruktur teste Registrierung, E-Mail-Zustellung, ausstehende Freigabe, Einladungsbindung, Reset, Sperrung, Rollenwechsel und Aufhebung individueller Rechte. Versuche fremde Kontopfade mit zwei **fiktiven** Standardkonten. Prüfe außerdem, dass der vorhandene Administrator geschützt bleibt.
- Erstelle eine Testmeldung mit und ohne Screenshot. Überprüfe, welche Daten vor dem Senden angezeigt werden. Antworte in der Administration und prüfe die Rückmeldung. Schicke einen Löschantrag nur für ein entbehrliches Testkonto und prüfe Daten und Dateien vor und nach Abschluss.
- Teste ein Update mit einem offenen Entwurf und einem noch lokalen Dokument. Speichere den Entwurf und übernimm das Update. Prüfe, dass Anmeldung und lokale Dateien erhalten bleiben. Teste Hell/Dunkel auf dem iPhone und Desktop.
