# RefPro Auth-Mails

Die deutschen Betreffzeilen, Texte und das gemeinsame HTML-Layout stehen in [templates.mjs](templates.mjs). Jede Mail verwendet das offizielle `icon-192.png` der Ziel-App. Die sechs Auth-Mails und sieben Sicherheitsmeldungen werden als 26 Betreff- und Inhaltsfelder verwaltet. Der Workflow ändert weder Versand- und Benachrichtigungsschalter noch Zugangsdaten, Redirects oder die Registrierungsregeln.

## Isolierter Test

GitHub Actions verwendet `SUPABASE_ACCESS_TOKEN` aus dem Environment `refpro-test` ausschließlich für `ltvfbktnretrccmqotbv`. Der Token braucht für dieses Projekt **Auth Read** und **Auth Write**. Der Workflow prüft die Site URL, die beiden freigegebenen Preview-Redirects, E-Mail-Bestätigung und die Resend-SMTP-Eckdaten. Er schreibt nur abweichende Vorlagenfelder und liest sie anschließend zur Kontrolle zurück. Weder Zugangsdaten noch vollständige Antworten der Management API erscheinen im Protokoll.

Die Mails zu Registrierung, Passwort-Reset, Anmeldelink, Adresswechsel und Supabase-Einladung öffnen die App direkt. `TokenHash` steht im URL-Fragment und wird erst nach einem Klick in RefPro bei GoTrue eingelöst. Beim Öffnen entfernt RefPro das Fragment. Eine automatische Linkvorschau löst die Verifizierung dadurch nicht aus. Deaktiviere Klicktracking für diese Nachrichten im Versanddienst. [Supabase-E-Mail-Vorlagen](https://supabase.com/docs/guides/auth/auth-email-templates)

Die in RefPro unter **Beta-Verwaltung** erstellte persönliche Einladung bleibt ein privat weitergegebener Link mit `#invite=…`. Sie nutzt die Registrierung mit anschließender Bestätigungs-E-Mail. Die native Supabase-Einladungsmail ist eine separate Vorlage. Sie ersetzt weder den Einladungscode noch die Freischaltung in RefPro. Beim Einlösen einer gültigen nativen Einladung kann ein eigenes Passwort vergeben werden. Die Reauthentifizierungs-Vorlage enthält den von GoTrue erzeugten Einmalcode.

Für die abschließende Abnahme in einem dedizierten Testpostfach die echte Bestätigungsmail und die Reset-Mail öffnen. Vom persönlichen RefPro-Einladungslink starten, die Adresse in der App bestätigen und den Zugang in der Beta-Verwaltung freischalten. Danach Passwort zurücksetzen und sich mit dem neuen Passwort erneut anmelden. Die SMTP-Einstellungen können per API geprüft werden. Der Empfang im Postfach und die endgültige Darstellung hängen vom Versandanbieter und Mailclient ab.

## Spätere Freigabe für Produktion

1. Erst nach ausdrücklicher Freigabe den geprüften Commit mit den App-Linkänderungen sowie den Icon-Dateien für die Ziel-Domain übernehmen. Auf der Ziel-Domain vor Versand die erwarteten Bestätigungsseiten und das Logo über HTTPS prüfen.
2. Einen separat geprüften Produktionsworkflow anlegen. Er muss den freigegebenen Produktions-Ref, die exakte Produktionsprojekt-ID und die Produktions-Site-URL als feste Werte prüfen. Ein separates GitHub-Environment mit beschränktem Branch, erforderlicher Betreiberfreigabe und unabhängiger Freigabe des Auslösers verwenden. Der Produktionsworkflow verwendet einen eigenen projektbeschränkten Token mit **Auth Read** und **Auth Write**. Er übernimmt weder das Test-Secret noch Test-URLs.
3. Vor dem Schreiben in einem lesenden Lauf Auth- und SMTP-Eckdaten prüfen, ausschließlich die betroffenen bisherigen Betreffzeilen und Vorlagen geschützt sichern und die vorgesehene Änderung anhand der Feldnamen und Prüfsummen abnehmen. SMTP-Passwort, andere Zugangsdaten und die vollständige Konfiguration bleiben aus Protokollen und Artefakten fern.
4. Nach separater Freigabe ausschließlich die freigegebenen Vorlagenfelder schreiben und zurücklesen. Registrierung, SMTP und optionale Benachrichtigungen behalten ihre bisherigen Einstellungen. Bei Problemen ausschließlich die gesicherten alten Betreff- und Inhaltsfelder über denselben freigabepflichtigen Weg zurückspielen.

Dieser Branch enthält nur den Testworkflow. Er akzeptiert keinen alternativen Ziel-Ref und kann Produktion auch mit einem projektübergreifend berechtigten Token nicht über einen vorgesehenen Ausführungspfad erreichen. [Auth-Berechtigungen](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration/oauth-scopes)
