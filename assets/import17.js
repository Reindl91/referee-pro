globalThis.RP17Import = (() => {
  const {fields, readable, mapHeader, detectHeader, ignorable, parseRow, duplicates, summarize} = RefProImport;
  const quote = value => esc(JSON.stringify(value));
  const option = (value, label, selected) => '<option value="' + esc(value) + '"' + (selected ? ' selected' : '') + '>' + esc(label) + '</option>';
  const labels = Object.keys(fields);
  let draft = null;
  let readGeneration = 0;
  let uploadInput = null;

  function panel() {
    const batches = (db.historyImports17 ?? []).filter(batch => !batch.undone);
    return '<section class="card"><h2>Bisherige Spiele</h2><div class="row"><button onclick="RP17Import.open()">Bisherige Spiele importieren</button>' +
      '<button class="secondary" onclick="RP17Import.template()">Excel-Mustervorlage herunterladen</button></div>' +
      (batches.length ? '<details><summary>Importverlauf</summary>' + batches.slice().reverse().map(batch =>
        '<div class="row"><span>' + esc(batch.name) + ' · ' + esc(date(batch.date.slice(0, 10))) + ' · ' + batch.changes.length +
        ' Einsätze</span><button class="secondary" onclick="RP17Import.undo(' + quote(batch.id) + ')">Import rückgängig machen</button></div>').join('') +
        '</details>' : '') + '</section>';
  }

  function display(markup) {
    const dialog = $('#modal');
    if (dialog.open) dialog.innerHTML = markup;
    else show(markup);
  }

  function open() {
    draft = null;
    display('<h2>Bisherige Spiele importieren</h2><p>Wähle eine XLSX-, XLS- oder CSV-Datei. RefPro liest sie auf diesem Gerät und zeigt die erkannten Daten zur Prüfung an.</p>' +
      '<label>Tabellendatei<input type="file" accept=".xlsx,.xls,.csv" onchange="RP17Import.readFile(this)"></label>' +
      '<p data-import-message role="status"></p><button class="secondary" onclick="closeModal()">Abbrechen</button>');
  }

  function workerRead(buffer, extension) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./assets/import-worker17.js', document.baseURI));
      const finish = (callback, value) => {
        clearTimeout(timeout);
        worker.terminate();
        callback(value);
      };
      const timeout = setTimeout(() => finish(reject, Error('Die Datei braucht zu lange zum Einlesen. Teile sie in kleinere Dateien auf.')), 20_000);
      worker.onmessage = ({data}) => data.error ? finish(reject, Error(data.error)) : finish(resolve, data.sheets);
      worker.onerror = event => {
        event.preventDefault();
        finish(reject, Error('Der Tabellenleser konnte nicht gestartet werden. Lade RefPro erneut und versuche es noch einmal.'));
      };
      worker.postMessage({buffer, extension}, [buffer]);
    });
  }

  async function readFile(input) {
    const file = input.files[0];
    if (!file) return;
    uploadInput = input;
    const generation = ++readGeneration;
    const owner = RP17.uid;
    const message = $('#modal [data-import-message]');
    try {
      const extension = file.name.split('.').at(-1).toLowerCase();
      if (!['csv', 'xlsx', 'xls'].includes(extension) || file.size > 12_000_000) {
        throw Error('Bitte wähle XLSX, XLS oder CSV mit höchstens 12 MB.');
      }
      message.textContent = 'Tabelle wird auf diesem Gerät gelesen …';
      const sheets = await workerRead(await file.arrayBuffer(), extension);
      if (generation !== readGeneration || !uploadInput.isConnected || !$('#modal').open || owner !== RP17.uid) return;
      if (!sheets.length || sheets.every(sheet => !sheet.rows.length)) throw Error('In der Datei wurden keine Tabellenzeilen gefunden.');
      draft = {name: file.name.slice(0, 180), owner, page: 0, corrections: new Map(), choices: new Map(),
        sheets: sheets.map(sheet => {
          const {index, mapping} = detectHeader(sheet.rows);
          return {...sheet, headerIndex: index, mapping, enabled: !/^(?:anleitung|hinweise|legende|readme)$/i.test(sheet.name)};
        })};
      review();
    } catch (error) {
      if (generation === readGeneration && message.isConnected) message.textContent = error.message;
    } finally { input.value = ''; }
  }

  function setSheet(index, enabled) {
    draft.sheets[index].enabled = enabled;
    draft.page = 0;
    review();
  }

  function setHeader(index, position) {
    const sheet = draft.sheets[index];
    sheet.headerIndex = Number(position);
    sheet.mapping = sheet.headerIndex >= 0 ? mapHeader(sheet.rows[sheet.headerIndex]) : {};
    clearSheetCorrections(index);
    review();
  }

  function setColumn(index, key, value) {
    const sheet = draft.sheets[index];
    if (value === '') delete sheet.mapping[key];
    else {
      const column = Number(value);
      for (const other of labels) if (sheet.mapping[other] === column) delete sheet.mapping[other];
      sheet.mapping[key] = column;
    }
    clearSheetCorrections(index);
    review();
  }

  function clearSheetCorrections(index) {
    for (const map of [draft.choices, draft.corrections]) {
      for (const key of map.keys()) if (key.startsWith(index + ':')) map.delete(key);
    }
    draft.page = 0;
  }

  function mappingPane(sheet, index) {
    const fallback = sheet.headerIndex === -1 ? [] : sheet.rows[sheet.headerIndex];
    const columnCount = sheet.rows.reduce((max, row) => Math.max(max, row.length), 0);
    const columnName = column => column < 26 ? String.fromCharCode(65 + column) :
      String.fromCharCode(64 + Math.floor(column / 26)) + String.fromCharCode(65 + column % 26);
    return '<details class="rp17-import-sheet"' + (sheet.mapping.date === undefined && sheet.enabled ? ' open' : '') + '><summary>' +
      esc(sheet.name) + ' · ' + (sheet.enabled ? sheet.mapping.date === undefined ? 'Datumszuordnung offen' : 'Spalten zugeordnet' : 'Ausgeschlossen') +
      '</summary><label class="rp17-check"><input type="checkbox"' + (sheet.enabled ? ' checked' : '') +
      ' onchange="RP17Import.setSheet(' + index + ',this.checked)"> Blatt einbeziehen</label>' +
      (sheet.enabled ? '<label>Überschriften in Zeile<select onchange="RP17Import.setHeader(' + index + ',this.value)">' +
        option(-1, 'Keine Überschriften', sheet.headerIndex === -1) +
        sheet.rows.slice(0, 50).map((_, row) => option(row, sheet.start + row, row === sheet.headerIndex)).join('') + '</select></label>' +
        '<div class="rp17-fields">' + labels.map(key => '<label>' + esc(fields[key][0]) +
          '<select onchange="RP17Import.setColumn(' + index + ',' + quote(key) + ',this.value)">' +
          option('', 'Nicht zugeordnet', sheet.mapping[key] === undefined) +
          Array.from({length: columnCount}, (_, col) => option(col, columnName(col) +
            (readable(fallback[col]) ? ' · ' + readable(fallback[col]).slice(0, 65) : ''), sheet.mapping[key] === col)).join('') +
          '</select></label>').join('') + '</div>' : '') + '</details>';
  }

  function byDate(games) {
    const map = new Map();
    for (const game of games) {
      if (!map.has(game.date)) map.set(game.date, []);
      map.get(game.date).push(game);
    }
    return map;
  }

  function buildRows() {
    const existing = byDate(db.games), included = new Map(), claimed = new Set();
    const rows = [];
    for (const [sheetIndex, sheet] of draft.sheets.entries()) {
      if (!sheet.enabled) continue;
      const headings = sheet.rows[sheet.headerIndex] ?? [];
      for (let i = sheet.headerIndex + 1; i < sheet.rows.length; i++) {
        const original = sheet.rows[i], key = sheetIndex + ':' + i;
        if (ignorable(original, sheet.mapping) && !draft.corrections.has(key)) continue;
        const values = draft.corrections.get(key)?.values ?? original;
        const mapping = draft.corrections.get(key)?.mapping ?? sheet.mapping;
        const {game, problems} = parseRow(values, mapping, {date1904: sheet.date1904, headings, today: today(), content: central15});
        const potential = problems.length ? [] : duplicates(game, existing.get(game.date) ?? [], central15);
        const inFile = !problems.length && duplicates(game, included.get(game.date) ?? [], central15).length > 0;
        const choice = draft.choices.get(key) ?? (potential.length || inFile || problems.length ? 'skip' : 'add');
        const target = potential.find(match => choice === 'use:' + match.id);
        const duplicateTarget = target && claimed.has(target.id);
        const selected = !problems.length && !duplicateTarget && (choice === 'add' || Boolean(target));
        if (selected) {
          if (!included.has(game.date)) included.set(game.date, []);
          included.get(game.date).push(game);
          if (target) claimed.add(target.id);
        }
        rows.push({key, sheet, line: sheet.start + i, game, problems, potential, inFile, choice, target, duplicateTarget, selected});
      }
    }
    return rows;
  }

  function review() {
    if (!draft || draft.owner !== RP17.uid) return closeModal();
    const rows = buildRows();
    const chosen = rows.filter(row => row.selected);
    const sum = summarize(chosen.map(row => row.game), db.profile.cost);
    const size = 25, pages = Math.max(1, Math.ceil(rows.length / size));
    draft.page = Math.min(draft.page, pages - 1);
    const matches = rows.filter(row => row.potential.length || row.inFile).length;
    const errors = rows.filter(row => row.problems.length || row.duplicateTarget).length;
    const updates = chosen.filter(row => row.target).length;
    const entry = row => {
      const name = [row.game.home, row.game.away].filter(Boolean).join(' – ') || 'Einsatz';
      return '<tr><td>' + esc(row.sheet.name) + ' · ' + row.line + '</td><td>' + esc(row.game.date || 'Offen') + '</td><td>' +
        esc(name) + '<br><small>' + esc([row.game.time, row.game.league, row.game.venue].filter(Boolean).join(' · ')) +
        '</small></td><td>' + (row.game.fee == null ? '—' : money(row.game.fee)) + '</td><td>' +
        (row.game.km == null ? '—' : esc(row.game.km.toLocaleString('de-DE'))) + '</td><td>' +
        (row.problems.length ? '<small>' + esc(row.problems.join(' · ')) + '</small>' :
          '<label><span class="rp17-visually-hidden">Übernahme für ' + esc(name) + '</span><select onchange="RP17Import.choose(' + quote(row.key) + ',this.value)">' +
          option('skip', 'Überspringen', row.choice === 'skip') +
          option('add', row.potential.length || row.inFile ? 'Als separates Spiel anlegen' : 'Importieren', row.choice === 'add') +
          row.potential.map(match => option('use:' + match.id,
            'Vorhandenes Spiel aktualisieren · ' + [match.time, match.league, match.home, match.away].filter(Boolean).join(' · '),
            row.choice === 'use:' + match.id)).join('') + '</select></label>' +
          (row.inFile ? '<small>Ähnlicher Einsatz in dieser Datei</small>' : '') + (row.duplicateTarget ? '<small>Dieses Spiel wurde bereits einer anderen Zeile zugeordnet.</small>' : '')) +
        '<button class="secondary" onclick="RP17Import.edit(' + quote(row.key) + ')">Zeile prüfen</button></td></tr>';
    };
    display('<h2>Tabellenimport prüfen</h2><p>' + esc(draft.name) + '</p><p>Prüfe Spalten und Spiele. Ähnliche Einträge werden standardmäßig übersprungen.</p>' +
      draft.sheets.map(mappingPane).join('') +
      '<p role="status"><strong>' + sum.count + ' Spiele · ' + money(sum.income) + ' Einnahmen · ' + esc(roundImport(sum.km)) +
      ' km · ' + money(sum.expenses) + ' Ausgaben</strong><br>' + rows.length + ' Zeilen · ' + matches + ' mögliche Dubletten · ' +
      errors + ' zu prüfen · ' + updates + ' Aktualisierungen</p><p><small>Die Summen berücksichtigen die ausgewählten Zeilen mit erkannten Beträgen. ' +
      'Bei Kilometern ohne erfasste Fahrtkosten gilt der persönliche Kilometersatz.</small></p>' +
      (rows.length ? '<div class="stat-table"><table><thead><tr><th>Blatt / Zeile</th><th>Datum</th><th>Spiel</th><th>Honorar</th><th>km</th><th>Übernahme</th></tr></thead><tbody>' +
        rows.slice(draft.page * size, (draft.page + 1) * size).map(entry).join('') + '</tbody></table></div>' : '<p>Keine auswertbaren Zeilen in den gewählten Blättern.</p>') +
      (pages > 1 ? '<div class="row"><button class="secondary" onclick="RP17Import.page(-1)"' + (!draft.page ? ' disabled' : '') +
        '>Zurück</button><span>Seite ' + (draft.page + 1) + ' von ' + pages + '</span><button class="secondary" onclick="RP17Import.page(1)"' +
        (draft.page + 1 === pages ? ' disabled' : '') + '>Weiter</button></div>' : '') +
      '<div class="row"><button onclick="RP17Import.commit()"' + (!chosen.length ? ' disabled' : '') +
      '>Auswahl importieren</button><button class="secondary" onclick="closeModal()">Abbrechen</button></div>');
  }

  const roundImport = number => RefProData.round(number).toLocaleString('de-DE');
  function choose(key, value) { draft.choices.set(key, value); review(); }
  function page(direction) { draft.page = Math.max(0, draft.page + direction); review(); }

  function edit(key) {
    const [sheetIndex, rowIndex] = key.split(':').map(Number);
    const sheet = draft.sheets[sheetIndex];
    const correction = draft.corrections.get(key);
    const values = correction?.values ?? sheet.rows[rowIndex];
    const mapping = correction?.mapping ?? sheet.mapping;
    const original = sheet.rows[rowIndex].map((cell, index) => readable(cell) ? '<li>' + (index + 1) + ' · ' + esc(readable(cell)) + '</li>' : '').join('');
    display('<h2>Zeile prüfen</h2><p>' + esc(sheet.name) + ' · Zeile ' + (sheet.start + rowIndex) +
      '</p><details><summary>Originalwerte anzeigen</summary><ul>' + original + '</ul></details>' +
      '<form autocomplete="off" onsubmit="RP17Import.updateRow(event,' + quote(key) + ')"><div class="rp17-fields">' +
      labels.map(label => field(esc(fields[label][0]), label, readable(values[mapping[label]]))).join('') +
      '</div><div class="row"><button>Zeile übernehmen</button><button class="secondary" type="button" onclick="RP17Import.review()">Zurück</button></div></form>');
  }

  function updateRow(event, key) {
    event.preventDefault();
    const [sheetIndex, rowIndex] = key.split(':').map(Number);
    const sheet = draft.sheets[sheetIndex], prior = draft.corrections.get(key);
    const first = prior?.values ?? sheet.rows[rowIndex];
    const mapping = {...(prior?.mapping ?? sheet.mapping)};
    const row = first.slice();
    const submitted = new FormData(event.currentTarget);
    for (const label of labels) {
      const value = submitted.get(label);
      if (readable(first[mapping[label]]) === value) continue;
      if (mapping[label] === undefined) mapping[label] = row.length;
      row[mapping[label]] = value;
    }
    draft.corrections.set(key, {values: row, mapping});
    draft.choices.delete(key);
    review();
  }

  function placeGames(games, batches) {
    const oldGames = db.games, oldBatches = db.historyImports17;
    db.games = games;
    db.historyImports17 = batches;
    if (save()) return true;
    db.games = oldGames;
    if (oldBatches === undefined) delete db.historyImports17;
    else db.historyImports17 = oldBatches;
    return false;
  }

  function commit() {
    if (!draft || draft.owner !== RP17.uid) return closeModal();
    const rows = buildRows(), selected = rows.filter(row => row.selected);
    const countUpdated = selected.filter(row => row.target).length;
    if (!selected.length || !confirm(selected.length + ' Spiele übernehmen? ' + (rows.length - selected.length) + ' Zeilen werden übersprungen.' +
        (countUpdated ? ' Bei ' + countUpdated + ' vorhandenen Spielen werden die ausgewählten Werte ersetzt.' : ''))) return;
    const batch = {id: id(), name: draft.name, date: new Date().toISOString(), changes: []};
    const games = new Map(db.games.map(item => [item.id, item]));
    for (const row of selected) {
      const gameId = row.target?.id ?? id();
      const prior = games.get(gameId);
      const game = RefProClubs.associate({...prior, ...row.game, id: gameId, historyImport17: batch.id}, central15);
      if (prior?.route17 && (row.game.km != null || row.game.travelTime)) {
        const route = {...prior.route17};
        if (row.game.km != null && RefProData.number(prior.km) !== row.game.km) {
          route.outboundKm = route.inboundKm = null;
          route.totalKm = row.game.km;
        }
        if (row.game.travelTime && row.game.travelTime !== prior.travelTime) {
          route.outboundMinutes = route.inboundMinutes = null;
          route.minutes = RefProData.estimateMinutes({travelTime: row.game.travelTime});
        }
        game.route17 = route;
      }
      if (prior?.excelId && row.game.fee != null) {
        game.excelNet = null;
        game.feeLocked = true;
      }
      if (row.game.km != null) game.routeSource = 'Tabellenimport';
      games.set(gameId, game);
      batch.changes.push({id: gameId, before: prior ? structuredClone(prior) : null, after: structuredClone(game)});
    }
    if (!placeGames([...games.values()], [...(db.historyImports17 ?? []), batch])) return;
    draft = null;
    closeModal();
    render();
    alert(selected.length + ' Spiele übernommen.');
  }

  function undo(batchId) {
    const batch = db.historyImports17?.find(row => row.id === batchId && !row.undone);
    if (!batch) return;
    const games = new Map(db.games.map(row => [row.id, row]));
    const mismatch = batch.changes.some(change => !RefProData.equal(games.get(change.id), change.after));
    if (!confirm('Den Import „' + batch.name + '“ vollständig rückgängig machen?' +
        (mismatch ? ' Betroffene Spiele wurden seit dem Import verändert. Beim Rückgängigmachen werden auch diese späteren Änderungen verworfen.' : ''))) return;
    if (batch.changes.some(change => {
      const other = games.get(change.id)?.historyImport17;
      return other && other !== batchId && db.historyImports17.some(entry => entry.id === other && !entry.undone);
    })) return alert('Ein späterer Import hat diese Spiele geändert. Mache zuerst den neueren Import rückgängig.');
    for (const change of batch.changes) {
      if (change.before) games.set(change.id, change.before);
      else games.delete(change.id);
    }
    if (placeGames([...games.values()], db.historyImports17.map(entry => entry.id === batchId ? {...entry, undone: true, changes: []} : entry))) render();
  }

  function template() {
    const head = labels.map(key => fields[key][0]);
    const example = {date: '15.11.2025', time: '19:30', season: '2025/26', home: 'Beispiel Heim', away: 'Beispiel Gast',
      league: 'Beispiel-Liga', number: '1042', role: 'Hauptschiedsrichter', system: '3', city: 'Musterstadt',
      fee: 100, km: 52.5, cost: 0.30, actualTravel17: 15.75, actualExtra: 5, travelTime: 65, hours: 3,
      score: '3:2', periods: '1:0 · 1:1 · 1:1', notes: 'Beispielzeile ersetzen', status: 'Absolviert'};
    const sections = [
      {name: 'Spiele', head, widths: head.map(() => 110), rows: [labels.map(key => example[key] ?? '')]},
      {name: 'Anleitung', head: ['Hinweise'], widths: [300], rows: [
        ['Ersetze die Beispielzeile durch deine Spiele.'],
        ['Ein Einsatz pro Zeile. Weitere Blätter und Kalenderjahre sind möglich.'],
        ['Beispieldatum 15.11.2025, Uhrzeit 19:30, Ergebnis 3:2.'],
        ['Gib Fahrzeit in Minuten und Gesamtabwesenheit in Stunden an.'],
        ['Lasse unbekannte Angaben leer.']
      ]}
    ];
    download('RefPro-Importvorlage.xlsx', RP17Reports.xlsx({sections}), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }

  return {panel, open, readFile, setSheet, setHeader, setColumn, choose, page, edit, updateRow, review, commit, undo, template};
})();
