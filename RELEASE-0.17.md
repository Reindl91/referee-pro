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
2. Für den automatischen Spielplanabgleich einen freigegebenen DEB-/BEV-Feed anbinden. `DEB_ACCESS_ENABLED` erst nach Prüfung der Nutzungsberechtigung auf `true` setzen. [Datenformat, Architektur und Logoquellen](SPIELPLAN-0.17.md)
3. In Cloudflare Pages die Service Binding **REFPRO_API → refpro-api** setzen und die Pages-Version über den bestehenden GitHub-Deploymentweg bereitstellen. Die geschützte Systemstatusseite zeigt unterstützte Integrationen, die Anzahl privater Speicherobjekte und die konfigurierten RefPro-Tageslimits. Der Browser-Run-Verbrauch und die aktiven Sitzungen kommen aus Cloudflares Browser-Bindung.

Der DEB-Gateway bündelt gleiche Anfragen und nutzt den Cache vor einem neuen Abruf. Vor jedem browserbasierten Aufruf prüft er `BROWSER.limits()`. Cloudflare zählt 600 Sekunden je UTC-Tag. RefPro reserviert 60 Sekunden für einen weiteren Abruf und pausiert Browserabrufe ab 540 gemeldeten Sekunden bis 00:00 UTC. Fehlt der Verbrauchswert, pausiert der Abruf vorsorglich bis zur nächsten erfolgreichen Prüfung. Kurzfristige Sitzungsgrenzen und die Tagesgrenze erzeugen unterschiedliche Meldungen. Bei einem vom Alt-Worker gemeldeten Tageslimit, auch wenn dieser es als HTTP 502 verpackt, gilt der gemeinsame Abrufstopp ebenfalls. Cache-Treffer und eine konfigurierte Browser-unabhängige Ergebnisquelle bleiben verfügbar. Gespeicherte Endergebnisse lösen keinen erneuten Spielabruf aus.

