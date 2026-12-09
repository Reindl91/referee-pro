# RefPro 0.17 bereitstellen

## Supabase und E-Mail

1. Mit der [Supabase-Anleitung für den SQL Editor](supabase/ROLLOUT-0.17.md) den bisherigen Stand exportieren und den privaten Dokumentenspeicher einstellen. Die Anleitung enthält die vollständige Migration, eine lesende Prüfabfrage und ein Rollback für den Stand vor der ersten Nutzung.
2. Die Migration richtet eigene versionierte Speicher- und Inhaltsdaten in `rp17_private` ein und verwendet das vorhandene Administratorkonto. Sie übernimmt Daten aus `rp_records` und `rp_content` nicht automatisch. Die Web-App 0.16.1 nutzte diese Tabellen nicht. Falls ein anderer Client dort bereits Daten gespeichert hat, Liste und Format vor einer gesonderten Übernahme im Testprojekt prüfen.
3. Die neue Anwendung erst freigeben, wenn die Prüfabfrage den erwarteten Stand meldet. Der Admin-Bereich zeigt Kontometadaten und aggregierte Speicherwerte. Persönliche Datensätze bleiben dem jeweils zuständigen Konto vorbehalten.
4. Supabase **Authentication → URL Configuration** auf `https://ref-pro.de` als Site URL setzen und `https://ref-pro.de/index.html` als Redirect URL eintragen. Test-URLs nur im zugehörigen Testprojekt erlauben. Die vorhandene SMTP-Konfiguration mit `noreply@ref-pro.de` verwenden. Die Vorlage [E-Mail bestätigen](supabase/email/confirmation.html) mit dem Betreff „Bestätige deine E-Mail-Adresse für RefPro“ und [Passwort zurücksetzen](supabase/email/recovery.html) mit dem Betreff „Setze dein RefPro-Passwort zurück“ hinterlegen.
5. Mit zwei fiktiven Testkonten Registrierung, Zustellung, Freischaltung, Sperrung, private Belege und iPhone-Installation prüfen. Safari kann die Anmeldedaten über die Apple-Passwortverwaltung speichern. Passkeys erscheinen bei aktivierter Supabase-Funktion auf kompatiblen Browsern. Für eine Freigabe die offizielle Domain als WebAuthn-RP konfigurieren und die Registrierung und Anmeldung auf einem echten iPhone prüfen.

Die genauen Dateitypen und das Größenlimit des privaten Buckets stehen in der Supabase-Anleitung. Die App setzt für Ausgabenbelege 20 MB und für andere synchronisierte Dateien höchstens 50 MB voraus. In der Cloud freigegebene Objekte werden beim Löschen in der App aus der aktuellen Dateiliste entfernt. Die Inhaltsobjekte bleiben zur Wiederherstellung und für sichere Versionswechsel physisch erhalten. Die Speicherübersicht zählt sie mit. Beim endgültigen Löschen eines Kontos oder zur Speicherbereinigung muss die Administration die betroffenen Pfade nach Sicherung über die Storage API bereinigen. Die App verwendet authentifizierte Downloads und erzeugt keine öffentlichen Dateilinks.

## Cloudflare Pages und Worker

Die statische App nutzt `/api/refpro/*` auf derselben Domain. Der Pages Functions-Router ruft darüber die Service Binding `REFPRO_API` auf. GitHub Pages kann die App weiterhin statisch bereitstellen. EasyRef-Proxy und DEB-Dienst sind an die Cloudflare-Integration gebunden.

1. `worker/wrangler.toml` prüfen und den Worker `refpro-api` mit der SQLite Durable Object-Bindung `BUDGET` und der Browser-Run-Bindung `BROWSER` im selben Workers-Free-Konto wie den Alt-Worker bereitstellen. Für produktive Verbindung und Test eine passende Konfiguration und isolierte Testdaten verwenden.
2. Für DEB LIVE einen freigegebenen Feed oder den vorhandenen Worker anbinden. Für den vorhandenen Worker `DEB_UPSTREAM_TOKEN` geheim hinterlegen und den Zugriff des Gateway-Workers autorisieren. `DEB_ACCESS_ENABLED` erst nach Prüfung der Nutzungsberechtigung auf `true` setzen.
3. In Cloudflare Pages die Service Binding **REFPRO_API → refpro-api** setzen und die Pages-Version über den bestehenden GitHub-Deploymentweg bereitstellen. Die geschützte Systemstatusseite zeigt unterstützte Integrationen, die Anzahl privater Speicherobjekte und die konfigurierten RefPro-Tageslimits. Der Browser-Run-Verbrauch und die aktiven Sitzungen kommen aus Cloudflares Browser-Bindung.

