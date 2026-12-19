# RefPro 0.18.0-rc.6

> Historischer Beta-Stand. Für 0.18.0 gilt [RP-005 in der aktuellen Übersicht](FEEDBACK.md). Es bleiben ausschließlich persönlich erhaltene Coachingberichte.


Der Entwicklungszweig `feature/refpro-rp006-011` baut auf dem isolierten Beta-Zweig bei `2494232` auf. Dieser Stand übernimmt dessen bestehenden DEB-/BEV-Abgleich, die Service-Worker-Reparatur und RP-001 bis RP-005. Freigabestatus und tatsächliche Testresultate stehen im Abschluss des Auftrags. Die Entwicklungsarbeit nimmt keine produktiven Änderungen vor.

## Änderungen

| Punkt | Umsetzung und Prüfgrenze |
| --- | --- |
| RP-005 | **Erhaltene Coachings** verwalten Berichte über eigene absolvierte Einsätze, optional mit Spiel, Coach und Notizen. **Eigene Coachings** behalten Beobachtungen und Berichte. Vorhandene Anhänge lassen sich ausdrücklich in einen erhaltenen Bericht verschieben, ohne die Datei erneut zu laden. Mehrfachupload, Vorschau, Ersetzen und Löschen verwenden den privaten Dokumentenspeicher. |
| RP-006 | Vergangene Spiele starten eingeklappt. Spieltermin, Liga, Teams, End- und Drittelergebnisse und der verfügbare Spielbericht bleiben erreichbar. Abrechnung, Strecke, Ausgaben, Anhänge und technische Hinweise liegen in den Einsatzdetails. |
| RP-007 | „Dokumente & Links“ bietet Suche, Kategorien, persönliche Favoriten, sichere Links, persönliche Dokumente und Kontakte. Die neue zentrale Bibliothek prüft die Veröffentlichung und eine gesonderte, administrativ erteilte Verbandsberechtigung. Die vom Benutzer selbst bearbeitete Profilangabe allein schaltet keine Kontakte frei. Administration kann PDFs bis 2 MiB pro Datei und 20 MiB insgesamt hinterlegen, ersetzen oder ausblenden. Private Dateien laufen weiter durch den vorhandenen kontobezogenen Storage. |
| RP-008 | Der nächste Einsatz hat einen zukünftigen Berliner Spielbeginn. Das frühere Datumskriterium ignorierte die Uhrzeit und hielt ältere Einteilungen vom selben Tag oben. Laufende und ausstehende Spiele werden zeitlich getrennt. Honorare und die Finanzstatistik zählen bestätigte eigene Einsätze und erhalten die Behandlung alter historischer Datensätze. |
| RP-009 | Der vorhandene gemeinsame DEB-Worker fragt den Wettbewerb gebündelt ab. Ein angesetztes Spiel wird vor dem erwarteten Ende nicht selbst zum Anlass eines Ergebnisabrufs. Beim erstmaligen Laden eines Wettbewerbs ergänzt ein gemeinsamer Ergebnisabruf die bereits beendeten Spiele, da sie in der Vorschau des Spielplans fehlen können. Die Zielstaffel nutzt 15 Minuten, eine Stunde und sechs Stunden. Nach einer Woche endet die engere Nachverfolgung. Danach gilt der bestehende Wettbewerbspfad. Pausen, Abrufbudgets und Fehlerrückstau bleiben wirksam. |
| RP-010 | Neue Freigaben werden in derselben Datenbanktransaktion vorgemerkt. Der bestehende Worker prüft im 15-Minuten-Takt auf bestätigte E-Mail-Adressen. Resend-Einladungen und Freigabehinweise teilen sich das vorhandene Tagesbudget. Der Empfänger ist eine serverseitige Einstellung. Leasing, Wiederholung und ein stabiler Resend-Idempotenzschlüssel schützen vor Doppelversand. |
| RP-011 | Apple Karten erhält das Ziel und `dirflg=d`, ohne `saddr`. Apple Karten kann dadurch den aktuellen Standort selbst verwenden. Auf iPhones führt „Route“ direkt zu Apple Karten, sofern keine andere Karten-App ausgewählt ist. Google Maps und die Wohnadresse für Fahrtkosten bleiben erhalten. |