Cloudflares Referenzen [Browser-Run-Limits](https://developers.cloudflare.com/browser-run/limits/) · [Browser-Bindung](https://developers.cloudflare.com/browser-run/reference/browser-binding-api/)

Ein freigegebener normalisierter Feed unter `DEB_FEED_URL` ermöglicht die Zuordnung auch ohne bekannte Spielklasse. Die JSON-Wurzel enthält `games`. Ein Spiel enthält `id`, `date` im Format YYYY-MM-DD, gegebenenfalls `time`, `home`, `away`, `league`, die offizielle `source` unter `deb-online.live/spielbericht/` und bei Abschluss `status: "Beendet"`, `hs`, `as`, optional `periods` und `finish`. Im Alt-Worker-Pfad werden nur erkannte Wettbewerbe angefragt. Mehrdeutige Zuordnungen bleiben zur Prüfung offen.

Der produktive DEB-Worker ist erreichbar. Unauthentifizierte GET-Anfragen liefern HTTP 401. Die geprüfte CORS-Antwort für einen Browseraufruf von `ref-pro.de` nennt die frühere GitHub-Pages-Domain. Mit der Pages Service Binding ruft der Browser nur `ref-pro.de/api/refpro/*` auf. Der Gateway spricht serverseitig mit dem alten Worker, wodurch die alte CORS-Freigabe für die App entfällt. Laut der Nutzerprüfung kamen im Dashboard etwa 0,17 Browserstunden und 13 Sitzungen zusammen. Das entspricht ungefähr 10 Minuten und 12 Sekunden und liegt damit in der Größenordnung des kostenlosen Tageslimits. Die Zuordnung zum konkreten 502 bleibt bis zur Prüfung der Worker-Protokolle offen.

## Adressen und Routen

RefPro prüft Postleitzahlen für Deutschland, Österreich und die Schweiz aus der mitgelieferten Ortsliste. Eindeutige Hallen aus dem zentralen Verzeichnis werden beim EasyRef- und Tabellenimport mit Adresse übernommen. Bestehende Adressen lassen sich in den neuen Feldern weiterbearbeiten. In den Spieldetails führen Apple Karten und Google Maps zur Stadionadresse. Auf dem iPhone erscheint Apple Karten zuerst. Unter **Profil** lässt sich die Reihenfolge ändern.

Persönliche Strecken speichern Hin- und Rückfahrt sowie optional die Fahrzeit. Ein früheres Spiel kann auch dann als Vorschlag dienen, wenn nur die Gesamtkilometer bekannt sind. Die Strecken werden im bestehenden privaten Konto-Datensatz synchronisiert. Die bestehende Migration deckt dieses Datenformat ab. Nach einem Wechsel der Heimatadresse zeigt das Profil die betroffenen Strecken zur Überprüfung an. Bestehende Spielkilometer bleiben erhalten. Google Maps erhält Start und Ziel erst beim Öffnen des Links.

Neue EasyRef-Spielorte ohne persönliche Entfernung werden gebündelt auf Übersicht und Spiele angezeigt. Der Dialog berechnet die Gesamtkilometer und eigenen Fahrtkosten aus einfacher Strecke oder Hin- und Rückfahrt. Eine bestätigte Strecke ergänzt offene passende Einsätze. Bereits erfasste Kilometer, historische Importe und archivierte Abrechnungen bleiben erhalten. Der Routenlink übergibt die gespeicherte Startadresse und die Stadionadresse an den gewählten Kartendienst. Die manuelle Erfassung ist davon unabhängig.

Der gemeinsame Worker übernimmt Spielstätten aus offiziellen DEB-LIVE-Spieldaten. EasyRef-Vorschläge erscheinen zunächst ausschließlich im Admin-Entwurf. Unter **Zentrale Inhalte → Eishallen** können Namen, Aliasnamen und getrennte Adressfelder geprüft und veröffentlicht werden. Private Startadressen und Entfernungen werden ausschließlich im Benutzerkonto geführt. Die Statistik **Spielorte** wertet absolvierte Einsätze nach Halle, Zeitraum und Wettbewerb aus. Erfasste Erstattungen werden getrennt von den kalkulierten beziehungsweise erfassten eigenen Fahrtkosten ausgewiesen.

Die [PLZ-Daten](data/postcodes17.json) stammen von [GeoNames](https://www.geonames.org/) über [zauberware, Stand 10.11.2026](https://github.com/zauberware/postal-codes-json-xml-csv/tree/b10e9ee35a8ed552cb19733b71b047a2185a5a12). RefPro reduziert die Datensätze auf Land, PLZ und Ortsname und entfernt Dubletten. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

## Gebühren 2026/27

Die regulären Sätze aus der DEB-Gebührenordnung und aus Anlage E der BEV-Durchführungsbestimmungen sind standardmäßig verfügbar. Der Betrag folgt aus der Liga, Wettbewerbsphase, Funktion und Besetzung. Die Pauschale enthält den Fahrtkostenanteil des Verbands. Persönliche Kilometerkosten fließen in die eigene Finanzstatistik und den Steuerbericht ein. Sonderfälle wie früher Spielbeginn oder der Ausfall eines Kollegen werden bei Bedarf manuell erfasst. Alte und bestätigte Honorare bleiben erhalten. Bei einer Änderung in der Administration muss der Satz mit Quelle, Fundstelle, Version und Gültigkeit erneut bestätigt werden. [Quellen und Abdeckung](QUELLEN-0.17.md)

## Persönliche Standardeinsätze und Honorarvorschläge

Unter **Profil → Meine Standardeinsätze** können Benutzer je Spielklasse eine in der Gebührenordnung hinterlegte Kombination aus System und Funktion speichern. Die Einstellungen gehören zum persönlichen Konto und synchronisieren sich geräteübergreifend. Ein Standard wird nur übernommen, wenn er zur konkreten Wettbewerbsphase passt. Eigene Gebührensätze haben bei passender Kombination Vorrang.

Die Spieldetails zeigen einen aktualisierten Honorarvorschlag, sobald System, Funktion oder Wettbewerbsphase geändert werden. Bestätigte, abgerechnete und historische Honorare sind vor automatischer Neuberechnung geschützt. Ein ausdrücklich eingegebener Betrag wird als manuelle Abweichung gespeichert. [Spielplanabgleich und zentrale Dateiveröffentlichung](SPIELPLAN-0.17.md)

## EasyRef-Einteilungen

**Alle übernehmen** speichert alle vorausgewählten neuen Einteilungen und konfliktfreien Änderungen auf einmal. Einzelne Spiele können abgewählt werden. Die Vorschau zählt neue, vorhandene und geänderte Einteilungen und zeigt offene Konflikte. Der automatische EasyRef-Abgleich übernimmt nach Aktivierung neue zukünftige Einteilungen. Persönliche Notizen, Kilometer und bestätigte Honorare bleiben erhalten. Bereits vorhandene eindeutige Spiele lassen sich verknüpfen, damit sie bei weiteren Abrufen als dieselbe Einteilung erkannt werden.

## Freigabeprüfung

Die Tests verwenden fiktive Daten in einem isolierten Datenbank- und Browseraufbau. Vor einer produktiven Freigabe in der freigegebenen Testumgebung prüfen, ob E-Mail-Zustellung, Passkeys auf einem echten iPhone, Streckenabgleich, Ergebnisquelle und Datenbestand mit dem produktiven Setup übereinstimmen. Für den HTTP-502-Befund die Cloudflare-Protokolle und die Nutzungsmetriken des Alt-Workers heranziehen.

## Zentrale Mannschaften und Vereinslogos

RefPro ergänzt den bisherigen Katalog mit offiziellen Mannschaftsnamen, Kürzeln und Ligameldungen aus den öffentlich einsehbaren Wettbewerbsübersichten. Die Liga dient dazu, gleiche Kürzel zu unterscheiden. Eindeutige Nachwuchs- und Reserveteams verwenden dieselbe Vereinskennung wie der Stammverein. Eine Spielgemeinschaft erhält eine eigene Kennung. Offene Saisonmeldungen und Hallenadressen sind in der Quellenübersicht ausgewiesen. [Quellen und Abdeckung](QUELLEN-0.17.md)

Unter **Administration → Zentrale Inhalte** lassen sich Namen, Aliasse, Spielklassen, verknüpfte Hallen und Quellen korrigieren. Mehrere Hallen können einem Verein zugeordnet werden. Eine konkrete Adresse wird dann aus dem Spiel übernommen oder anhand der angegebenen Halle oder des Orts eindeutig aufgelöst. Veröffentlichte Korrekturen haben Vorrang. Vereins- und Hallenkennungen sollten nach ihrer Vergabe stabil bleiben.

Auf der Startseite, in Spielen, Spieldetails, Ergebnissen, Importübersicht und Vereinsstatistik zeigt RefPro ein eindeutig zugeordnetes Original-Logo von DEB LIVE oder einen Platzhalter. Die Vereinskennung verbindet das Bild auch mit bestehenden Spielen und eindeutig zugeordneten Nachwuchsteams. Die Originaldatei wird ohne Änderung von Auflösung oder Format gespeichert. RefPro lädt sie bei Bedarf aus dem gemeinsamen Cache und kann sie danach offline anzeigen. Administratoren können die Anzeige zentral oder pro Verein deaktivieren und weitere freigegebene Originale hinterlegen. [Quellen und Lizenzumfang](QUELLEN-0.17.md)

## Historische Spiele aus Tabellen übernehmen

Unter **Statistik → Bisherige Spiele importieren** öffnet RefPro XLSX, XLS und CSV in einem lokalen Browser-Worker. Für Datumsangaben, Währungen und Zahlen werden verbreitete deutsche Formate erkannt. Datumszellen mit Excel-Seriennummern und der Kalendermodus 1904 werden unterstützt. RefPro führt keine Makros aus und wertet keine Formeln aus. Bereits in der Datei gespeicherte Formelwerte können übernommen werden.

Nach der Dateiauswahl erkennt RefPro Spiele, Einnahmen, Ausgaben, Fahrten und Übersichtsblätter. Die Vorschau zeigt Spiele, Einnahmen, gefahrene Kilometer, Fahrtkosten, weitere Ausgaben und Überschuss. Einnahmen und gefahrene Strecken werden eindeutig passenden Einsätzen zugeordnet. Reine Übersichten können öffentliche Hallenadressen ergänzen. Summen, vorbereitete Formelzeilen und geplante Streckenkilometer werden dabei nicht als Buchungen übernommen.

Getrennte Ausgaben werden als berufliche Ausgaben gespeichert. Buchungen ohne eindeutiges Datum bleiben bei einer belegbaren Saison in dieser Saison und werden nicht willkürlich einem Kalendertag zugeordnet. RefPro überspringt erkannte Dubletten. Bei Mehrdeutigkeiten zeigt die Vorschau die betroffenen Felder. Blattart und vollständige Spaltenzuordnung stehen unter **Erweiterte Einstellungen**. Der Importverlauf unterstützt das Rückgängigmachen der Spiele und Ausgaben gemeinsam. Die Arbeit bleibt im Browser und die bestätigten Einträge werden über den bestehenden privaten Konto-Datensatz synchronisiert. Die Quelldatei bleibt lokal.

Historische Kilometerwerte für eindeutig erkennbare Hallen stehen im Profil als Streckenvorschläge bereit. Bei unterschiedlichen Werten hält RefPro die Auswahl zur Prüfung offen. Gespeicherte Standardstrecken bleiben gültig, bis sie ausdrücklich geändert werden.

Der Tabellenleser ist SheetJS Community Edition 0.20.3, bereitgestellt als lokale Browserdatei aus dem NPM-Paket mit dem SHA-512-Integritätswert `703RN/3OdsRD5mtse2HBX7Um7xwaP9tlswEG6svOtjqokXoX7rJdQj7DyabD2I+xk22RgaIIU+R6BHgkpZGB/w==`. [Paket-Metadaten](https://registry.npmjs.org/@e965%2fxlsx/0.20.3) · [Apache-2.0-Lizenz](assets/vendor/LICENSE-xlsx)