Der DEB-Gateway bündelt gleiche Anfragen und nutzt den Cache vor einem neuen Abruf. Vor jedem browserbasierten Aufruf prüft er `BROWSER.limits()`. Cloudflare zählt 600 Sekunden je UTC-Tag. RefPro reserviert 60 Sekunden für einen weiteren Abruf und pausiert Browserabrufe ab 540 gemeldeten Sekunden bis 00:00 UTC. Fehlt der Verbrauchswert, pausiert der Abruf vorsorglich bis zur nächsten erfolgreichen Prüfung. Kurzfristige Sitzungsgrenzen und die Tagesgrenze erzeugen unterschiedliche Meldungen. Bei einem vom Alt-Worker gemeldeten Tageslimit, auch wenn dieser es als HTTP 502 verpackt, gilt der gemeinsame Abrufstopp ebenfalls. Cache-Treffer und eine konfigurierte Browser-unabhängige Ergebnisquelle bleiben verfügbar. Gespeicherte Endergebnisse lösen keinen erneuten Spielabruf aus.

Cloudflares Referenzen [Browser-Run-Limits](https://developers.cloudflare.com/browser-run/limits/) · [Browser-Bindung](https://developers.cloudflare.com/browser-run/reference/browser-binding-api/)

Ein freigegebener normalisierter Feed unter `DEB_FEED_URL` ermöglicht die Zuordnung auch ohne bekannte Spielklasse. Die JSON-Wurzel enthält `games`. Ein Spiel enthält `id`, `date` im Format YYYY-MM-DD, gegebenenfalls `time`, `home`, `away`, `league`, die offizielle `source` unter `deb-online.live/spielbericht/` und bei Abschluss `status: "Beendet"`, `hs`, `as`, optional `periods` und `finish`. Im Alt-Worker-Pfad werden nur erkannte Wettbewerbe angefragt. Mehrdeutige Zuordnungen bleiben zur Prüfung offen.

Der produktive DEB-Worker ist erreichbar. Unauthentifizierte GET-Anfragen liefern HTTP 401. Die geprüfte CORS-Antwort für einen Browseraufruf von `ref-pro.de` nennt die frühere GitHub-Pages-Domain. Mit der Pages Service Binding ruft der Browser nur `ref-pro.de/api/refpro/*` auf. Der Gateway spricht serverseitig mit dem alten Worker, wodurch die alte CORS-Freigabe für die App entfällt. Laut der Nutzerprüfung kamen im Dashboard etwa 0,17 Browserstunden und 13 Sitzungen zusammen. Das entspricht ungefähr 10 Minuten und 12 Sekunden und liegt damit in der Größenordnung des kostenlosen Tageslimits. Die Zuordnung zum konkreten 502 bleibt bis zur Prüfung der Worker-Protokolle offen.

## Adressen und Routen

RefPro prüft Postleitzahlen für Deutschland, Österreich und die Schweiz aus der mitgelieferten Ortsliste. Eindeutige Hallen aus dem zentralen Verzeichnis werden beim EasyRef-Import mit Adresse übernommen. Bestehende Adressen lassen sich in den neuen Feldern weiterbearbeiten.

Persönliche Strecken speichern Hin- und Rückfahrt sowie optional die Fahrzeit. Ein früheres Spiel kann auch dann als Vorschlag dienen, wenn nur die Gesamtkilometer bekannt sind. Die Strecken werden im bestehenden privaten Konto-Datensatz synchronisiert. Die bestehende Migration deckt dieses Datenformat ab. Nach einem Wechsel der Heimatadresse zeigt das Profil die betroffenen Strecken zur Überprüfung an. Bestehende Spielkilometer bleiben erhalten. Google Maps erhält Start und Ziel erst beim Öffnen des Links.

Die [PLZ-Daten](data/postcodes17.json) stammen von [GeoNames](https://www.geonames.org/) über [zauberware, Stand 10.11.2026](https://github.com/zauberware/postal-codes-json-xml-csv/tree/b10e9ee35a8ed552cb19733b71b047a2185a5a12). RefPro reduziert die Datensätze auf Land, PLZ und Ortsname und entfernt Dubletten. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

## Gebühren 2026/27

Die im Projekt vorhandenen DEB- und BEV-Sätze bleiben als Ausgangsdaten im Administrationsbereich. Ihre offiziellen Dokumente konnten in der Entwicklungsumgebung nicht abgerufen werden. RefPro verwendet für automatische Standardvorschläge nur Sätze, die anhand einer offiziellen Quelle geprüft wurden. Das Bearbeiten eines geprüften Satzes setzt seine Freigabe bis zur erneuten Prüfung zurück. Persönliche Sätze und manuelle Sonderfälle bleiben möglich. In der Administration je Saison, Spielklasse, Runde und System den offiziellen Beleg eintragen, den Satz prüfen und die Inhalte veröffentlichen. Fertige Abrechnungen behalten ihren damaligen Betrag.

Offizielle Portale [DEB-Downloadportal](https://www.deb-online.de/downloadportal/) · [BEV](https://www.bev-eissport.de/)

## Freigabeprüfung

Die Tests verwenden fiktive Daten in einem isolierten Datenbank- und Browseraufbau. Vor einer produktiven Freigabe in der freigegebenen Testumgebung prüfen, ob E-Mail-Zustellung, Passkeys auf einem echten iPhone, Streckenabgleich, Ergebnisquelle und Datenbestand mit dem produktiven Setup übereinstimmen. Für den HTTP-502-Befund die Cloudflare-Protokolle und die Nutzungsmetriken des Alt-Workers heranziehen.

## Zentrale Mannschaften und Vereinslogos

RefPro bringt einen redaktionellen Startkatalog mit 98 Vereinen aus den DEB-, BEV- und benachbarten Wettbewerben mit. Dazu gehören die im Projekt vorhandenen Nachwuchs- und Oberliga-Namen sowie ergänzte Vereinsnamen und Aliasbegriffe. Die Ligazuordnungen dienen dem Namensabgleich und können sich zwischen Spielzeiten ändern. Für den saisonaktuellen Abgleich dienen die öffentlich einsehbaren Wettbewerbsübersichten. Der Startkatalog deckt keine vollständige Saisonmeldung ab. [DEB LIVE](https://deb-online.live/) · [BEV](https://www.bev-eissport.de/)

Unter **Administration → Zentrale Inhalte → Mannschaften und Vereinslogos** lassen sich Kennungen, Namen, Aliasse, Spielklassen, öffentliche Hallenanschriften und Quellen korrigieren. Veröffentlichte Katalogdaten haben Vorrang vor den mitgelieferten Daten. Eine Kennung sollte nach ihrer Vergabe stabil bleiben. Der Abgleich verwendet Namen und Aliasse. Mehrdeutige Einträge zeigen einen neutralen Platzhalter.

RefPro bringt keine Vereinswappen mit. Berechtigte Administratoren können ein Rasterbild hinterlegen, die Nutzungsberechtigung dokumentieren und das Logo für den einzelnen Verein bestätigen. Erst mit aktivierter zentraler Logoanzeige werden bestätigte Bilder angezeigt. Die App speichert verkleinerte Bilder im vorhandenen zentralen Inhaltsdatensatz. Für Bilder und übrige zentrale Inhalte gilt zusammen das vorhandene Limit von 1 MB. Logoanzeige und EasyRef-Zuordnung benötigen keine Browser-Run- oder Ergebnisanfrage.

## Historische Spiele aus Tabellen übernehmen

Unter **Statistik → Bisherige Spiele importieren** öffnet RefPro XLSX, XLS und CSV in einem lokalen Browser-Worker. Für Datumsangaben, Währungen und Zahlen werden verbreitete deutsche Formate erkannt. Datumszellen mit Excel-Seriennummern und der Kalendermodus 1904 werden unterstützt. RefPro führt keine Makros aus und wertet keine Formeln aus. Bereits in der Datei gespeicherte Formelwerte können übernommen werden.

Nach der Dateiauswahl erkennt RefPro Spiele, Einnahmen, Ausgaben, Fahrten und Übersichtsblätter. Die Vorschau zeigt Spiele, Einnahmen, gefahrene Kilometer, Fahrtkosten, weitere Ausgaben und Überschuss. Einnahmen und gefahrene Strecken werden eindeutig passenden Einsätzen zugeordnet. Reine Übersichten können öffentliche Hallenadressen ergänzen. Summen, vorbereitete Formelzeilen und geplante Streckenkilometer werden dabei nicht als Buchungen übernommen.

Getrennte Ausgaben werden als berufliche Ausgaben gespeichert. Buchungen ohne eindeutiges Datum bleiben bei einer belegbaren Saison in dieser Saison und werden nicht willkürlich einem Kalendertag zugeordnet. RefPro überspringt erkannte Dubletten. Bei Mehrdeutigkeiten zeigt die Vorschau die betroffenen Felder. Blattart und vollständige Spaltenzuordnung stehen unter **Erweiterte Einstellungen**. Der Importverlauf unterstützt das Rückgängigmachen der Spiele und Ausgaben gemeinsam. Die Arbeit bleibt im Browser und die bestätigten Einträge werden über den bestehenden privaten Konto-Datensatz synchronisiert. Die Quelldatei bleibt lokal.

Historische Kilometerwerte für eindeutig erkennbare Hallen stehen im Profil als Streckenvorschläge bereit. Bei unterschiedlichen Werten hält RefPro die Auswahl zur Prüfung offen. Gespeicherte Standardstrecken bleiben gültig, bis sie ausdrücklich geändert werden.

Der Tabellenleser ist SheetJS Community Edition 0.20.3, bereitgestellt als lokale Browserdatei aus dem NPM-Paket mit dem SHA-512-Integritätswert `703RN/3OdsRD5mtse2HBX7Um7xwaP9tlswEG6svOtjqokXoX7rJdQj7DyabD2I+xk22RgaIIU+R6BHgkpZGB/w==`. [Paket-Metadaten](https://registry.npmjs.org/@e965%2fxlsx/0.20.3) · [Apache-2.0-Lizenz](assets/vendor/LICENSE-xlsx)