Der bisherige Coaching-Dialog verlangte zuerst einen Einsatz als Coach und den Namen der beobachteten Person. Dieser fachliche Engpass entfällt. Die Lesekontrolle im Beta-Projekt zeigte einen privaten Bucket, 50 MiB je Datei und erlaubte MIME-Typen für JPEG, PNG, HEIC/HEIF und PDF. In vorhandenen Workspaces war kein synchronisierter Coachinganhang referenziert. Für den gemeldeten Einzelfall liegt keine technische Fehlermeldung vor. Die konkrete iOS-Ursache lässt sich deshalb weiterhin nicht aus den vorhandenen Daten ableiten.

Die Apple-Developer-Dokumentation war aus der Arbeitsumgebung nicht abrufbar. Die Implementierung nutzt die abwärtskompatible Map-Link-Form mit `daddr` und dem bewusst ausgelassenen `saddr`. `start=0` wird ohne verifizierte Dokumentation zur Kombination mit dieser URL nicht gesetzt. Karten erhalten keine innerhalb der App erfassten Standortdaten. Welche Startschaltfläche die Karten-App bei erteilter Standortfreigabe tatsächlich zeigt, ist auf einem echten iPhone abseits der Wohnadresse zu prüfen. [Apple Unified Map URLs](https://developer.apple.com/documentation/mapkit/unified-map-urls) · [Apple Map Links](https://developer.apple.com/library/archive/featuredarticles/iPhoneURLScheme_Reference/MapLinks/MapLinks.html)

## Einmalige Einrichtung im isolierten Ziel

1. Die beiden additiven Migrationen `202612140001_refpro_library.sql` und `202612140002_refpro_approval_mail.sql` nach Testfreigabe anwenden. Sie ändern bestehende Spieler-, Konto-, Einladungs- und Dokumentendaten nicht.
2. Das separat bereitgestellte private SQL für die DEB-Spielnotiz und die drei Kontakte in das isolierte Ziel einspielen. Der Seed verwendet stabile Kennungen und behält bei wiederholter Ausführung vorhandene administrative Änderungen. Kontakte bleiben bis zur Freigabe unsichtbar. Erteile den vorgesehenen Konten im selben Bereich die DEB- oder BEV-Freigabe.
3. Das SPD-Formular nach Erhalt unter **Administration → Zentrale Inhalte → Dokumente, Links und Kontakte** als PDF hinterlegen und freigeben. Die bereits konkret benannte DEB-Spielnotiz steht im Seed. Ihre Hinweise nennen Spieldauer-Disziplinarstrafe, 5 + Spieldauer-Disziplinarstrafe und Matchstrafe.
4. `RP17_APPROVAL_MAIL_TO` im **isolierten** Worker als Secret konfigurieren. Die bestehenden Secrets `RESEND_INVITE_API_KEY`, `RESEND_INVITE_FROM` und `SUPABASE_BETA_STORAGE_KEY` werden wiederverwendet. Ohne Empfänger versendet der Worker keine Freigabemail. Der Link führt zur geschützten Benutzerverwaltung und ändert keinen Kontostatus.
5. Die beiden RPC-Berechtigungen, einen bestätigten Testzugang und die Kartenroute auf einem echten iPhone abnehmen. Für eine tägliche Sammelerinnerung wurde kein zusätzlicher Versand aktiviert.

## Abschätzung der Ergebnislast

Annahme für die Rechnung sind durchschnittlich 2,5 RefPro-Benutzer pro Begegnung und drei Prüfungen pro offener Begegnung. Die letzte Zahl jeder Zelle steht für theoretische Einzelprüfungen, falls kein Wettbewerb gebündelt würde. Tatsächlich ruft der Worker pro Wettbewerb und Zeitfenster einmal ab. Der tatsächliche Bedarf hängt von der Verteilung über die Spielklassen und von der Publikationsverzögerung ab.

| Schiedsrichter | 5 Einsätze/Monat · Spiele / Prüfungen | 10 Einsätze/Monat · Spiele / Prüfungen | 15 Einsätze/Monat · Spiele / Prüfungen |
| ---: | ---: | ---: | ---: |
| 10 | 20 / 60 | 40 / 120 | 60 / 180 |
| 50 | 100 / 300 | 200 / 600 | 300 / 900 |
| 100 | 200 / 600 | 400 / 1.200 | 600 / 1.800 |
| 250 | 500 / 1.500 | 1.000 / 3.000 | 1.500 / 4.500 |
| 500 | 1.000 / 3.000 | 2.000 / 6.000 | 3.000 / 9.000 |
| 1.000 | 2.000 / 6.000 | 4.000 / 12.000 | 6.000 / 18.000 |
| 2.000 | 4.000 / 12.000 | 8.000 / 24.000 | 12.000 / 36.000 |

Die Testkonfiguration erlaubt 8 zentrale Warteschlangenabrufe bei maximal 10 DEB-Abrufen pro UTC-Tag. Administrativ gespeicherte Werte können davon abweichen. Mit dem Standard sind höchstens 240 zentrale Abrufe in 30 Tagen möglich, einschließlich Spielplänen und Wiederholungen. Die Browser-Zeitreserve, Providerfehler und UTC-Tagesgrenzen können die Zahl reduzieren. Eine Einhaltung der Zielintervalle für jede Liga lässt sich daraus nicht ableiten.

Bei 240 externen Abrufen wären 240 × 50 KiB etwa 12 MiB Datentransfer zum Worker. Bei 5 bis 30 Sekunden Browserzeit pro Abruf ergibt die interne Reserve von 540 Sekunden theoretisch 18 bis 108 Abrufe je Tag vor Berücksichtigung anderer Sitzungen. Beide Werte sind Beispielannahmen. Ein Cacheabruf pro Benutzer und Spieltag entspräche bei 2.000 Benutzern bis zu 60.000 Worker-Anfragen pro Monat. Ein durchschnittlicher Feed von 150 KiB ergäbe dabei rund 8,6 GiB an Übertragungen vor ETag-Treffern und Kompression. Der Worker schreibt pro zentralem Erfolg einen gemeinsamen Cache. Supabase erhält pro Ergebnisabruf keine separate Benutzerabfrage oder Datenbankzeile. Die bestehende Synchronisation der privaten Workspaces bleibt eine separate Last.

GitHub Actions läuft für Builds und Veröffentlichungen. Laufende Ergebnisabfragen verwenden einen Worker-Alarm. Für einen Anstieg der Nutzerzahl zuerst tatsächliche Browserzeit, ETag-Treffer, Paketgrößen und Auslastung über mehrere Spieltage messen und die zentralen Veröffentlichungsfenster priorisieren. Die Änderung bucht keine zusätzlichen Ressourcen. Die Providerlimits eines konkreten Kontos müssen mit dessen Dashboard abgeglichen werden. [Cloudflare Workers](https://developers.cloudflare.com/workers/platform/limits/) · [Browser Rendering](https://developers.cloudflare.com/browser-rendering/platform/pricing/) · [Supabase](https://supabase.com/pricing) · [Resend](https://resend.com/pricing)

## Dateien und Rückrollpfad

- Spiele, Zeitplanung, Navigation und Ergebnisabruf in `index.html`, `assets/app17.js`, `assets/time19.js`, `assets/navigation17.js`, `assets/trips17.js`, `assets/schedule-data17.js`, `worker/index.mjs` und `assets/admin17.js`.
- Coaching und persönliche Bibliothek in `assets/coaching-files19.js`, `assets/library17.js`, `assets/data17.js` und `assets/sync17.js`. Die neuen Workspace-Felder sind optional.
- Zentrale Inhalte und Freigabemail über zwei additive SQL-Migrationen und `worker/approval-mail.mjs`. Die Kontaktdaten sind separat gespeichert. Automatische Mail kann durch Entfernen der Empfängereinstellung gestoppt werden.
- Ein Rückwechsel des App- und Worker-Deployments kann die neuen Tabellen bestehen lassen. Persönliche Anhänge und bisherige Daten müssen dazu weder zurückgesetzt noch gelöscht werden. Auf Geräten die Website-Daten und IndexedDB erhalten.

## Kurzfassung für Beta-Tester

Vergangene Spiele findest du in einer kompakten Ergebnisliste. RefPro zeigt den nächsten anstehenden Einsatz auch dann richtig an, wenn vom Vormittag noch ein Ergebnis fehlt. Erhaltene Coachingberichte haben jetzt einen eigenen Bereich. In Apple Karten startet die Route am aktuellen Standort, sobald die Karten-App die Standortfreigabe nutzen kann.
