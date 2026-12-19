globalThis.RefProScheduleImport = (() => {
  const norm = RefProClubs.norm;
  const fields = {
    id:['spiel id','spielid','game id','gameid','id'], number:['spielnummer','spiel nr','match number','number'],
    date:['datum','spieldatum','spieltag','date','scheduled date'], time:['spielbeginn','beginn','uhrzeit','time','scheduled time'],
    home:['heim','heimteam','heimmannschaft','home','home team'], away:['gast','gastteam','gastmannschaft','away','away team'],
    league:['liga','spielklasse','wettbewerb','league'], org:['verband','association','org'], age:['altersklasse','age'],
    division:['division','gruppe','spielgruppe'], phase:['phase','wettbewerbsphase','runde'],
    venue:['eishalle','halle','spielstatte','location','venue'], city:['ort','spielort','stadt','city'],
    report:['offizieller spielbericht','spielbericht','bericht','report','source','link'],
    scheduleSource:['spielplanquelle','spielplan','schedule source','schedulesource'],
    status:['status'], hs:['tore heim','heimtore','hs'], as:['tore gast','gasttore','as'], periods:['drittelergebnisse','periods'],
    finish:['entscheidung','finish'], overtime:['verlangerung','overtime'], shootout:['penaltyschiessen','shootout']
  };
  const headings = new Map(Object.entries(fields).flatMap(([key, aliases]) => aliases.map(alias => [alias, key])));
  const asText = cell => String(typeof cell === 'object' && cell !== null ? cell.value ?? '' : cell ?? '').trim();
  function readRows(sheets, defaults = {}) {
    const games = [];
    for (const sheet of sheets) {
      let columns;
      for (const [index, row] of sheet.rows.entries()) {
        if (!row.some(cell => asText(cell))) continue;
        if (!columns) {
          const candidate = row.map(cell => headings.get(norm(asText(cell))));
          if (['date','home','away'].every(key => candidate.includes(key))) columns = candidate;
          continue;
        }
        const raw = {...defaults}, cells = {};
        columns.forEach((key, column) => { if (key) cells[key] = row[column]; });
        for (const [key, cell] of Object.entries(cells)) if (asText(cell)) raw[key] = asText(cell);
        raw.date = RefProImport.parseDate(cells.date, sheet.date1904);
        raw.time = RefProImport.parseTime(cells.time) || RefProImport.parseTime(cells.date, true);
        const report = RefProScheduleData.url(raw.report, 'report');
        if (!raw.id && report) raw.id = new URL(report).searchParams.get('gameId') || '';
        const game = RefProScheduleData.row(raw);
        if (!game?.league || !game.org) throw Error(`Spielplan „${sheet.name}“, Zeile ${sheet.start + index}: Datum, Teams, Liga, Verband, offizielle Spiel-ID und Quelle prüfen.`);
        games.push(game);
      }
      if (!columns) throw Error(`Spielplan „${sheet.name}“: Spalten für Datum, Heim- und Gastmannschaft fehlen.`);
    }
    if (!games.length) throw Error('Die Datei enthält keine Spielzeilen.');
    return games;
  }
  return {readRows};
})();
