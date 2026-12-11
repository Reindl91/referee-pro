# RefPro 0.18.0-rc.2 · EasyRef-Zuordnung

## Ursache und Korrektur

- Die Administration bewertete den gemeinsamen Cache als offiziell. Die App verwarf dessen Eindeutigkeitsmerkmale, sobald der nächste Lesezeitpunkt erreicht war oder der Worker den externen Abruf als pausiert meldete. Dadurch konnte dieselbe Begegnung in der Admin-Ansicht als eindeutig und in der App als prüfbedürftig erscheinen.
- Der App-Abgleich wartete auf Priorisierung und externen Abruf. Wenn in der Zwischenzeit die Kontosynchronisation das lokale Datenobjekt ersetzte, brach er ab. Gleichzeitig blockierte die Abruffrist auch das erneute Prüfen bereits vorhandener Daten.
- App und Administration bewerten denselben Cache nach denselben Kriterien. Ein vorhandener starker Treffer bleibt während einer Abrufpause verwendbar. Bei unvollständiger Abdeckung darf das Fehlen einer Begegnung nicht allein aus einer pausierten Quelle abgeleitet werden. Abweichende Uhrzeiten, Spielstätten, Altersklassen und Spielnummern werden geprüft.
- Die App gleicht vorhandene Daten beim Öffnen, nach Kontosynchronisation, nach dem EasyRef-Import, nach Terminänderungen und bei neu eingelesenem Cache erneut mit dem aktuellen Kontostand ab. Die gemeinsame Quelle kann alle fünf Minuten rein lesend geprüft werden, ohne Browser Run zu starten. Externe Abrufe laufen getrennt nach der bisherigen Warteschlangen- und Kontingentlogik.
- „Spiel erneut zuordnen“ ist in Spieldetails und unter „Weitere Aktionen“ verfügbar. Eindeutige Treffer werden übernommen. Mehrere plausible Treffer können manuell ausgewählt werden. Bestehende eigene Mannschaftsnamen, bestätigte Honorare, Notizen und Abrechnungen bleiben erhalten. Offizielle Mannschaftsnamen, Spielort und die übrigen offiziellen Angaben werden an der Zuordnung gespeichert. Bei einer Terminänderung einer bereits verknüpften Begegnung bleibt die offizielle ID erhalten und wird gegen den aktualisierten Spielplan geprüft.
- Die Admin-Ansicht unterscheidet importierte, gespeicherte und noch offene Zuordnungen. Sie zeigt den letzten im Konto gespeicherten Abgleich, den nächsten automatischen Auslöser und offene Wettbewerbsfehler mit ihrem nächsten Versuch, soweit der Worker sie meldet.

## Reale Referenz

Die veröffentlichte Begegnung SC Riessersee gegen SC Bietigheim-Bissingen am 12. Dezember 2026 um 16:30 Uhr ist in **DEB U17 Division 2 Süd · Qualifikation** aufgeführt. Die archivierte Quelle und der Regressionstest enthalten den Termin und das Olympia-Eissport-Zentrum Garmisch-Partenkirchen. Die Gebühr von 125,00 € im Test ergibt sich aus der vorgesehenen Besetzung im 2-Mann-System. [Offizieller Spielplan](https://deb-online.live/liga/herren/u17/?divisionId=22668) · [Offizieller Spielbericht](https://deb-online.live/spielbericht/?gameId=34542133-790e-481d-b992-2eaaa77100b6&divisionId=22668)

Der Test prüft die bereits importierte Garmischer Begegnung über einen pausierten Worker-Cache, eine gleichzeitige Kontoänderung und das Wiederlesen auf einem zweiten Gerät. Der Browser verwendet ein fiktives Konto. Die Weiterverarbeitung des Worker-Formats `0.16-universal-test` ist anhand realer U17- und DNL-Daten einschließlich offizieller Ergebnisse abgedeckt. Die konkrete Abrechnung hängt von der im jeweiligen Konto hinterlegten gültigen Besetzung ab.

Die im Praxistest gemeldeten elf Abruffehler ließen sich ohne authentifizierte Live-Quellenübersicht nicht einzeln zuordnen. Der Worker unterscheidet unter anderem Anbieter-HTTP-Fehler, Zeitüberschreitung und unlesbare Daten und hält den letzten gültigen Cache vor. Auf der neuen Vorschau kann die Admin-Ansicht die konkreten Fehler aus der Quellenübersicht je offenem Spiel anzeigen. Die Verarbeitung gesicherter Treffer bleibt von diesen Abrufstörungen unabhängig.

Die Veröffentlichung erfolgt über den isolierten Testbranch. Die Fehlerbehebung benötigt keine zusätzliche Datenbankmigration.
