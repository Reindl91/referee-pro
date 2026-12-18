# RefPro 0.18.1-beta.1 · Integrationsstand 18.12.2026

**Keine Livefreigabe.** Ausgangspunkt ist 9d09887 (0.18.0-rc.10) im bestehenden Releasezweig. main 8b63869 enthält 0.16.1. Der frühere lokale Entwicklungszweig, die aktiven Pages- und Worker-Artefakte, der Logo-Hotfix und die privaten Prüfscripte fehlen in dieser Umgebung. Vor Deployment im ursprünglichen Arbeitsbereich abgleichen und Änderungen selektiv übernehmen. Niemals diesen Stand über Produktion oder die vorhandene Beta kopieren. Keine Vollmigration. K3 bleibt gesperrt.

## Nachweise

- Lesende Bestandsprüfung durchgeführt. Zahlen und private Prüfdaten bleiben außerhalb des öffentlichen Repositorys. Kein Backfill ausgeführt.
- [DEB-Spielbericht](https://deb-online.live/spielbericht/?gameId=a87654b3-2b33-4f68-9880-55f6abc3bedb) über die [Oberliga Süd](https://deb-online.live/liga/herren/oberliga-sued/?divisionId=21614) im lokalen Chromium. Öffentliche Seiten und Widgets per HTTPS über curl geladen. Ergebnis vom 13.12.2026, Deggendorfer SC gegen Tölzer Löwen 6:2 (3:0, 2:1, 1:1). visibleSheet las vier Offizielle. Keine Aussage über die Aktualität des Provider-Caches, BEV-Livezugriff oder den externen Cloudflare-Abruf.
- npm --prefix tests test prüft Fixtures, synthetische Fälle und PGlite. npm --prefix tests run browser nutzt Chromium mit simulierten Konten, APIs und Mobilansichten. Kein physisches iPhone. Wrangler baut mit dem Testprofil ohne Upload. CI im Featurezweig veröffentlicht nichts.
- Die separat verwaltete vollständige Feedbackliste war nicht verfügbar. Einzelstand der nachweisbaren Aufträge folgt.

| Auftrag | Stand und offene Prüfung |
| --- | --- |
| RP-001 | Profil und Anrede aus rc.10, lokale Profilsynchronisierung getestet |
| RP-002 | Abgleich bei laufendem EasyRef-Import lokal getestet, neue Anbindung offen |
| RP-003 | Private Standardstrecken im Bestand, keine Live-Routingprobe |
| RP-004 | Zeitplanung und Pauschalen lokal geprüft, reale Abrechnung offen |
| RP-005 | Eigene Coachingberichte und Anhänge mit Testkonten geprüft |
| RP-006 | Spielansichten und mobile Aktionen lokal geprüft |
| RP-007 | Berechtigungen lokal geprüft. Kontaktzuordnungen und SPD-Link ungeklärt. Nur geprüfte Daten privat an supabase/release/0181-library.sql übergeben. Keine automatische Ausweitung von Verbandsrechten |
| RP-008 | Nächster Einsatz bleibt fest. Auswahl und Reihenfolge weiterer Kennzahlen in ui17, geräteübergreifende Abnahme offen |
| RP-009 | Wettbewerbsabruf, Zeitfenster und Folgeprüfung ab 08 Uhr Berlin. Reale Quoten, Cron, Verzögerungen und Leistungsgrenzen offen |
| RP-010 | Freischaltungsmail aus Beta, separater Eingangshinweis mit signiertem Testereignis, keine echte Zustellung |
| RP-011 | Kartenaufruf lokal geprüft |
| RP-012 | Linkanlage mit gespeicherten Spielplänen im Browser geprüft. Direktabruf abgeschlossener Spiele vorbereitet. Zukünftige Spiele brauchen weiterhin den Spielplan |
| RP-013 | Excel und Finanzschutz lokal geprüft. Historische Zuordnung braucht passende offizielle Saisonquellen |
| RP-014 | Archive, mehrdeutige Treffer und Rücknahme lokal geprüft. Neue Serververarbeitung benötigt Abnahme |

## Betrieb und Rücknahme

1. Im Originalzweig Arbeitsstand, Berechtigungen, Budget und Deployments abgleichen. npm ci --ignore-scripts jeweils in tests, worker und .github/refpro-test. Vor jedem Rollout verschlüsselte Sicherung und Restore-Probe gemäß FREIGABE-0.18.md, laufende Deployment-IDs und Git-SHA festhalten. Bestehende Konten und Dateibestände unverändert lassen.
2. Nur die beiden additiven SQL-Dateien 202612180001 und 202612180002 nach Schemaabgleich isoliert prüfen. Service-RPCs ausschließlich serverseitig. Erst nach Freigabe auf Produktion anwenden. Keine früheren Migrationen wiederholen.
3. RP181_BACKGROUND aktiviert die vorhandene 15-Minuten-Cron-Anbindung. RP181_BACKFILL erlaubt zusätzlich versionsgeprüfte Ergänzungen. RP181_REPORTS erlaubt die Browserabfrage offizieller Berichte. Alle Schalter standardmäßig aus. Testkonfiguration erlaubt 8 Warteschlangenabrufe pro Tag. Schon ein Spiel kann innerhalb der ersten zwei Stunden 8 Abrufe benötigen. Ein garantierter 15-Minuten-Takt ist damit nicht belegt. Keine Erhöhung ohne belegte Freigrenzen. Ungeklärte Zuordnungen verbleiben zur Prüfung. Personen ohne ID können bei Namensgleichheit oder vertauschter Namensfolge falsch gezählt werden.
4. RP181_USAGE aktiviert stündliche Bereinigung. Vor Aktivierung des Client-Aufrufzählers Datenschutz und Cron prüfen. Zählung einmal je sichtbarer angemeldeter Online-App-Instanz und Konto. Historie umfasst 14 Berliner Kalendertage.
5. RP181_INBOX erst nach Prüfung des gemeinsamen kostenlosen Mailbudgets aktivieren. Benötigt RP181_MAIL_LIMIT, RP181_SIGNING_SECRET, RP181_SEND_KEY und RP181_CONFIRMED_OUTLOOK. Keine Werte ins Repository. Resend-Ereignis email.received an /api/refpro/inbox/resend. Signatur, Idempotenz, Link und tatsächliche Zustellung vor Abnahme prüfen.
6. Bei Fehlern neue Schalter deaktivieren, letzte geprüfte Pages- und Worker-Version wiederherstellen und abweichende Revisionen separat prüfen. Keine Rücksicherung über zwischenzeitliche Benutzeränderungen. Weder produktiver Rollback noch eine private Bereitstellung wurden hier durchgeführt.
