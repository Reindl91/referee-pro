# Vorbereitung der Kontenübernahme

`scripts/refpro-migration18.mjs` enthält den serverseitigen Dry-Run und eine isolierte Transfersimulation. Der Dry-Run benötigt eine ausdrückliche UUID-Liste und meldet pro Konto Konflikte, Spiele, Dateien und Bytes. Die Simulation prüft Dateihash, Größe und Besitzerpfad. Sie kopiert anhand eines Markers fortsetzbar, überspringt bereits geprüfte Dateien und schützt bestehende E-Mail- oder ID-Zuordnungen. Der Rollback delegiert den atomaren Vergleich des ursprünglichen Markers und der Zielrevision an den Adapter. Es gibt keinen produktiven Schreibadapter.

## Auth und Freigabe

Supabase speichert Kennwörter als bcrypt-Hashes in `auth.users.encrypted_password`. Die Supabase-Auth-Implementierung akzeptiert einen vorhandenen Hash im administrativen Benutzererstellungspfad. Der vollständige Backup-/Restore-Leitfaden ist für eine selektive Migration in ein vorhandenes Zielprojekt ungeeignet, weil er systemweite Daten umfasst. Vor einem produktiven Adapter muss der isolierte Auth-Pfad mit den konkret eingesetzten Supabase-Versionen getestet werden. Insbesondere müssen dieselbe UUID, E-Mail-Bestätigung, Einladungs-Trigger und die unveränderte Anmeldung mit dem bisherigen Passwort gemeinsam funktionieren. Sessions, JWT-Schlüssel, MFA-Daten, Testeinladungen und technische Konten werden nicht übertragen. [Supabase-Passwortspeicherung](https://supabase.com/docs/guides/auth/password-security#how-are-passwords-stored) · [Supabase-Backup und Restore](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore) · [Supabase Auth](https://github.com/supabase/auth/blob/master/internal/api/admin.go)

Bei übereinstimmender E-Mail ist ein dokumentierter Konfliktfall notwendig. Der Nutzer bestätigt den Zugriff auf beide Konten über separat bestätigte Sitzungen. Erst danach legt ein Operator die Datenauflösung fest. Das ursprüngliche Administratorkonto und alle vorhandenen Zielkonten bleiben von der automatischen Planung ausgeschlossen.

## Verbindliche Prüfpunkte für einen späteren Adapter

1. Nur ein genehmigtes Konto mit synchronisiertem Zustand in das Verzeichnis aufnehmen. Quell- und Zielprojekt fest pinnen und Quellen im schreibgeschützten Modus öffnen. Echte Konten erst nach Genehmigung in einen Transfer übernehmen.
2. Datenbank, private Storage-Dateien und Konto-/Profilattribute vor dem Transfer gesichert ablegen. Ein temporärer Auth-Hash darf weder in Workflow-Logs noch in ein unverschlüsseltes Artefakt gelangen. Serverzugangsdaten aus dem Secret-Store ausschließlich für diesen Lauf bereitstellen.
3. Die Zielidentität reservieren, bis zur vollständigen Integritätsprüfung gesperrt halten und danach atomar freigeben. Spiele, persönliche Einstellungen samt Profilbild, Dokumentreferenzen, Gebühren, Ausgaben, Strecken, Abrechnungen und Coaching liegen im ausgelesenen Workspace. Rollen, individuelle Berechtigungen und Freischaltungsstatus kommen aus den separaten Kontotabellen.
4. Einmalig je Content-Hash aus dem privaten Bucket laden und den Download am Ziel gegen SHA-256 und Größe prüfen. Zugriffsrechte aus Sicht zweier entbehrlicher Konten testen. Bericht auf IDs, Anzahl und Fehlergruppen beschränken.
5. Gleiches Passwort, bestätigten E-Mail-Status, Finanzsummen, vollständige Dokumente, doppelte Ausführung und Unterbrechung mit einem echten isolierten Supabase-Auth- und Storage-Adapter prüfen. Der derzeitige Test verwendet fiktive Daten und prüft das Kopieren und die Wiederaufnahme. Er belegt noch keine Anmeldung nach Projektwechsel.
6. Nur während des Vorgangs neu erzeugte, unveränderte Zielobjekte automatisiert zurücknehmen. Bei neueren Benutzeränderungen den ursprünglichen Stand sichern und Konflikte manuell prüfen.

## Wechsel zur neuen Domain

Nach Freigabe zunächst die Test-PWA online öffnen. Ausstehende Uploads fertigstellen oder eine vollständige private ZIP-Sicherung im Profil exportieren. Die Vorschau und ihre Website-Daten bis zum bestätigten Wechsel behalten. Anschließend die freigegebene Zieladresse in Safari öffnen, erneut anmelden und bei Bedarf zum Home-Bildschirm hinzufügen. Anzahl Spiele und Dokumente in beiden Umgebungen vergleichen. Ein Backup mit bloß lokal vorhandenen Dateien vor einer Übernahme auf dem Ziel prüfen, damit vorhandene Dokumente und Spiele nicht dupliziert werden. Test- und Live-Domain haben getrennte Browser-Speicher.
