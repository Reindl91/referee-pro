# RefPro 0.18

Isolierter Release Candidate auf `test/refpro-0.17-isolated`. Produktivfreigabe und Kontoübernahme erfordern eine separate Freigabe. Die [Testvorschau](https://test-refpro-0-17-isolated.ref-pro-7k9.pages.dev/) nutzt das Supabase-Testprojekt `ltvfbktnretrccmqotbv`, `REFPRO_API_TEST → refpro-api-test` und `referee-pro-deb-test`.

## 0.18.0-rc.6

- Vergangene Spiele zeigen kompakte Ergebnisse. Die Startseite hebt den nächsten anstehenden Einsatz hervor, auch wenn zu einem früheren Spiel noch das Endergebnis fehlt.
- Erhaltene Coachingberichte und eigene Coachings haben getrennte Bereiche. Fotos und PDFs werden privat synchronisiert. Vorhandene Anhänge lassen sich gezielt in einen erhaltenen Bericht verschieben.
- Die persönliche und die zentral verwaltete Bibliothek bieten Dokumente, Links und freigegebene Kontakte. Der Zugang zu DEB- und BEV-Inhalten wird getrennt verwaltet.
- Der gemeinsame Cache priorisiert ausstehende Ergebnisse kürzlich beendeter Einsätze innerhalb der bestehenden Abrufgrenzen.
- Bestätigte Neuregistrierungen können über den vorhandenen Resend-Versand eine Freigabebenachrichtigung auslösen, sobald der Empfänger im Test-Worker hinterlegt ist.
- Apple Karten erhält die Stadionadresse oder die Stadionkoordinaten als Fahrziel und ermittelt den Startpunkt selbst. Die Wohnadresse bleibt Grundlage der persönlichen Fahrtenberechnung. Die Startschaltfläche wird auf einem echten iPhone abgenommen.
- Service Worker, Wiederherstellungsseite und Versionsanzeige sind auf diesen Release abgestimmt. Die zwei additiven Testmigrationen ergänzen Bibliothek und Freigabe-Mailwarteschlange. [Technische Änderungen und Rückrollpfad](docs/BETA-UPDATE-RP-006-011.md)

## 0.18.0-rc.4

- Anrede und Titel lassen sich unabhängig und freiwillig hinterlegen. Neue Abrechnungen übernehmen die Angaben. Archivierte Abrechnungen behalten ihren bisherigen Stand.
- EasyRef berücksichtigt Einteilungen, die während eines laufenden Abgleichs gespeichert werden, automatisch im nächsten Durchlauf.
- Persönliche Standardstrecken speichern Hin- und Rückfahrt mit Kilometern und Fahrzeiten. Änderungen der Startadresse markieren betroffene Strecken zur Prüfung.
- Spielplanung und Statistik zeigen den Zeitaufwand, getrennt nach erfassten und geplanten Zeiten. Gemeinsame Fahrten zählen einmal.
- Coachingbögen lassen sich als Fotos und PDFs privat speichern und zwischen den eigenen Geräten synchronisieren.

RefPro prüft beim Öffnen und bei der Rückkehr zur App auf Aktualisierungen. Auf der Startseite kannst du die installierte und die neue Version vergleichen und die Aktualisierung starten oder verschieben. Die manuelle Suche bleibt unter „Profil → App und Updates“.

Dieser Release verwendet die bestehenden Testkonten, Einladungen und privaten Speicherpfade. Der Update-Hinweis in der App lädt die neue Version. [Vollständiger Bericht und Hinweise für die Abnahme](docs/BETA-UPDATE-RP-001-005.md)

## Versionshinweise für 0.18.0-rc.1

- Offene EasyRef-Zuordnungen bis 72 Stunden vor dem Spiel und Ergebnisse kürzlich beendeter Einsätze priorisieren. Die Prioritätsmeldung enthält ausschließlich bekannte öffentliche Wettbewerbsadressen. Der gemeinsame Cache, die Zeitfenster und der bestehende Browser-Run-Schutz gelten weiter.
- Am Spiel zwischen ausstehendem Abruf, fehlender Begegnung, mehrdeutiger Zuordnung und Abrufstörung unterscheiden. Offizielle IDs helfen beim direkten Ergebnisabgleich. Vollständige historische Ergebnisse, bestätigte Honorare, Notizen und Abrechnungen bleiben erhalten.
- Statistik mit Saisonübersicht, Finanzverlauf, Prognose und filterbaren Spiel-, Vereins- und Hallenauswertungen. Erfasste Fahrtkosten haben Vorrang vor Kilometerpauschalen. Belege ohne Spielbezug werden nur in zeitlichen Auswertungen berücksichtigt. Bestätigte Honorare sind als solche gekennzeichnet. Die als bezahlt erfassten Honorare stehen gesondert in den Details.
- Gemeinsame Kopfzeile mit offiziellem App-Logo als Home-Link, Vorname und Profilzugang. Beim Seitenwechsel innerhalb der Anwendung bleibt der aktuelle Datenbestand im Speicher. Die separat geladene Administration führt über ihren Logo-Link zur App zurück und teilt dieselbe Sitzung.
- Acht eigene Eishockey-Avatare, Initialen oder ein optionales Profilfoto beim Anmelden eines neuen Kontos, während der Einrichtung und im Profil. Fotoausschnitt und Verkleinerung geschehen im Browser auf höchstens 256 × 256 Pixel und etwa 72 KiB Bilddaten. Ein gewähltes Foto bleibt im privaten, RLS-geschützten Profil-Snapshot. Die Bestätigungsmail und die öffentliche Registrierung erhalten das Foto nicht. Ein vor der E-Mail-Bestätigung gewähltes Foto lässt sich auf demselben Gerät übernehmen, auf einem anderen Gerät kann es im Profil gesetzt werden.
- Im Profil lässt sich ein Link zur Passwortänderung anfordern. Andere Sitzungen können widerrufen werden, während die aktuelle Anmeldung erhalten bleibt.
- Dokumentenstatus zeigt bei einem fehlgeschlagenen Upload eine direkte Wiederholung. Die vorhandene automatische Wiederholung, die Integritätsprüfung und der private Bucket bleiben maßgeblich.
- Der Service Worker speichert nur bekannte statische Dateien und kanonische HTML-Pfade für den Offline-Start. Auth-Parameter, Umleitungsantworten sowie private API-Antworten bleiben außerhalb des Caches. Der Service-Worker-Wechsel löscht keine IndexedDB-Dokumente.
- Der Administrationsstatus zeigt Konten, offene Freischaltungen, Abgleichprobleme und konkrete Konfigurationshinweise. Die zusätzliche SQL-Migration erlaubt die 0.18-Version in der Aktivitätsanzeige und ergänzt den letzten gemeldeten erfolgreichen Abgleich.

## Ressourcen und Produktionsplan

| Dienst | Isolierter Testbetrieb und Prüfpunkte |
| --- | --- |
| Cloudflare Pages und Workers | GitHub Actions veröffentlicht ausschließlich den Testbranch. HTTP-Smoke-Test prüft Version, API-Bindung und verweigerten anonymen Zugriff. |
| Browser Run | Gemeinsamer Scheduler. In der Testkonfiguration 8 Warteschlangenabrufe von maximal 10 DEB-Abrufen pro UTC-Tag, 5 Minuten Grundintervall. Gespeicherte Test-Einstellungen können abweichen. Die bestehende Obergrenze von 540 Sekunden und die Verbuchung laufender Sitzungen haben Vorrang. |
| Durable Objects | Gemeinsamer öffentlicher Cache je Testumgebung. Frische Quellen brauchen keinen zusätzlichen Abruf. Kürzlich überprüfte Ergebnisquellen werden durch einen weiteren Hinweis frühestens nach 4 Stunden erneut priorisiert. Eine Störung einzelner Quellen behält den bisherigen Cache und den Retry-Zeitpunkt. |
| EasyRef | Private kalenderbezogene Speicherung. Im Test sind 10 externe Kalenderabrufe pro UTC-Tag konfiguriert. Nutzer-Synchronisation zählt weder zum DEB- noch zum EasyRef-Kontingent. |
| Supabase und Storage | Private Snapshots, Hash-basierte Dokumentpfade und RLS. Testmigration aktualisiert zwei bestehende RPCs. Besitzeridentität und Rollenvorgaben bleiben erhalten. |
| Resend | Deutsche Vorlagen und Logo verbleiben im Repository. Die Testpipeline prüft Konfiguration und Vorlagen gegen das Testprojekt. Zustellung, Freischaltung und Rücksetzung werden separat mit einem entbehrlichen Testkonto abgenommen. |
| Routen | Gespeicherte Entfernungen und Fahrzeiten, manuelle Eingabe sowie Apple- und Google-Maps-Links. Die aktuelle Testkonfiguration enthält keinen aktiven automatisierten Straßenroutenanbieter. Kartenlinks erlauben die Routenplanung, aber keine automatische Übernahme von Straßenkilometern. |

Wenn mehrere Umgebungen oder Worker öffentliche Daten benötigen, kann später genau ein autorisierter Betreiber-Worker die Spielplan- und Ergebnisdaten nach Spiel-ID zwischenspeichern und über eine interne lesende Bindung versioniert bereitstellen. Test- und Produktivumgebung bleiben bis zu einer gesonderten Freigabe getrennt. Kalendereinträge, Anmeldeinformationen, Benutzerprofile, relative Standortabfragen und private Dokumente werden dabei getrennt gehalten. Für eine belastbare Kapazitätsschätzung sind tatsächliche Quelllaufzeiten, Browser-Run-Verbrauch und Speicherzuwachs je Testkonto über mehrere Spieltage erforderlich. Als einfache Untergrenze der Speicherplanung benötigen beispielsweise 100 Konten mit jeweils fünfzig Dokumenten à 200 KiB rund 977 MiB, vor Reserven, Egress und weiterem Wachstum.

## Sicherheitsprüfung und Migrationsfreigabe

- Der Supabase Advisor des Testprojekts meldete 9 private Tabellen mit absichtlich restriktiver RLS ohne direkte Policies. Die Tabellen werden über gezielte RPCs angesprochen. Für den kostenlosen Tarif bleibt Supabases verwaltete Prüfung auf kompromittierte Passwörter planbedingt deaktiviert. Der Advisor markiert außerdem den öffentlichen Registrierungsstatus-RPC sowie 25 für angemeldete Konten aufrufbare `SECURITY DEFINER`-Funktionen. Die SQL-Tests prüfen die eigenen Datenpfade und die serverseitigen Admin-Schranken. Eine gemeldete überlappende SELECT-Policy auf dem alten zentralen Inhaltskatalog kann später separat bereinigt werden. [RLS-Hinweis](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy) · [RPC-Hinweis](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable) · [Passwortschutz](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection)
- `supabase/migrations/202612110001_refpro_018_activity.sql` verwendet `CREATE OR REPLACE`. Die vorhandenen Berechtigungen bleiben gültig. Das Gegenstück unter `supabase/rollback/` stellt die Funktionen wieder her und lässt vorhandene Aktivitäts- und Benutzerdaten bestehen.
- Bei einer später genehmigten Produktivsetzung zunächst private Datenbank- und Storage-Sicherung erstellen, einen Rücksicherungstest und die Prüfung der bestehenden Migrationen dokumentieren. Getesteten Commit, Pages-Deployment und Worker-Version notieren. Erst nach Freigabe in der Zielumgebung prüfen, additive SQL-Migration ausführen, Worker kontrolliert bereitstellen und anschließend Pages aktualisieren. Auth-Redirects, SMTP, Einladungsmodus und die getrennten Server-Secrets vor der ersten echten Einladung verifizieren.
- Rollback-Reihenfolge bei einer späteren Freigabe. Zuerst Einladungen im betroffenen Ziel schließen. Vorherigen Pages-Stand und vorherige kompatible Worker-Version wiederherstellen. Die kleine RPC-Erweiterung nur bei Bedarf durch das SQL-Gegenstück zurücknehmen. Kein Reset der Datenbank oder der Browserdaten. `/sw-recovery` kann einen älteren fehlerhaften Worker ersetzen. Ein rollender Wechsel löscht keine ausstehenden IndexedDB-Uploads.
- Der Migrationsplan, die Grenzen des serverseitigen Prototyps und der Ablauf für den Domainwechsel stehen unter [Kontenübernahme](docs/KONTENMIGRATION-0.18.md). Die privaten Daten und der bestehende ursprüngliche Administrator bleiben im bisherigen Projekt.

## Erreichte Testabdeckung

- 69 automatisierte Tests für Verarbeitung, Gebühren, Berechtigungen, Migration, Warteschlange und Browser-Kontingent. Die Spielplandaten-Testdateien enthalten echte veröffentlichte DEB-Worker-Antworten. Die Klassenabdeckung enthält Oberliga, DNL/U20, U17 und BEV-Senioren. 65 Wettbewerbsquellen sind konfiguriert, davon 19 DEB und 46 BEV. Ein frischer authentifizierter Live-Abruf sämtlicher Wettbewerbe im neuen Build wurde zur Schonung des Testkontingents nicht ausgelöst.
- 12 Browser-Szenarien in Chromium mit Desktop- und iPhone-Ansicht. Geprüft wurden unter anderem Abrechnung, Dokumentabgleich, Upload-Wiederholung, Profilfoto, Statistik, Einladungsnavigation, Auth-Weiterleitungen, Offline-Start und Update mit lokalem Dokument. Der echte iPhone-Safari-/PWA-Test bleibt offen.
- Lokale GoTrue- und Mailpit-Prüfung mit tatsächlicher SMTP-Zustellung in den lokalen Mailfänger, E-Mail-Bestätigung, Passwortwechsel und Einladung. Die separate GoTrue-Generalprobe prüfte JWT-Trennung und selektive Kontoübernahme des Passwort-Hashes. Externe Resend-Zustellung und vollständige Löschung mit dem bereitgestellten Test-Worker bleiben gesonderte Abnahmepunkte.
- Der Cloudflare-Smoke-Test erreicht die feste Vorschau und den gebundenen Worker und prüft ungeprüfte Zugriffe. Im isolierten Supabase-Projekt sind der private Dokumenten-Bucket, die Ausführungsrechte der RPCs sowie der geschlossene beziehungsweise einladungsbasierte Registrierungsmodus serverseitig kontrolliert. Ein zurückgerollter Test mit einem fiktiven Konto in der isolierten Cloud-Datenbank bestätigte Einladung, manuelle Freischaltung, Workspace-Lese- und Schreibrechte sowie owner-basierte Storage-Metadaten. Die Testpipeline bestätigte die bestehenden 13 deutschen Vorlagen.

## Abnahme auf echten Geräten

1. Testvorschau in Safari öffnen, mit einem Testkonto anmelden und zum Home-Bildschirm hinzufügen. Auf Safari, PWA und PC Sprache, Version und Logo prüfen.
2. Profilbild zuschneiden, synchronisieren und am zweiten Gerät anzeigen. Das Foto bei einem anderen Konto und in der Abrechnung darf nicht erscheinen.
3. Persönliche Einladung auf dem iPhone öffnen, tatsächliche Zustellung der Bestätigungsmail prüfen, E-Mail bestätigen und das Konto manuell freischalten. Danach Passwort zurücksetzen und auf beiden Geräten anmelden.
4. Über iPhone-Kamera und Dateien-App je ein Dokument hinzufügen, in der Dokumentansicht den Status abwarten und am PC öffnen. Anschließend auf dem PC eine Abrechnung erstellen und auf dem iPhone abrufen. Offline hinzufügen, wieder online gehen und Löschungen in beiden Richtungen prüfen.
5. Anstehende und abgeschlossene Testeinsätze prüfen. Zuordnung, Ergebnis, Honorar und offiziellen Bericht mit der Quelle vergleichen. Statistik mit Saison- und Wettbewerbsfiltern öffnen.
6. Nur ein entbehrliches iPhone- oder Desktop-Testkonto mit fiktiven Dateien löschen. Falls die Worker-Diagnose fehlende Einrichtung meldet, `SUPABASE_BETA_STORAGE_KEY` ausschließlich als Secret im isolierten `refpro-api-test` hinterlegen. Dieser Pfad erfordert den privilegierten Backend-Schlüssel des **Testprojekts** und eine anschließende Funktionsprüfung.
7. Betreiberangaben, Datenschutzprüfung, Datenaufbewahrung, Rechtsgrundlage und Dienstleisterprüfung dokumentieren. Entwürfe stehen unter [Rechtliche Freigabe](docs/RECHTLICHE-FREIGABE-0.18.md).
