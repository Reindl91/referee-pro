# RefPro 0.17-beta.3 im geschlossenen Live-Test

## Registrierung während der Vorbereitung schließen

Im produktiven Supabase-Projekt **Authentication → Sign In / Providers → Allow new users to sign up** deaktivieren, solange der geprüfte Einladungszwang fehlt. Bestehende Konten können sich weiterhin anmelden. Der öffentliche Supabase-Status vom 10.12.2026 meldete `disable_signup: false`. Die Beta-Schnittstelle lieferte `PGRST202`. Der Browserstatus allein bestätigt somit keinen serverseitigen Einladungszwang.

## Voraussetzungen und Sicherung

1. In der bisherigen App auf dem iPhone und PC den Abgleich abschließen. Auf jedem Gerät mit nur lokal vorhandenen Dateien unter **Profil → Vollständige Sicherung exportieren** eine eigene Sicherung erstellen. Die JSON-Datei enthält personenbezogene Daten und private Dateien. Geschützt und außerhalb des Repositories behalten. Prüfe, dass sie sich öffnen lässt und dass erwartete Belege enthalten sind. Diesen Export auch an der bisherigen Vorschauadresse ausführen, sofern dort noch lokale Dateien liegen.
2. Im produktiven Supabase-Projekt im SQL Editor zuerst die lesende [Basisprüfung 0.17](supabase/verify_017.sql) und dann die [Beta-Ausgangssicherung](supabase/backup_beta_baseline.sql) ausführen. Die Ergebniszeile als CSV an einem geschützten Ort speichern. In der Sicherung die Anzahl der Benutzer, Arbeitsstände, zentralen Inhalte und privaten Dateien verifizieren. Die Abfrage erfasst App-Daten und Storage-Metadaten. Die eigentlichen Dateien zusätzlich aus dem privaten Bucket `rp-documents` sichern und Stichproben öffnen. Auth-Daten und Passwörter werden von diesem Export nicht erfasst. Wenn eine vollständige Wiederherstellung des Projekts erforderlich ist, zusätzlich einen Datenbankdump nach der Supabase-Anleitung an einem berechtigten Rechner erstellen und die Wiederherstellung getrennt testen. Supabase Free stellt kein tägliches automatisches Projektbackup zur Verfügung. [Supabase-Sicherungsanleitung](https://supabase.com/docs/guides/platform/backups)
3. Unter **Workers & Pages → ref-pro → Deployments** die aktive Production-Deployment-ID und unter **refpro-api → Deployments** die aktive Worker-Version festhalten. Den Worker-Namen, seine bestehenden Secrets und Bindungen sowie den Durable Object-Namensraum `BUDGET` beim Rollout beibehalten. Der gemeinsame Cloudflare-Cache liegt im bestehenden Namensraum und ist vom Supabase-Export unabhängig. Den bestehenden Namensraum beim Update und Rollback weiterverwenden.
4. In einem getrennten kostenlosen Supabase-Projekt mit ausschließlich fiktiven Daten die Migrationen und Negativprüfungen durchführen. Eine Supabase-Vorschau mit Produktions-Bindings gilt dafür nicht als getrennt. Auch Auth-Server, Mailversand und Storage mit echten Testdateien prüfen. Die automatisierten Tests führen beide Migrationen in einer isolierten PostgreSQL-Instanz aus und prüfen den Browser mit simuliertem Supabase. Das ersetzt die Prüfung der gehosteten Dienste nicht.

## Datenbank, Worker und Pages bereitstellen

1. Das produktive Projekt und die vorhandene abgeschlossene Sicherung bestätigen. Wenn die Basismigration 0.17 bereits eingespielt ist, diese nicht erneut ausführen. Im SQL Editor zuerst [Beta-Verwaltung](supabase/migrations/202612100002_refpro_beta.sql) und dann [Pilot-Einladungen](supabase/migrations/202612100003_refpro_beta_invitations.sql) ausführen. Jede Datei vollständig übernehmen und nur einmal ausführen. Die [Beta-Prüfung](supabase/verify_beta.sql) muss `registration: closed`, `operator_ready: false`, `invite_limit: 2`, die Einladungsverwaltung, mindestens einen geschützten aktiven Administrator und einen privaten Dokumenten-Bucket ausweisen. Die zuvor erfassten Bestandszahlen vergleichen.
2. Den vollständig geprüften Release-Commit als Fast-Forward auf den in **refpro-api → Settings → Builds** ausgewiesenen Produktionsbranch übernehmen. In der bisherigen Konfiguration ist dies `feature/refpro-0.17`. Der vorhandene Worker-Build verwendet das Verzeichnis `worker` und `worker/wrangler.toml`. Erfolgreiches Deployment und Versions-ID bestätigen. Die bestehenden `BROWSER`- und `BUDGET`-Bindungen, `DEB_ACCESS_ENABLED`, `DEB_UPSTREAM_TOKEN` und zentrale Zeitpläne prüfen. Für endgültige Kontolöschungen das bereits vorgesehene `SUPABASE_BETA_STORAGE_KEY` ausschließlich als verschlüsseltes Worker-Secret für dieses Supabase-Projekt konfigurieren und die Funktion in der getrennten Umgebung mit einem entbehrlichen Konto prüfen. `referee-pro-deb` behält seine bestehenden Daten und seine Konfiguration.
3. In **Cloudflare → Workers & Pages → ref-pro → Settings** prüfen, dass der Produktionsbranch `main` und die Production-Service-Bindung `REFPRO_API → refpro-api` eingestellt sind. Erst dann denselben Commit per regulärem Fast-Forward auf `main` übernehmen. Auf das erfolgreiche Pages-Deployment warten und unter **Custom domains** die Zuordnung von `ref-pro.de` kontrollieren.
4. Auf `ref-pro.de` Versionsanzeige, Anmeldung, **Administration → Systemstatus**, Datenbank, Dienst, Ergebnis-Cache, Spiele, Originalbelege und Statistik überprüfen. Nur vorhandene persönliche Daten lesen. Für Schreib-, Lösch- und Abgrenzungstests ausschließlich entbehrliche Testkonten verwenden. Das Betriebssystem muss beim Einstieg über Safari und beim Start über das Home-Bildschirm-Symbol jeweils dieselbe Produktionsdomain anzeigen.

Die Defaults für manuelle externe Abrufe sind Administration **12/Tag, 30 Sekunden**, Beta **6/Tag, 90 Sekunden**, Standard **2/Tag, 180 Sekunden**. Persönlicher Abgleich verwendet diese Limits nicht. Gemeinsam gelten 50 externe DEB-Abrufe täglich, davon 40 als Ausgangswert für die Warteschlange, sowie die Browser-Run-Grenze von 540 prognostizierten Sekunden täglich. Andere tatsächliche Anbietergrenzen bleiben vorrangig.

## Freigabe und Einladungen

1. In Supabase unter **Authentication** E-Mail/Passwort und E-Mail-Bestätigung prüfen. **Site URL** auf `https://ref-pro.de` setzen und die bestehende Weiterleitungsadresse `https://ref-pro.de/index.html` erlauben. Die Bestätigungs- und Reset-Links aus der echten Mail gegen die Produktionsdomain prüfen. Supabases eingebauter SMTP-Dienst liefert nur an Mitglieder des Supabase-Projektteams. Für die Kollegen einen bereits zugelassenen, kompatiblen SMTP-Dienst ohne Zusatzkosten verwenden. Kollegen benötigen keinen Zugang zum Supabase-Dashboard. [Supabase SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
2. In **Administration → Beta-Verwaltung → Registrierung und Veröffentlichung** bei Modus **Geschlossen** die vom Betreiber freigegebenen Texte für Impressum, Datenschutz, Beta-Nutzung und Kontakt hinterlegen. Die Felder zeigen die Texte in der App an. Erst nach geprüfter E-Mail-Zustellung, Datentrennung, Upload, Kontolöschung und Betreiberfreigabe `operator_ready` auf `true` setzen. Das bestehende Administratorkonto benötigt keine Einladung. Vor diesem Schritt auch Größe und Lesbarkeit der vorhandenen Dokumente sowie das Speicherlimit des Administrators prüfen. Das Standardlimit beträgt 25 MiB pro Konto und 750 MiB gemeinsam. Einzelne Konten können ein anderes Limit erhalten.

   ```sql
   update rp17_private.beta_settings
   set operator_ready = true
   where singleton and registration = 'closed'
     and length(trim(legal->>'imprint')) >= 5
     and length(trim(legal->>'privacy')) >= 5
     and length(trim(legal->>'beta')) >= 5
     and length(trim(legal->>'contact')) >= 5
   returning registration, operator_ready, invite_limit;
   ```

3. In **Beta-Verwaltung** den Modus **Nur mit Einladung** wählen und **Plätze für eingeladene Testkonten** auf **2** belassen. Erst wenn die serverseitige Prüfung dieses Modus bestätigt ist, in der Supabase-Auth-Konfiguration **Allow new users to sign up** wieder einschalten. Supabase erlaubt damit den Registrierungsaufruf. Der Datenbank-Trigger nimmt weiterhin ausschließlich passende Einladungen an. Eine offene Einladung reserviert einen Platz. Bestätigte, wartende und gesperrte eingeladene Konten zählen bis zu ihrer Löschung auf das Limit. Das Tageslimit bleibt separat.
4. In **Einladungen** die E-Mail-Adresse eingeben und **Einladung erstellen → Link kopieren** wählen. Den Link privat per WhatsApp oder E-Mail weitergeben. Er ist einmalig, sieben Tage gültig und an diese E-Mail-Adresse gebunden. Der Link wird nur direkt nach der Erstellung angezeigt. Falls er verloren geht, die offene Einladung widerrufen und erneut erstellen.
5. Der Kollege öffnet den Link, registriert sich mit der eingeladenen Adresse und bestätigt die erhaltene E-Mail. In **Administration → Benutzer → Details** danach den neuen **Beta-Tester** freischalten. Beim ersten Zugriff startet der Einrichtungsassistent. Wer bereits wartet, kann **Status prüfen** wählen. Vor den zwei echten Einladungen auf `ref-pro.de` den vollständigen Ablauf mit entbehrlichen Testkonten und kontrollierten Testpostfächern prüfen. Die Testkonten nach bestätigter Sicherung und erfolgreichem Löschtest über die Beta-Verwaltung entfernen. Das gibt die beiden reservierten Pilotplätze wieder frei. Prüfe vor dem Weitergeben der Links Anmeldung und Belege auf dem echten iPhone.

## iPhone und Übernahme lokaler Vorschau-Daten

1. `https://ref-pro.de/` in Safari öffnen. Im Teilen-Menü **Zum Home-Bildschirm** wählen und **Als Web-App öffnen** eingeschaltet lassen, sofern iOS diese Option anbietet. RefPro über das neue Symbol öffnen und bei Bedarf **Angemeldet bleiben** auswählen. Vor der Weitergabe der Einladungen ein Kamerafoto und eine PDF testweise hochladen, auf **Synchronisiert** warten und beide Belege am PC öffnen. Danach den Rückweg prüfen.
2. Bei festhängender alter App-Version die Update-Seite **`https://ref-pro.de/sw-recovery`** einmal auf derselben Domain öffnen. Sie ersetzt den defekten Service Worker ohne Löschen der Website-Daten. Beta.3 benötigt beim neuen Öffnen Internet. Eine bereits geöffnete App speichert Änderungen lokal und gleicht sie später ab.
3. Zuerst auf `ref-pro.de` mit demselben Konto anmelden und den Cloud-Abgleich abschließen. Bereits synchronisierte Spiele und Belege stehen nach dem Abgleich zur Verfügung. Nur für fehlende lokale Inhalte unter der alten Vorschau-Adresse eine vollständige Sicherung exportieren. Anschließend auf der Produktionsadresse im **Profil → Importieren** die Sicherungsdatei auswählen und das Hinzufügen zu den vorhandenen Daten bestätigen. Bestehende Einträge mit derselben Identität werden zusammengeführt. Abweichungen werden zur Prüfung angeboten. Alte Sicherung behalten, bis Spiele und Dateien auf dem zweiten Gerät kontrolliert sind.

## Rückrollweg

1. Bei Problemen mit der Aufnahme neuer Benutzer im produktiven SQL Editor die Registrierung sperren. Bestehende Konten können sich mit ihrem bisherigen Status weiter anmelden.

   ```sql
   update rp17_private.beta_settings
   set registration = 'closed', operator_ready = false
   where singleton;
   ```

2. In Cloudflare jeweils die vor dem Rollout dokumentierte Pages- und Worker-Version wieder aktivieren. Den `BUDGET`-Namensraum und die privaten Buckets weiterverwenden. Vor einer Wiederholung prüfen, dass die Git-Produktionsbranches nach der Cloudflare-Rücksetzung nicht erneut ungeprüft dieselbe Version ausrollen.
3. Sobald die Beta genutzt wurde, die Zusatzdaten behalten. Die [Strukturrücksetzung](supabase/rollback_beta_unused.sql) bricht ab, sobald Beta-Daten vorhanden sind. Sie dient nur einem nachweislich ungenutzten Beta-Schema. Die Ausgangssicherung gehört nicht als Standardmaßnahme zurück in die laufende Datenbank, da seitdem neue Spiele oder Belege entstanden sein können.
