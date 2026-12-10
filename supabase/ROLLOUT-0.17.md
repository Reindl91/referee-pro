# RefPro 0.17 in Supabase sichern und einspielen

Alle Schritte laufen im Supabase Dashboard im Browser. Öffne jede verlinkte SQL-Datei mit **Raw**, kopiere ihren vollständigen Inhalt in **SQL Editor → New query** und wähle **Run**. Verwende die voreingestellte Rolle `postgres`.

## 1. Ausgangsstand sichern

1. Führe die [Sicherungsabfrage](backup_before_017.sql) vor der Migration und vor Änderungen unter **Storage** aus. Unter **Results → Export → Download as CSV** speicherst du die eine Zeile mit der Spalte `refpro_backup` lokal, etwa unter `refpro-vor-0.17.csv`. Öffne die Datei und kontrolliere, ob die Ergebnisse vollständig enthalten sind. Bewahre sie geschützt auf. Sie enthält die Daten des Administratorkontos und die Zugriffskonfiguration.
2. Vergleiche `row_counts` mit deinem geprüften Stand. Erwartet werden **1 aktiver Administrator**, **0 persönliche Datensätze**, **0 zentrale Inhalte** und **0 Dokumente**. Prüfe unter `bucket` den privaten Status, die vier erlaubten MIME-Typen und das Größenlimit. `rp17_schema_exists` sollte vor der Ersteinrichtung `false` sein. Falls es `true` ist, führe zuerst die [Prüfabfrage](verify_017.sql) aus und kläre, welche Fassung bereits eingespielt wurde.
3. Notiere den bisherigen **Global file size limit** unter **Storage → Settings**. Der SQL-Export erfasst die Einstellung des einzelnen Buckets. Prüfe im Bereich **Storage → Files → rp-documents**, dass er leer ist. Falls inzwischen Dateien hinzugekommen sind, lade diese separat im Storage-Bereich herunter. Die Exportdatei enthält Dateipfade und Bucket-Einstellungen. Dateiinhalte werden im Storage gespeichert.

Die Sicherung umfasst die drei bisherigen RefPro-Tabellen, deren Daten und relevante Metadaten wie Freigaben, RLS-Regeln, Trigger und die bisherige Speicherfunktion `rp_save_record`. Sie reicht zusammen mit dem Rollback-Skript für diesen Eingriff im gleichen Projekt. Ein vollständiger Wiederaufbau eines gelöschten Supabase-Projekts erfordert einen gesonderten Backup-Prozess. Passwörter, Auth-Sitzungen und Projektschlüssel gehören nicht zum Export.

## 2. Privaten Dokumentenspeicher einstellen

1. Öffne **Storage → Settings**. Liegt **Global file size limit** unter **50 MB**, setze es auf **50 MB**. Das liegt innerhalb des Free-Tarifs. Bucket-spezifische Limits gelten weiterhin.
2. Öffne **Storage → Files → rp-documents → Edit bucket**. **Public bucket** bleibt ausgeschaltet. Aktiviere **Restrict file size** und setze **File size limit** auf **50 MB**. RefPro begrenzt Ausgabenbelege in der App auf 20 MB.
3. Aktiviere **Restrict MIME types** und füge diese kommagetrennte Liste ein. Sie deckt die bestehenden Typen, iPhone-Fotos, JSON-Regelindizes und importierte Altdokumente ohne erkannte MIME-Angabe ab.

```text
application/pdf, application/json, application/octet-stream, image/jpeg, image/png, image/gif, image/webp, image/heic, image/heif, image/avif, image/bmp, image/tiff
```

Speichere die Einstellungen. Die Migration liest die Bucket-Konfiguration zur Kontrolle. Die Änderung der Einstellungen erfolgt über die Storage-Verwaltung im Dashboard. [Supabase Storage-Schema](https://supabase.com/docs/guides/storage/schema/design) · [Größenlimits](https://supabase.com/docs/guides/storage/uploads/file-limits)

## 3. Migration im SQL Editor ausführen

Öffne eine leere Abfrage, füge die [vollständige Migration](migrations/202612090001_refpro_017.sql) ein und führe sie in einem Durchgang aus. Die Transaktion legt die neuen Tabellen, RPC-Funktionen und Schutzregeln an. Die bestehenden Datensätze, das Admin-Konto und die bisherigen Berechtigungen bleiben als Ausgangsstand für das Rollback erhalten. Zusätzliche RLS-Regeln und Trigger schränken den alten Zugriff während des Betriebs von 0.17 ein.

Bei einem Fehler speichere die Meldung. Die SQL-Änderungen werden als Einheit zurückgerollt. Falls der Editor anschließend eine abgebrochene Transaktion meldet, führe separat `rollback;` aus. Die separat im Dashboard gespeicherten Bucket-Einstellungen kannst du bei Bedarf anhand der Sicherung zurücksetzen.

## 4. Ergebnis prüfen

Führe die [Prüfabfrage](verify_017.sql) aus. Alle technischen Prüfungen sollten **OK** anzeigen. Vergleiche die INFO-Zahlen mit der Sicherung. Vor der ersten Nutzung erwartet dieses Projekt weiterhin einen aktiven Administrator und null persönliche Datensätze, zentrale Inhalte und Dokumente. Die Abfrage liest die Konfiguration. Ein echter Anmelde- oder Uploadtest würde bereits Testdaten anlegen.

## Rollback vor der ersten Nutzung

1. Stelle sicher, dass keine RefPro-0.17-Clients mehr auf das Projekt schreiben. Wenn 0.17 bereits erreichbar war, nimm diese Version zuerst aus dem Betrieb.
2. Führe [rollback_017.sql](rollback_017.sql) im SQL Editor aus. Das Skript entfernt die Objekte und Schutzregeln aus dieser Migration. Konten und Freischaltstatus behalten ihren zuletzt gespeicherten Stand. Es bricht vollständig ab, sobald persönliche 0.17-Datensätze, zentrale 0.17-Inhalte oder Dateien im Pfad `<Benutzer-ID>/v17/` vorliegen. In diesem Fall lass die Daten stehen und plane die Rückkehr erst nach einer gesonderten Sicherung dieser Daten.
3. Nach erfolgreichem SQL-Rollback setzt du den Bucket im **Storage Dashboard** anhand der Sicherung zurück. Für den geprüften Ausgangsstand gilt **privat**, **10 MB**, `application/pdf, image/jpeg, image/png, image/webp`. Falls du das globale Limit für diese Migration angehoben hast, setze es nach dem Bucket auf den notierten Wert zurück, sofern zwischenzeitlich kein anderer Bucket von der Anhebung abhängt.
4. Führe die [Sicherungsabfrage](backup_before_017.sql) erneut aus und vergleiche `row_counts`, `relations`, `policies`, `legacy_rpc` und die Einstellungen `public`, `file_size_limit` und `allowed_mime_types` aus `bucket` mit der Exportdatei. `rp17_schema_exists` muss wieder `false` sein. Der Zeitstempel im Export ändert sich bei jeder Ausführung.
