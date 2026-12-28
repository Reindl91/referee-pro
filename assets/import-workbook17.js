globalThis.RefProWorkbook = (() => {
  const {fields, readable, mapHeader, columnMatches, detectHeader, parseDate, parseTime, numeric, duration,
    normalizedSeason, pairing, parseRow, duplicates, ignorable} = RefProImport;
  const {norm, resolve, importVenue} = RefProClubs;
  const {round, number, seasonFor, gameFinance, equal} = RefProData;
  const kinds = {games: 'Spiele', income: 'Einnahmen', expenses: 'Ausgaben', trips: 'Fahrten', ignore: 'Übersicht / Statistik', unknown: 'Noch nicht erkannt'};
  const common = Object.fromEntries(['date', 'time', 'number', 'pairing', 'home', 'away', 'league', 'venue', 'city'].map(key => [key, fields[key]]));
  const schemas = {
    games: {...fields, cleaning: ['Reinigungspauschale', 'Reinigunspauschale', 'Reinigung'], dues: ['Verbandsabgabe + DESRV', 'Verbandsabgabe', 'Verbandsgebühren'],
      sharpening: ['Schlittschuh schleifen', 'Schleifen', 'Schlittschuhschleifen']},
    income: {...common, fee: [...fields.fee, 'Betrag', 'Gutschrift', 'Betrag (EUR)'], paymentDate: ['Zahlungsdatum', 'Zahlungseingang', 'Buchungstag', 'Buchungsdatum', 'Valuta']},
    expenses: {date: ['Datum', 'Belegdatum', 'Ausgabedatum', 'Kaufdatum', 'Buchungstag', 'Zahlungsdatum', 'Rechnungsdatum', 'Zeitraum', 'Tag'],
      amount: ['Betrag (€)', 'Betrag', 'Kosten', 'Ausgaben', 'Ausgabe', 'Preis', 'Bruttobetrag', 'Fahrtkosten', 'Gesamtbetrag', 'Summe EUR'],
      title: ['Bezeichnung', 'Beschreibung', 'Verwendungszweck', 'Zweck', 'Art', 'Ausgabe für', 'Ausgabenart', 'Posten', 'Verwendungsart', 'Lieferant'],
      category: ['Kategorie', 'Kostenart', 'Ausgabenkategorie'], season: fields.season,
      reference: ['Belegnummer', 'Beleg-Nr.', 'Rechnungsnummer', 'Rechnungs-Nr.', 'Referenz'],
      number: fields.number, note: fields.notes},
    trips: {...common, address: fields.address, departure: [...fields.departure, 'Abfahrt'], km: [...fields.km, 'Kilometer (Hin- & Rückfahrt'],
      cost: fields.cost, actualTravel17: [...fields.actualTravel17, 'Betrag', 'Kosten'], travelTime: [...fields.travelTime, 'geplante Zeit Hin-& Rückfahrt'],
      depart: ['Abfahrtszeit'], returnTime: fields.returnTime,
      kmStart: ['KM-Stand Start', 'Tachostand vorher', 'Kilometerstand Beginn'], kmEnd: ['KM-Stand Ende', 'Tachostand nachher', 'Kilometerstand Ende']}
  };
  const blank = value => value == null || value === '';
  const token = value => norm(value).replace(/^0+(?=\d)/, '');
  const moneyEqual = (a, b) => number(a) !== null && number(b) !== null && round(a) === round(b);
  const has = (mapping, ...keys) => keys.some(key => mapping[key] !== undefined);
  const hasIdentity = item => Boolean(item.number || item.home && item.away);
  const computed = value => Boolean(value?.formula);
  const footing = value => Boolean(value?.total);
  const costFields = ['cleaning', 'dues', 'sharpening', 'spesenCost'];

  function classify(sheet) {
    const name = norm(sheet.name), known = Object.fromEntries(Object.entries(schemas).map(([kind, schema]) => [kind, detectHeader(sheet.rows, schema).mapping]));
    const games = known.games;
    const namedExpenses = /(?:^| )(?:ausgaben|ausgabe|kosten|belege|aufwendungen|betriebsausgaben|werbungskosten)(?: |$)/.test(name);
    if (/statistik|diagramm|zusammenfassung|auswertung|anleitung|hinweise|legende|readme|dashboard|jahresubersicht|monatsubersicht|kostenubersicht|bilanz/.test(name)) return 'ignore';
    if (namedExpenses) return 'expenses';
    if (/fahrtenbuch|fahrten|reisen|kilometerliste|streckenliste/.test(name)) return has(known.trips, 'date') ? 'trips' : 'ignore';
    if (/^ubersicht(?: \d.*)?$/.test(name) && !has(games, 'date')) return 'ignore';
    if (has(games, 'home', 'away', 'pairing', 'number', 'role', 'score') && !/einnahmen|zahlungen|auszahlungen/.test(name)) return 'games';
    if (has(games, 'date') && (has(games, 'league','competitionAge17') && has(games, 'city', 'venue', 'fee') ||
        has(games, 'fee') && has(games, 'city', 'venue', 'km', 'hours', 'departure') ||
        /spiele|einteilungen|einsa?tze/.test(name))) return 'games';
    if (/einnahmen|zahlungen|auszahlungen|honorare|gutschriften/.test(name)) return 'income';
    if (has(known.trips, 'date') && has(known.trips, 'km', 'kmStart', 'kmEnd') && !has(games, 'fee')) return 'trips';
    if (has(known.expenses, 'amount') && has(known.expenses, 'date') && has(known.expenses, 'category', 'reference')) return 'expenses';
    if (has(games, 'date') && has(games, 'fee') && !has(known.expenses, 'title')) return 'income';
    return 'unknown';
  }

  function sheetSetup(sheet, kind = classify(sheet), headerIndex) {
    const schema = schemas[kind] ?? {};
    const initial = detectHeader(sheet.rows, schema);
    const index = headerIndex ?? initial.index;
    // A shorthand is valid only as a complete cell. Never replace a mapped column or fee.
    if(kind==='games'){
      const header=sheet.rows[index]||[],original=mapHeader(header,schema);
      const col=original.pairing;
      if(col!==undefined&&!has(original,'date','city','league','home','away')){
        const pattern=/^U\s?(\d{1,2})[- ]Spiel in ([\p{L}][\p{L} .'-]{1,75}?) am (\d{1,2}\.\d{1,2}\.\d{4})$/iu;
        const width=sheet.rows.reduce((n,r)=>Math.max(n,r.length),0);
        if(sheet.rows.slice(index+1).some(r=>pattern.test(readable(r[col])))){
          sheet={...sheet,rows:sheet.rows.map((r,i)=>{
            const m=i>index&&readable(r[col]).match(pattern);
            if(!m&&i!==index)return r;
            const row=r.slice();
            if(m)row[col]='';
            row[width]=m?m[3]:'Spieldatum';
            row[width+1]=m?m[2]:'Spielort';
            row[width+2]=m?'U'+m[1]:'Liga';
            return row;
          })};
        }
      }
    }
    const headings = sheet.rows[index] ?? [];
    const mapping = mapHeader(headings, schema);
    let inferredPairing = false;
    const netColumn = kind === 'games' ? headings.findIndex(cell => /^(?:nettoeinnahmen|uberschuss|nettoerlos|gewinn)(?: |$)/.test(norm(readable(cell)))) : -1;
    if (kind === 'games' && !has(mapping, 'pairing') && !has(mapping, 'home', 'away')) {
      const width = sheet.rows.reduce((max, row) => Math.max(max, row.length), 0);
      const candidates = [];
      for (let col = 0; col < width; col++) {
        if (readable(headings[col]) || Object.values(mapping).includes(col)) continue;
        const cells = sheet.rows.slice(index + 1).map(row => row[col]).filter(cell => readable(cell));
        const pairs = cells.filter(cell => pairing(cell).length).length;
        if (pairs >= 2 && pairs * 2 >= cells.length) candidates.push(col);
      }
      if (candidates.length === 1) {
        mapping.pairing = candidates[0];
        inferredPairing = true;
      }
    }
    // A cached net formula can establish whether a separate Spesen column is subtracted.
    if (kind === 'games' && has(mapping, 'cleaning', 'dues', 'sharpening')) {
      const spesen = headings.findIndex(value => norm(readable(value)) === 'spesen');
      const separateFee = headings.map((value, col) => col === spesen ? '' : value);
      const fee = mapHeader(separateFee, fields).fee;
      if (fee !== undefined && spesen >= 0) {
        mapping.fee = fee;
        if (netColumn >= 0 && sheet.rows.slice(index + 1).some(row => row[netColumn]?.deducted?.includes(spesen))) mapping.spesenCost = spesen;
      }
    }
    return {...sheet, kind, headerIndex: index, mapping, inferredPairing, netColumn, enabled: kind !== 'ignore'};
  }

  function seasonFromText(value) {
    const text = readable(value);
    const season = /(?<!\d)(20\d{2})\s*[_/–-]\s*(20\d{2}|\d{2})(?!\d)/.exec(text);
    return season ? normalizedSeason(season[1] + '/' + season[2]) : '';
  }

  function expensePeriod(value) {
    const text = readable(value);
    const range = /^(?:\d{1,2}\.(?:\d{1,2}\.)?\s*[-–]\s*)?(\d{1,2}\.\d{1,2}\.20\d{2})$/.exec(text);
    const date = range && range[0] !== range[1] && parseDate(range[1]);
    return date ? seasonFor(date) : seasonFromText(text);
  }

  function readExpense(cells, columns, sheet, fileName) {
    const cell = key => cells[columns[key]];
    const text = key => readable(cell(key));
    const problemFields = [];
    const value = numeric(cell('amount')), recordedDate = parseDate(cell('date'), sheet.date1904);
    const period = expensePeriod(cell('date'));
    const datedSeason = recordedDate ? seasonFor(recordedDate) : period;
    const declaredSeason = normalizedSeason(text('season'));
    if (!recordedDate && text('date') && !period) problemFields.push('date');
    if (text('season') && !declaredSeason) problemFields.push('season');
    const season = declaredSeason || datedSeason || seasonFromText(sheet.name) || seasonFromText(fileName);
    if (!recordedDate && !season && !problemFields.includes('season')) problemFields.push('season');
    const title = text('title') || text('category');
    if (!title) problemFields.push('title');
    if (value === null || value <= 0) problemFields.push('amount');
    const explicitCategory = text('category');
    const travel = /\b(?:fahrtkosten|kilometergeld|kilometerpauschale|reisekosten|kilometer erstattung|fahrkarte)\b/.test(norm(explicitCategory + ' ' + title));
    const expense = {date: recordedDate, season, title, amount: value === null ? null : round(value), ...(explicitCategory ? {category: explicitCategory} : {})};
    if (travel) {
      expense.importTravelExpense17 = true;
      expense.category ||= 'Fahrtkosten';
    }
    if (!recordedDate && text('date')) expense.dateNote = text('date');
    if (text('note')) expense.note = text('note');
    if (text('reference')) expense.importReceipt17 = text('reference');
    return {expense, number: text('number'), problemFields};
  }

  function readSupplement(cells, columns, sheet, context) {
    const cell = key => cells[columns[key]];
    const payment = readable(cell('paymentDate'));
    const game = {}, problemFields = [];
    const sourceDate = readable(cell('date')) || payment;
    const date = parseDate(readable(cell('date')) ? cell('date') : cell('paymentDate'), sheet.date1904);
    if (date) game.date = date;
    else if (sourceDate) problemFields.push(readable(cell('date')) ? 'date' : 'paymentDate');
    const time = parseTime(cell('time')) || parseTime(cell('date'), true);
    if (time) game.time = time;
    else if (readable(cell('time'))) problemFields.push('time');
    for (const key of ['number', 'home', 'away', 'league', 'city', 'venue', 'address', 'departure']) {
      const value = readable(cell(key));
      if (value) game[key] = value;
    }
    if (readable(cell('pairing')) && !(game.home && game.away)) {
      const [home, away] = pairing(cell('pairing'));
      if (home && away) { game.home ||= home; game.away ||= away; }
      else problemFields.push('pairing');
    }
    const measures = sheet.kind === 'income' ? ['fee'] : ['km', 'cost', 'actualTravel17'];
    for (const key of measures) {
      const value = numeric(cell(key));
      if (!blank(value) && value >= 0) game[key] = value;
      else if (readable(cell(key))) problemFields.push(key);
    }
    if (sheet.kind === 'trips') {
      if (game.km === undefined && (readable(cell('kmStart')) || readable(cell('kmEnd')))) {
        const first = numeric(cell('kmStart')), last = numeric(cell('kmEnd'));
        if (first === null || last === null || first > last) problemFields.push('km');
        else game.km = round(last - first);
      }
      if (readable(cell('travelTime'))) {
        const minutes = duration(cell('travelTime'), readable(sheet.rows[sheet.headerIndex]?.[columns.travelTime]), 'min');
        if (minutes === null) problemFields.push('travelTime');
        else game.travelTime = minutes + ' Minuten';
      }
      for (const key of ['depart', 'returnTime']) if (readable(cell(key))) {
        const value = parseTime(cell(key));
        if (value) game[key] = value;
        else problemFields.push(key);
      }
    } else if (game.fee === undefined && !problemFields.includes('fee')) problemFields.push('fee');
    return {game: importVenue(game, context.content), paymentDateOnly: Boolean(payment && !readable(cell('date'))), problemFields};
  }

  function readGames(cells, columns, sheet, context) {
    const result = parseRow(cells, columns, {...context, date1904: sheet.date1904, headings: sheet.rows[sheet.headerIndex] ?? [],
      inferredPairing: sheet.inferredPairing});
    if (result.game.cost === undefined && result.game.km !== undefined) {
      const rate = cells[sheet.netColumn]?.deductedRates?.find(([column]) => column === columns.km)?.[1];
      if (Number.isFinite(rate) && rate >= 0) result.game.cost = rate;
    }
    if (result.game.actualExtra === undefined) {
      const values = [];
      for (const key of costFields) {
        const value = cells[columns[key]];
        if (!readable(value)) continue;
        const amount = numeric(value);
        if (amount === null || amount < 0) result.problemFields.push(key);
        else values.push(amount);
      }
      if (values.length) result.game.actualExtra = round(values.reduce((sum, value) => sum + value, 0));
    }
    return result;
  }

  function skipRow(row, sheet) {
    if (ignorable(row, sheet.mapping)) return true;
    const columns = sheet.mapping;
    const field = key => row[columns[key]];
    const anchored = (sheet.kind === 'expenses' ? ['date', 'title', 'category', 'reference'] :
      ['date', 'paymentDate', 'number', 'home', 'away', 'pairing', 'city', 'venue']).some(key => readable(field(key)) && !computed(field(key)));
    const mainValue = sheet.kind === 'expenses' ? field('amount') : field('fee') ?? field('km');
    if (footing(mainValue) && !readable(field('date')) && !readable(field('paymentDate'))) return true;
    return !anchored && (blank(mainValue) || computed(mainValue) || !readable(mainValue));
  }

  function venueReferences(sheets) {
    const places = new Map(), addresses = new Set(schemas.trips.address.map(norm));
    const cityLabels = new Set(schemas.trips.city.map(norm));
    for (const sheet of sheets.filter(item => item.kind === 'ignore')) {
      for (const [index, headings] of sheet.rows.slice(0, 15).entries()) {
        const columns = headings.map(cell => norm(readable(cell)));
        for (const [addressCol, heading] of columns.entries()) {
          if (!addresses.has(heading)) continue;
          const cityCol = columns.slice(0, addressCol).findLastIndex(value => cityLabels.has(value));
          if (cityCol < 0 || addressCol - cityCol > 3) continue;
          for (const row of sheet.rows.slice(index + 1)) {
            const city = norm(readable(row[cityCol]));
            if (!city || !readable(row[addressCol]) || footing(row[addressCol])) continue;
            const address = RefProAddress.parse(readable(row[addressCol]));
            if (!RefProAddress.routeReady(address)) continue;
            if (!places.has(city)) places.set(city, new Map());
            places.get(city).set(norm(RefProAddress.format(address)), address);
          }
        }
      }
    }
    return places;
  }

  function addReferenceAddress(game, references) {
    if (!game || game.address || game.address17) return;
    const matches = references.get(norm(game.city || game.venue));
    if (matches?.size !== 1) return;
    const [address] = matches.values();
    game.address = RefProAddress.format(address);
    game.address17 = address;
  }

  function sourceRecords(draft, context) {
    const rows = [], columnIssues = [], references = venueReferences(draft.sheets);
    for (const [sheetIndex, sheet] of draft.sheets.entries()) {
      if (!sheet.enabled) continue;
      if (sheet.kind === 'unknown') {
        columnIssues.push({sheetIndex, field: 'kind'});
        continue;
      }
      if (sheet.kind === 'ignore') continue;
      const headings = sheet.rows[sheet.headerIndex] ?? [];
      const schema = schemas[sheet.kind];
      const matches = columnMatches(headings, schema);
      const blocking = sheet.kind === 'games' ? ['date'] : sheet.kind === 'expenses' ? ['amount'] :
        sheet.kind === 'income' ? ['fee'] : [];
      const required = new Set(blocking);
      if (sheet.kind === 'expenses' && !has(sheet.mapping, 'title', 'category')) required.add('title');
      if (sheet.kind === 'trips' && !has(sheet.mapping, 'km', 'kmStart', 'kmEnd', 'actualTravel17', 'travelTime')) required.add('km');
      const missing = [...required].filter(field => !has(sheet.mapping, field));
      // Unmapped measure columns with multiple recognised headings need one deliberate choice.
      const measures = sheet.kind === 'games' ? ['fee', 'km', 'actualTravel17', 'actualExtra', 'pairing'] :
        sheet.kind === 'trips' ? ['km', 'actualTravel17', 'travelTime'] : [];
      const ambiguous = measures.filter(field => !has(sheet.mapping, field) && matches[field]?.length > 1);
      const fields = [...new Set([...missing, ...ambiguous])];
      for (const field of fields) columnIssues.push({sheetIndex, field, candidates: matches[field] ?? []});
      if (fields.length) continue;
      for (let i = sheet.headerIndex + 1; i < sheet.rows.length; i++) {
        const key = sheetIndex + ':' + i;
        const corrected = draft.corrections.get(key);
        if (!corrected && skipRow(sheet.rows[i], sheet)) continue;
        const cells = corrected?.values ?? sheet.rows[i], columns = corrected?.mapping ?? sheet.mapping;
        const row = {key, kind: sheet.kind, sheetIndex, line: sheet.start + i};
        const read = sheet.kind === 'games' ? readGames(cells, columns, sheet, context) :
          sheet.kind === 'expenses' ? readExpense(cells, columns, sheet, draft.name) : readSupplement(cells, columns, sheet, context);
        addReferenceAddress(read.game, references);
        rows.push({...row, ...read});
      }
    }
    return {rows, columnIssues};
  }

  function existsExpense(expense, stored) {
    if (!moneyEqual(expense.amount, stored.amount) || expense.date !== stored.date) return false;
    if (!expense.date && expense.season !== stored.season) return false;
    if (expense.importReceipt17 && stored.importReceipt17) return token(expense.importReceipt17) === token(stored.importReceipt17);
    return norm(expense.title) === norm(stored.title);
  }

  function supportMatches(row, entries, content) {
    const item = row.game;
    const sameNumber = game => item.number && game.number && token(item.number) === token(game.number);
    const equalNames = (game, key) => !item[key] || !game[key] ||
      (resolve(item[key], item.league, content)?.id ?? norm(item[key])) === (resolve(game[key], game.league, content)?.id ?? norm(game[key]));
    const compatible = ({game}) => equalNames(game, 'home') && equalNames(game, 'away') &&
      (!item.number || !game.number || sameNumber(game));
    const byNumber = entries.filter(entry => compatible(entry) && sameNumber(entry.game) &&
      (!item.date || row.paymentDateOnly || item.date === entry.game.date));
    if (byNumber.length) return byNumber;
    if (!item.date || row.paymentDateOnly) return [];
    const byDay = entries.filter(entry => entry.game.date === item.date && compatible(entry));
    const precise = byDay.filter(({game}) => item.home && item.away && game.home && game.away ||
      item.time && game.time && item.time === game.time ||
      item.city && game.city && norm(item.city) === norm(game.city) ||
      item.venue && game.venue && norm(item.venue) === norm(game.venue));
    if (precise.length) return precise;
    return byDay.filter(({game}) => (!item.time || !game.time || item.time === game.time) &&
      (!item.city || !game.city || norm(item.city) === norm(game.city)) &&
      (!item.venue || !game.venue || norm(item.venue) === norm(game.venue)));
  }

  const supplementaryIncome = ['fee'];
  const supplementaryTrip = ['km', 'actualTravel17', 'cost', 'travelTime', 'departure', 'depart', 'returnTime', 'address', 'address17', 'city', 'venue'];

  function indexByDate(items, dateOf) {
    const index = new Map();
    for (const item of items) {
      const date = dateOf(item);
      if (!index.has(date)) index.set(date, []);
      index.get(date).push(item);
    }
    return index;
  }

  function plan(draft, database, context) {
    const {rows, columnIssues} = sourceRecords(draft, context);
    const existing = (database.games ?? []).map(game => ({id: 'db:' + game.id, game: {...game}, before: game}));
    const included = [], review = [];
    const claimed = new Set(), existingByDate = indexByDate(existing, entry => entry.before.date), selectedByDate = new Map();
    const counts = {duplicates: 0, matched: 0, costOverlaps: 0};
    const byOfficial = new Map(), selectedOfficial = new Set(), remoteCache = new WeakMap();
    for (const entry of existing) {
      const key = globalThis.RefProHistoryMatch?.localKey(entry.game);
      if (key) byOfficial.set(key,[...(byOfficial.get(key) ?? []),entry]);
    }
    for (const row of rows.filter(row => row.kind === 'games' && !row.problemFields.length)) {
      const answer = context.officialHistory && RefProHistoryMatch.inspect(row.game,context.officialHistory,context.content,remoteCache);
      const selection = draft.choices.get('official:' + row.key);
      const official = selection === 'skip' ? null : selection ?
        answer?.choices?.find(match=>match.key===selection) : answer?.row;
      const exact = official ? byOfficial.get(official.key) ?? [] : [];
      const candidates = (existingByDate.get(row.game.date) ?? []).map(entry => entry.before);
      const alternatives = duplicates(row.game,candidates,context.content);
      if (context.officialHistory) for (const game of candidates) {
        if (!alternatives.includes(game) && RefProHistoryMatch.possibleDuplicate(row.game,game,context.content)) alternatives.push(game);
      }
      const potential = exact.length ? exact.map(entry=>entry.before) : alternatives.filter(game=>
        !official || !RefProHistoryMatch.localKey(game) || RefProHistoryMatch.localKey(game) === official.key);
      const inFile = Boolean(official && selectedOfficial.has(official.key)) ||
        duplicates(row.game, selectedByDate.get(row.game.date) ?? [], context.content).length > 0;
      let choice = draft.choices.get(row.key) ?? (exact.length===1 && !inFile ? 'use:' + exact[0].before.id :
        potential.length || inFile ? 'skip' : 'add');
      if (official && choice==='add' && (exact.length || selectedOfficial.has(official.key))) choice = 'skip';
      const target = potential.find(game => choice === 'use:' + game.id);
      if (potential.length || inFile) counts.duplicates++;
      let entry;
      const conflicts = [];
      if (target && !claimed.has(target.id)) {
        claimed.add(target.id);
        entry = (exact.length ? exact : existingByDate.get(target.date)).find(item => item.before.id === target.id);
        for (const [key,value] of Object.entries(row.game)) {
          if (['date','season','personalStatus15','feeSource','feeConfirmed','feeLocked','status','resultManual15','officialImportLink17'].includes(key)) continue;
          if (blank(entry.game[key])) {
            entry.game[key] = value;
            if (key==='fee') entry.game.feeLocked = true;
            if (key==='result15' && row.game.resultManual15) entry.game.resultManual15 = true;
          }
          else if (!equal(entry.game[key],value)) {
            const decision = draft.choices.get('field:' + row.key + ':' + key) || 'keep';
            conflicts.push({key,current:entry.game[key],incoming:value,choice:decision});
            if (decision === 'replace') {
              entry.game[key] = value;
              if (key==='fee') entry.game.feeLocked = true;
              if (key==='result15') entry.game.resultManual15 = true;
            }
          }
        }
      } else if (choice === 'add') entry = {id: row.key, game: {...row.game}, before: null};
      if (potential.length || inFile || answer?.choices?.length && (answer.state !== 'matched' || selection)) {
        review.push({...row, potential:potential.length || inFile ? potential : null, inFile, choice, conflicts,
          historyChoices:answer?.choices, historySelection:selection, exactDuplicate:Boolean(exact.length || official && selectedOfficial.has(official.key)),
          duplicateTarget: target && !entry});
      }
      if (entry) {
        if (official) {
          selectedOfficial.add(official.key);
          if (!RefProHistoryMatch.localKey(entry.game)) entry.game=RefProHistoryMatch.apply(entry.game,official,context.content,context.officialChecked);
        }
        if (!entry.before || !equal(entry.before,entry.game)) included.push(entry);
        if (!selectedByDate.has(entry.game.date)) selectedByDate.set(entry.game.date, []);
        selectedByDate.get(entry.game.date).push(entry.game);
      }
    }
    const candidates = [...existing, ...included.filter(entry => !entry.before)];
    const candidateDates = indexByDate(candidates, entry => entry.game.date);
    for (const row of rows.filter(row => ['income', 'trips'].includes(row.kind) && !row.problemFields.length)) {
      const pool = row.game.date && !row.paymentDateOnly ? candidateDates.get(row.game.date) ?? [] : candidates;
      const matched = supportMatches(row, pool, context.content);
      const chosen = draft.choices.get('link:' + row.key);
      const fallback = pool;
      const target = chosen ? candidates.find(entry => entry.id === chosen) : matched.length === 1 ? matched[0] : null;
      if (!target) {
        if (!chosen && !matched.length && row.kind === 'income' && row.game.date && !row.paymentDateOnly && row.game.home && row.game.away) {
          const game = {...row.game, season: seasonFor(row.game.date), status: row.game.date > context.today ? 'Eingeteilt' : 'Absolviert',
            personalStatus15: row.game.date > context.today ? 'pending' : 'confirmed'};
          const entry = {id: row.key, game, before: null};
          included.push(entry);
          candidates.push(entry);
          if (!candidateDates.has(game.date)) candidateDates.set(game.date, []);
          candidateDates.get(game.date).push(entry);
          continue;
        }
        review.push({...row, links: (matched.length ? matched : fallback).slice(0, 60), chosen});
        continue;
      }
      counts.matched++;
      const keys = row.kind === 'income' ? supplementaryIncome : supplementaryTrip;
      const conflicts = [];
      for (const key of keys) {
        if (blank(row.game[key])) continue;
        if (blank(target.game[key])) target.game[key] = row.game[key];
        else if (!equal(target.game[key], row.game[key]) && !moneyEqual(target.game[key], row.game[key])) {
          const choice = draft.choices.get('field:' + row.key + ':' + key) ?? 'keep';
          conflicts.push({key, current: target.game[key], incoming: row.game[key], choice});
          if (choice === 'replace') target.game[key] = row.game[key];
        }
      }
      if (conflicts.length || chosen) review.push({...row, conflicts, links: chosen ? (matched.length ? matched : fallback).slice(0, 60) : undefined, chosen});
      if (target.before && !included.includes(target) && !equal(target.game, target.before)) included.push(target);
    }

    const expenses = [];
    for (const row of rows.filter(row => row.kind === 'expenses' && !row.problemFields.length)) {
      const duplicate = [...(database.expenses ?? []), ...expenses.map(item => item.expense)].some(stored => existsExpense(row.expense, stored));
      const choice = draft.choices.get(row.key) ?? (duplicate ? 'skip' : 'add');
      if (duplicate) {
        counts.duplicates++;
        review.push({...row, expenseDuplicate: true, choice});
      }
      if (choice === 'add') expenses.push(row);
    }
    const accounted = new Set(), expensesByDate = indexByDate(expenses, row => row.expense.date);
    for (const entry of candidates) {
      const game = entry.game;
      if (!game.date) continue;
      const sameDay = candidateDates.get(game.date);
      const relevant = (expensesByDate.get(game.date) ?? []).filter(row => !accounted.has(row.key) &&
        (row.number ? game.number && token(row.number) === token(game.number) : sameDay.length === 1));
      for (const travel of [true, false]) {
        const subset = relevant.filter(row => {
          if (Boolean(row.expense.importTravelExpense17) !== travel) return false;
          const purpose = norm([row.expense.title, row.expense.category].filter(Boolean).join(' '));
          if (row.number) return true;
          return travel ? !/fortbildung|lehrgang|trainingslager/.test(purpose) :
            /spesen|verpflegung|reinigung|schleifen|verbandsabgabe|desrv|parkgebuhr|nebenkosten|zusatzkosten|weitere ausgaben/.test(purpose);
        });
        const amount = travel ? gameFinance(game, database.profile?.cost).travel : number(game.actualExtra);
        if (!(amount > 0) || !subset.length) continue;
        const similar = subset.filter(row => moneyEqual(amount, row.expense.amount));
        const distinctSources = round(subset.reduce((sum, row) => sum + row.expense.amount, 0));
        const overlap = moneyEqual(amount, distinctSources) ? subset : similar.length === 1 ? similar : [];
        if (!overlap.length) continue;
        counts.costOverlaps += overlap.length;
        overlap.forEach(row => accounted.add(row.key));
        // Preserve the detailed entries when replacing a new game's identical allowance. Existing games stay untouched.
        if (!travel && !entry.before && included.includes(entry)) game.actualExtra = null;
        else overlap.forEach(row => { row.covered = true; });
      }
    }
    for (const row of rows.filter(row => row.problemFields.length)) review.push(row);
    for (const entry of included) {
      const game = entry.game;
      if (entry.before || !blank(game.fee) || !globalThis.RefProFees?.isDel2(game)) continue;
      const tariff = RefProFees.proposal(game);
      if (tariff.fee != null) {
        Object.assign(game,tariff);
        entry.calculatedFee = true;
      }
    }
    return {games: included, expenses: expenses.filter(row => !row.covered), review, columnIssues, counts,
      supportsDeb:rows.some(row=>row.kind==='games' && !globalThis.RefProFees?.isDel2(row.game))};
  }

  function totals(plan, rate) {
    const sums = {income: 0, km: 0, travel: 0, other: 0, net: 0, partial: false};
    for (const {game, before} of plan.games) {
      const current = gameFinance(game, rate), previous = before ? gameFinance(before, rate) : {};
      if (!before && (current.gross === null || current.travel === null)) sums.partial = true;
      for (const [key, metric] of [['income', 'gross'], ['km', 'km'], ['travel', 'travel'], ['other', 'other']]) {
        sums[key] += (current[metric] ?? 0) - (previous[metric] ?? 0);
      }
    }
    for (const {expense} of plan.expenses) sums[expense.importTravelExpense17 ? 'travel' : 'other'] += expense.amount;
    sums.net = sums.income - sums.travel - sums.other;
    return sums;
  }

  return {kinds, schemas, sheetSetup, plan, totals};
})();
