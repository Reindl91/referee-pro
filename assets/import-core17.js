globalThis.RefProImport = (() => {
  const {norm, resolve, importVenue} = RefProClubs;
  const {round, seasonFor, estimateMinutes, number} = RefProData;
  const fields = {
    date: ['Spieldatum', 'Datum', 'Spieltag Datum', 'Einsatzdatum', 'Match Date', 'Date', 'Datum Uhrzeit', 'Datum des Spiels', 'Spieltermin', 'Spiel Datum', 'Termin', 'Einsatz Datum'],
    time: ['Spielbeginn', 'Uhrzeit', 'Zeit', 'Anpfiff', 'Beginn', 'Startzeit', 'Time', 'Bully'],
    season: ['Saison', 'Spielzeit', 'Season'],
    pairing: ['Spielpaarung', 'Paarung', 'Begegnung', 'Spiel', 'Mannschaften', 'Heim / Gast', 'Heim gegen Gast', 'Heim und Gast', 'Partie', 'Spielansetzung', 'Teams'],
    home: ['Heimmannschaft', 'Heimteam', 'Heim', 'Gastgeber', 'Home Team', 'Home', 'Team Heim', 'Mannschaft Heim'],
    away: ['Gastmannschaft', 'Gastteam', 'Gast', 'Auswärts', 'Away Team', 'Away', 'Team Gast', 'Mannschaft Gast', 'Gegner'],
    league: ['Liga', 'Spielklasse', 'Wettbewerb', 'Klasse', 'Altersklasse', 'Spielklasse / Altersklasse', 'League', 'Competition', 'Liga Verband'],
    association: ['Verband', 'Organisation', 'Federation'],
    number: ['Spielnummer', 'Spiel Nr', 'Spielnr', 'Spiel ID', 'Game ID', 'Game No', 'Match Number', 'Spiel-Nr.', 'Spiel-Nr', 'Nr des Spiels', 'Begegnungsnummer'],
    role: ['Schiedsrichterfunktion', 'Funktion', 'Rolle', 'Position', 'Einsatzart', 'Role'],
    system: ['Schiedsrichtersystem', 'System', 'SR System', 'Anzahl SR'],
    venue: ['Eishalle', 'Halle', 'Spielstätte', 'Stadion', 'Arena', 'Venue'],
    city: ['Spielort', 'Ort', 'Stadt', 'City'],
    address: ['Hallenadresse', 'Adresse', 'Anschrift', 'Adresse Spielort'],
    fee: ['Spielhonorar (€)', 'Honorar', 'Gebühr', 'Spielgebühr', 'Spesen', 'Brutto', 'Bruttoeinnahmen', 'Einnahmen', 'Erhaltenes Honorar', 'Aufwandsentschädigung', 'Auszahlung', 'Auszahlungsbetrag', 'Betrag erhalten', 'Vergütung', 'SR-Honorar', 'Schiedsrichterhonorar', 'Erhalten', 'Entschädigung', 'Fee', 'Reimbursement'],
    km: ['Kilometer gesamt', 'Kilometer', 'KM', 'Gesamtkilometer', 'Gefahrene Kilometer', 'Distanz', 'Fahrtstrecke', 'Gefahrene km (Hin-& Rückfahrt)', 'Kilometer (Hin- & Rückfahrt)', 'Hin und Rückfahrt km', 'Fahrstrecke (km)', 'Fahrleistung', 'Entfernung gesamt', 'Strecke km'],
    cost: ['Kilometersatz (€/km)', 'KM Satz', 'Kilometersatz', 'Eigene Kosten €/km', 'Euro pro km', 'KM Pauschale'],
    actualTravel17: ['Fahrtkosten (€)', 'Fahrtkosten', 'Kilometergeld', 'Fahrkosten', 'Reisekosten', 'Fahrtkosten gesamt'],
    actualExtra: ['Weitere Ausgaben (€)', 'Zusatzkosten', 'Sonstige Ausgaben', 'Ausgaben', 'Weitere persönliche Ausgaben', 'Eigene Ausgaben', 'Nebenkosten', 'Sonstige Kosten'],
    travelTime: ['Fahrzeit (Min.)', 'Fahrzeit', 'Fahrtzeit', 'Reisezeit', 'Fahrtdauer', 'Fahrzeit gesamt', 'Fahrzeit h'],
    hours: ['Gesamtabwesenheit (h)', 'Abwesenheit', 'Zeitaufwand', 'Stunden', 'Gesamtzeit', 'Dauer', 'Abwesenheit min'],
    departure: ['Abfahrtsort', 'Startort', 'Von'],
    depart: ['Abfahrt', 'Abfahrtszeit'],
    returnTime: ['Rückkehr', 'Ankunft zu Hause', 'Rückkehrzeit'],
    score: ['Spielergebnis', 'Ergebnis', 'Endstand', 'Result', 'Score'],
    homeGoals: ['Tore Heim', 'Heimtore', 'Heim Tore', 'Home Goals'],
    awayGoals: ['Tore Gast', 'Gasttore', 'Gast Tore', 'Away Goals'],
    periods: ['Drittelergebnisse', 'Drittel', 'Perioden'],
    colleagues: ['Kollegen', 'Schiedsrichterkollegen', 'Partner', 'Gespann', 'Mit SR', 'SR Kollegen', 'Mit Schiedsrichter', 'Schiedsrichter Kollegen', 'Schiedsrichterkolleginnen und Kollegen'],
    notes: ['Notizen', 'Bemerkungen', 'Kommentar', 'Anmerkungen', 'Notes'],
    status: ['Status', 'Spielstatus', 'Einsatzstatus'],
    competitionAge17: ['Altersgruppe', 'Age Group'],
    competitionDivision17: ['Division', 'Gruppe', 'Staffel', 'Spielgruppe'],
    competitionPhase17: ['Wettbewerbsphase', 'Spielrunde', 'Saisonphase'],
    officialImportLink17: ['Offizieller Spielbericht', 'Spiel-Link', 'Spielbericht-Link', 'Game URL']
  };
  const blank = value => value == null || typeof value === 'string' && !value.trim();
  const raw = value => value && typeof value === 'object' ? value.value : value;
  const readable = value => String(value?.formatted ?? raw(value) ?? '').trim();
  const header = value => {
    const original = norm(readable(value).replace(/€/g, ' euro '));
    return original.replace(/ (?:in )?(?:eur|euro|km|min|h)$/, '') || original;
  };
  function columnMatches(row, schema = fields) {
    const headers = row.map(header);
    return Object.fromEntries(Object.entries(schema).map(([field, aliases]) => {
      const names = new Set(aliases.map(header));
      return [field, headers.flatMap((value, index) => names.has(value) ? [index] : [])];
    }));
  }

  function mapHeader(row, schema = fields) {
    const mapping = Object.fromEntries(Object.entries(columnMatches(row, schema))
      .filter(([, columns]) => columns.length === 1).map(([key, columns]) => [key, columns[0]]));
    const used = Object.values(mapping);
    for (const key of Object.keys(mapping)) {
      if (used.filter(index => index === mapping[key]).length > 1) delete mapping[key];
    }
    return mapping;
  }

  function detectHeader(rows, schema = fields) {
    let best = {index: 0, mapping: {}, score: -1};
    for (const [index, row] of rows.slice(0, 40).entries()) {
      const mapping = mapHeader(row, schema);
      const score = Object.keys(mapping).length + (mapping.date === undefined ? 0 : 6);
      if (score > best.score) best = {index, mapping, score};
    }
    return best;
  }

  function pairing(cell) {
    const text = readable(cell);
    const parts = text.split(/\s+(?:[-–—:/|]|gegen|vs\.?|v\.)\s+|[–—|]|\s*\n\s*/i).map(part => part.trim());
    return parts.length === 2 && parts.every(part => /\p{L}/u.test(part)) ? parts : [];
  }

  function numeric(cell) {
    const value = raw(cell);
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    let text = String(value ?? '').trim().replace(/(?:EUR|€|\bkm\b)/gi, '').replace(/[\s\u00a0\u202f]/g, '');
    if (!text || !/^[+-]?[\d.,]+$/.test(text)) return null;
    if (text.includes(',')) {
      if (/^[+-]?(?:\d{1,3}(?:\.\d{3})+|\d+),\d+$/.test(text)) text = text.replace(/\./g, '').replace(',', '.');
      else if (/^[+-]?\d{1,3}(?:,\d{3})+\.\d+$/.test(text)) text = text.replace(/,/g, '');
      else return null;
    } else if (/^[+-]?[1-9]\d{0,2}(?:\.\d{3})+$/.test(text)) text = text.replace(/\./g, '');
    else if (!/^[+-]?\d+(?:\.\d+)?$/.test(text)) return null;
    const result = Number(text);
    return Number.isFinite(result) ? result : null;
  }

  function isoDate(year, month, day) {
    if (year < 1900 || year > 2200) return '';
    const candidate = new Date(Date.UTC(year, month - 1, day));
    return candidate.getUTCMonth() === month - 1 && candidate.getUTCDate() === day ?
      candidate.toISOString().slice(0, 10) : '';
  }

  function parseDate(cell, date1904) {
    const value = raw(cell);
    if (typeof value === 'number') {
      if (value < 1 || value > 110_000 || !date1904 && Math.floor(value) === 60) return '';
      const offset = date1904 ? 0 : value < 60 ? 1 : 0;
      const parsed = new Date(Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 30) +
        (Math.floor(value) + offset) * 86_400_000);
      return isoDate(parsed.getUTCFullYear(), parsed.getUTCMonth() + 1, parsed.getUTCDate());
    }
    const text = readable(cell).replace(/^(?:mo|di|mi|do|fr|sa|so|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)\.?[, ]+\s*/i, '');
    const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?=$|[,T\s])/.exec(text);
    if (iso) return isoDate(+iso[1], +iso[2], +iso[3]);
    const german = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})\.?(?=$|[,T\s])/.exec(text);
    if (!german) return '';
    const year = +german[3] + (german[3].length === 2 ? (+german[3] >= 70 ? 1900 : 2000) : 0);
    return isoDate(year, +german[2], +german[1]);
  }

  function parseTime(cell, fromDate = false) {
    const value = raw(cell);
    if (typeof value === 'number' && value >= 0 && (fromDate || value < 1)) {
      const fraction = value % 1;
      if (fromDate && !fraction) return '';
      const minutes = Math.round(fraction * 1440) % 1440;
      return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
    }
    const match = /(?:^|[T\s])(\d{1,2})[:.](\d{2})(?::\d{2})?(?:\s*Uhr)?(?:$|[Z+\s])/i.exec(readable(cell));
    return match && +match[1] < 24 && +match[2] < 60 ? match[1].padStart(2, '0') + ':' + match[2] : '';
  }

  function duration(cell, label, defaultUnit) {
    const value = raw(cell);
    if (cell?.excelTime === true && typeof value === 'number') return round(value * 1440);
    const text = readable(cell);
    const clock = /^(\d+):([0-5]\d)(?::([0-5]\d))?$/.exec(text);
    if (clock) return round(+clock[1] * 60 + +clock[2] + (+clock[3] || 0) / 60);
    const minutes = estimateMinutes({travelTime: text});
    if (minutes !== null) return minutes;
    const count = numeric(cell);
    if (count === null || count < 0) return null;
    const normalized = norm(label);
    const hours = /\b(h|std|stunden)\b/.test(normalized) || !/\bmin(?:uten)?\b/.test(normalized) && defaultUnit === 'h';
    return round(count * (hours ? 60 : 1));
  }

  function normalizedSeason(value) {
    const match = /^(\d{4})\s*[/–-]\s*(\d{4}|\d{2})$/.exec(value);
    return match && (+match[1] + 1) % 100 === +match[2].slice(-2) ?
      match[1] + '/' + match[2].slice(-2) : '';
  }

  function ignorable(row, mapping) {
    if (row.every(cell => blank(raw(cell)))) return true;
    const labels = row.map(readable).filter(Boolean).map(norm);
    const summary = /^(?:(?:jahres|monats|saison|zwischen|gesamt)(?:summe|saldo| ergebnis)|summe|gesamt|total|subtotal|ubertrag|durchschnitt|mittelwert|saldo|uberschuss)(?: |$)/;
    if (labels.some(label => summary.test(label)) &&
        (!parseDate(row[mapping.date]) || !readable(row[mapping.home]) && !readable(row[mapping.away]) && !readable(row[mapping.pairing]))) return true;
    const again = mapHeader(row);
    return again.date !== undefined && Object.keys(again).length >= 2;
  }

  function parseRow(row, mapping, {date1904, headings, today, content, inferredPairing = false}) {
    const game = {}, problems = [], problemFields = [];
    const cell = key => row[mapping[key]];
    const put = (key, value) => { if (!blank(value)) game[key] = value; };
    const bad = key => { problems.push(fields[key][0] + ' prüfen'); problemFields.push(key); };
    game.date = parseDate(cell('date'), date1904);
    if (!game.date) bad('date');
    const time = blank(raw(cell('time'))) ? parseTime(cell('date'), true) : parseTime(cell('time'));
    if (!time && !blank(raw(cell('time')))) bad('time');
    put('time', time);
    for (const key of ['depart', 'returnTime']) {
      if (blank(raw(cell(key)))) continue;
      const clock = parseTime(cell(key));
      if (clock) put(key, clock); else bad(key);
    }
    const season = readable(cell('season'));
    if (season && !normalizedSeason(season)) bad('season');
    put('season', season ? normalizedSeason(season) : game.date ? seasonFor(game.date) : '');
    for (const key of ['home', 'away', 'league', 'association', 'competitionAge17','competitionDivision17','competitionPhase17',
      'number', 'role', 'system', 'venue', 'city', 'address', 'departure', 'colleagues', 'notes']) {
      put(key, readable(cell(key)));
    }
    const del2 = globalThis.RefProFees?.isDel2(game);
    if (del2) game.league = 'DEL2';
    if ((!game.colleagues || del2 && !game.role) && globalThis.RefProScheduleData?.officials) {
      const officials=[];
      (headings||[]).forEach((h,i)=>{
        const role=/^(HSR|LSR|LR|Hauptschiedsrichter|Linienrichter)\s*[12]?$/i.exec(readable(h));
        if(role)officials.push({role:role[1],name:readable(row[i])});
      });
      const self=typeof db==='undefined'?'':db?.profile?.name;
      const crew=RefProScheduleData.officials({officials});
      const own=globalThis.RefProCrew?.ownOfficial({officials:crew},self);
      const names=crew.filter(p=>!own||RefProCrew.key(p.name)!==RefProCrew.key(own.name));
      if(!game.colleagues && names.length)game.colleagues=names.map(p=>p.role+' '+p.name).join('; ');
      if (del2 && !game.role) put('role',globalThis.RefProCrew?.ownRole(crew,self));
    }
    const report = readable(cell('officialImportLink17'));
    if (report && !del2) {
      const link = RefProScheduleData.gameLink(readable(cell('officialImportLink17')));
      if (link) game.officialImportLink17 = link.url;
      else bad('officialImportLink17');
    }
    if (readable(cell('pairing')) && !(game.home && game.away)) {
      const rawPair=readable(cell('pairing'));
      const comment=/^(?:derby|notiz|hinweis|achtung)\b/i.test(rawPair) || inferredPairing && /!$/.test(rawPair);
      const [home, away] = comment ? [] : pairing(cell('pairing'));
      // Never splice the missing side of a fixture into a contradictory row.
      if (home && away) {
        if ((game.home && norm(game.home) !== norm(home)) ||
            (game.away && norm(game.away) !== norm(away))) bad('pairing');
        else { game.home ||= home; game.away ||= away; }
      }
      else if (inferredPairing || comment) game.notes = [...new Set([game.notes,rawPair].filter(Boolean))].join('\n');
      else bad('pairing');
    }
    const roles = {hsr: 'Hauptschiedsrichter',
      lsr: 'Linienrichter', lr: 'Linienrichter', linesman: 'Linienrichter'};
    if (game.role) game.role = roles[norm(game.role)] ?? game.role;
    if (game.system) {
      const system = /^(\d)\s*(?:er|schiedsrichter|sr|system|[- ])*(?:system)?$/i.exec(game.system);
      if (system && +system[1] >= 1 && +system[1] <= 4) game.system = system[1];
    }
    for (const key of ['fee', 'km', 'cost', 'actualTravel17', 'actualExtra']) {
      if (blank(raw(cell(key)))) continue;
      const value = numeric(cell(key));
      if (value === null || value < 0) bad(key); else put(key, value);
    }
    for (const key of ['travelTime', 'hours']) {
      if (blank(raw(cell(key)))) continue;
      const minutes = duration(cell(key), readable(headings[mapping[key]]), key === 'hours' ? 'h' : 'min');
      if (minutes === null) bad(key); else put(key, key === 'hours' ? round(minutes / 60) : minutes + ' Minuten');
    }
    const status = norm(cell('status'));
    const statusLookup = {
      absolviert: 'Absolviert', beendet: 'Absolviert', abgeschlossen: 'Absolviert', erledigt: 'Absolviert', gespielt: 'Absolviert',
      abgesagt: 'Abgesagt', annulliert: 'Abgesagt', cancelled: 'Abgesagt', abgelehnt: 'Abgelehnt', verschoben: 'Verschoben',
      eingeteilt: 'Eingeteilt', geplant: 'Eingeteilt', zugesagt: 'Zugesagt', angefragt: 'Angefragt'
    };
    if (status && !statusLookup[status]) bad('status');
    game.status = statusLookup[status] || (game.date > today ? 'Eingeteilt' : 'Absolviert');
    const score = readable(cell('score'));
    const result = /^(\d{1,3})\s*[:-]\s*(\d{1,3})\s*(.*)$/.exec(score);
    const home = numeric(cell('homeGoals')) ?? (result ? +result[1] : null);
    const away = numeric(cell('awayGoals')) ?? (result ? +result[2] : null);
    const periods = readable(cell('periods'));
    const hasHomeScore = !blank(raw(cell('homeGoals'))), hasAwayScore = !blank(raw(cell('awayGoals')));
    if (score || hasHomeScore || hasAwayScore || periods) {
      const validGoal = value => Number.isInteger(value) && value >= 0;
      if ((score && !result) || hasHomeScore && !validGoal(numeric(cell('homeGoals'))) ||
          hasAwayScore && !validGoal(numeric(cell('awayGoals')))) bad('score');
      else {
        const finished = validGoal(home) && validGoal(away);
        game.result15 = {status: finished ? 'Beendet' : 'Unvollständig', hs: home, as: away, finish: result?.[3] || '', periods};
        game.resultManual15 = true;
      }
    }
    if (report && del2) {
      const source = RefProScheduleData.manualReport(report);
      if (source) {
        game.result15 = {...(game.result15 ?? {}),source};
        game.resultManual15 = true;
      } else bad('officialImportLink17');
    }
    if (game.status === 'Absolviert') game.feeLocked = true;
    if (game.fee != null) {
      game.feeConfirmed = true;
      game.feeLocked = true;
      game.feeSource = 'Tabellenimport · erfasstes Honorar';
    }
    game.personalStatus15 = game.status === 'Absolviert' ? 'confirmed' : 'pending';
    return {game: importVenue(game, content), problems, problemFields};
  }

  function duplicates(game, candidates, content) {
    const key = value => norm(value).replace(/^(?:0(?=\d))+/g, '');
    const name = (row, side) => resolve(row[side], row.league, content)?.id ?? norm(row[side]);
    const comparable = candidate => !game.league || !candidate.league || [game.league, candidate.league].some(league =>
      /^(unbekannt|sonstige)$/i.test(league)) || norm(game.league) === norm(candidate.league);
    const sameTeams = candidate => game.home && game.away && candidate.home && candidate.away &&
      name(game, 'home') === name(candidate, 'home') && name(game, 'away') === name(candidate, 'away');
    return candidates.filter(candidate => {
      if (game.date !== candidate.date) return false;
      const sameNumber = game.number && candidate.number && key(game.number) === key(candidate.number);
      if (sameNumber && (sameTeams(candidate) || comparable(candidate))) return true;
      if (!sameTeams(candidate)) return false;
      if (!game.time || !candidate.time || game.time === candidate.time) return true;
      return comparable(candidate) && !(game.number && candidate.number) &&
        Math.abs((+game.time.slice(0, 2) * 60 + +game.time.slice(3)) -
          (+candidate.time.slice(0, 2) * 60 + +candidate.time.slice(3))) <= 30;
    });
  }

  function summarize(games, rate) {
    return games.reduce((sum, game) => {
      const finance = RefProData.gameFinance(game, rate);
      sum.count++;
      sum.income += finance.gross ?? 0;
      sum.km += finance.km ?? 0;
      sum.expenses += (finance.travel ?? 0) + finance.other;
      return sum;
    }, {count: 0, income: 0, km: 0, expenses: 0});
  }

  return {fields, readable, columnMatches, mapHeader, detectHeader, pairing, numeric, parseDate, parseTime, duration, normalizedSeason, ignorable, parseRow, duplicates, summarize};
})();
