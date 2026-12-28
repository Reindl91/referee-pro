globalThis.RP17Import = (() => {
  const {fields, readable} = RefProImport;
  const {kinds, schemas, sheetSetup, plan, totals} = RefProWorkbook;
  const quote = value => esc(JSON.stringify(value));
  const option = (value, label, selected) => '<option value="' + esc(value) + '"' + (selected ? ' selected' : '') + '>' + esc(label) + '</option>';
  const labels = Object.keys(fields).filter(key => !['pairing', 'departure'].includes(key));
  let draft = null;
  let readGeneration = 0;
  let uploadInput = null;

  function panel() {
    const batches = (db.historyImports17 ?? []).filter(batch => !batch.undone);
    const historyOpen = $('#main [data-import-history]')?.open;
    return '<section class="card"><h2>Bisherige Spiele und Ausgaben</h2><div class="row"><button onclick="RP17Import.open()">Bisherige Spiele importieren</button>' +
      (db.games.some(RP17History.isImported) ? '<button class="secondary" onclick="RP17History.open()">Spieldaten vervollständigen</button>' : '') +
      '<button class="secondary" onclick="RP17Import.template()">Excel-Mustervorlage herunterladen</button></div>' +
      (batches.length ? '<details data-import-history' + (historyOpen ? ' open' : '') + '><summary>Importverlauf</summary>' + batches.slice().reverse().map(batch =>
        '<div class="row"><span>' + esc(batch.name) + ' · ' + esc(date(batch.date.slice(0, 10))) + ' · ' + batch.changes.length +
        ' Einträge</span><button class="secondary" onclick="RP17Import.undo(' + quote(batch.id) + ')">Import rückgängig machen</button></div>').join('') +
        '</details>' : '') + '</section>';
  }

  function display(markup) {
    const dialog = $('#modal');
    if (dialog.open) dialog.innerHTML = markup;
    else show(markup);
  }

  function open() {
    if (!RP17Beta.has('excelImport')) return alert('Tabellenimporte sind für dieses Konto deaktiviert.');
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
        sheets: sheets.map(sheet => sheetSetup(sheet))};
      const firstPlan = review();
      const current = draft;
      if (firstPlan?.supportsDeb) RefProOfficial.load().then(() => {
        if (draft === current && RP17.uid === owner && $('#modal').open && $('#modal [data-history-import-review]')) review();
      }).catch(() => {});
    } catch (error) {
      if (generation === readGeneration && message.isConnected) message.textContent = error.message;
    } finally { input.value = ''; }
  }

  const roundImport = number => RefProData.round(number).toLocaleString('de-DE');
  const label = (sheet, key) => schemas[sheet.kind]?.[key]?.[0] ?? ({
    spesenCost: 'Spesen', cleaning: 'Reinigungspauschale', dues: 'Verbandsabgabe', sharpening: 'Schlittschuh schleifen'
  })[key] ?? fields[key]?.[0] ?? key;
  const gameLabel = game => [game.home && game.away ? game.home + ' – ' + game.away : game.home || game.away,
    game.date ? date(game.date) : '', game.time, game.city || game.league || game.number].filter(Boolean).join(' · ');
  const getPlan = () => plan(draft, db, {today:today(),content:central15,officialHistory:RP17History.index()});
  const columnName = column => column < 26 ? String.fromCharCode(65 + column) :
    String.fromCharCode(64 + Math.floor(column / 26)) + String.fromCharCode(65 + column % 26);

  function setSheet(index, enabled) {
    draft.sheets[index].enabled = enabled;
    review();
  }

  function setKind(index, kind) {
    draft.sheets[index] = sheetSetup(draft.sheets[index], kind);
    clearSheetCorrections(index);
    review();
  }

  function setHeader(index, position) {
    const sheet = draft.sheets[index];
    draft.sheets[index] = sheetSetup(sheet, sheet.kind, Number(position));
    clearSheetCorrections(index);
    review();
  }

  function setColumn(index, key, value) {
    const sheet = draft.sheets[index];
    if (value === '') delete sheet.mapping[key];
    else {
      const column = Number(value);
      for (const other of Object.keys(sheet.mapping)) if (sheet.mapping[other] === column) delete sheet.mapping[other];
      sheet.mapping[key] = column;
    }
    if (key === 'pairing') sheet.inferredPairing = false;
    clearSheetCorrections(index);
    review();
  }

  function clearSheetCorrections(index) {
    for (const key of draft.corrections.keys()) if (key.startsWith(index + ':')) draft.corrections.delete(key);
    for (const key of draft.choices.keys()) if (key.replace(/^(?:link|field|official):/, '').startsWith(index + ':')) draft.choices.delete(key);
    draft.page = 0;
  }

  function kindPicker(sheet, index) {
    return '<label>Art des Blatts<select onchange="RP17Import.setKind(' + index + ',this.value)">' +
      Object.entries(kinds).map(([kind, name]) => option(kind, name, sheet.kind === kind)).join('') + '</select></label>';
  }

  function columnPicker(sheet, index, key, candidates = []) {
    const headings = sheet.rows[sheet.headerIndex] ?? [];
    const count = sheet.rows.reduce((max, row) => Math.max(max, row.length), 0);
    const columns = candidates.length ? candidates : Array.from({length: count}, (_, col) => col);
    return '<label>' + esc(label(sheet, key)) + '<select onchange="RP17Import.setColumn(' + index + ',' + quote(key) + ',this.value)">' +
      option('', 'Spalte auswählen', sheet.mapping[key] === undefined) +
      columns.map(col => option(col, columnName(col) + (readable(headings[col]) ? ' · ' + readable(headings[col]).slice(0, 65) : ''),
        sheet.mapping[key] === col)).join('') + '</select></label>';
  }

  function mappingPane(sheet, index) {
    return '<details class="rp17-import-sheet"><summary>' + esc(sheet.name) + ' · ' + (sheet.enabled ? kinds[sheet.kind] : 'Ausgeschlossen') +
      '</summary>' + kindPicker(sheet, index) +
      (schemas[sheet.kind] ? '<label class="rp17-check"><input type="checkbox"' + (sheet.enabled ? ' checked' : '') +
        ' onchange="RP17Import.setSheet(' + index + ',this.checked)"> Blatt einbeziehen</label>' +
        (sheet.enabled ? '<label>Überschriften in Zeile<select onchange="RP17Import.setHeader(' + index + ',this.value)">' +
          option(-1, 'Keine Überschriften', sheet.headerIndex === -1) +
          sheet.rows.slice(0, 50).map((_, row) => option(row, sheet.start + row, row === sheet.headerIndex)).join('') + '</select></label>' +
          '<div class="rp17-fields">' + Object.keys(schemas[sheet.kind]).map(key => columnPicker(sheet, index, key)).join('') + '</div>' : '') : '') +
      '</details>';
  }

  function settings(box) {
    if (!draft || !box.open || box.dataset.rendered) return;
    box.dataset.rendered = 'yes';
    box.querySelector('[data-import-settings]').innerHTML = draft.sheets.map(mappingPane).join('');
  }

  function reviewRow(row) {
    const sheet = draft.sheets[row.sheetIndex];
    const name = row.expense ? row.expense.title : gameLabel(row.game);
    const origin = '<small>' + esc(sheet.name) + ' · Zeile ' + row.line + '</small>';
    let body;
    if (row.problemFields?.length) {
      body = '<p>' + esc(row.problemFields.map(key => label(sheet, key) + ' prüfen').join(' · ')) + '</p>' +
        '<button class="secondary" onclick="RP17Import.edit(' + quote(row.key) + ')">Angaben korrigieren</button>';
    } else if (row.expenseDuplicate) {
      body = '<p>Mögliche doppelte Ausgabe</p>' + decision(row.key, [['skip', 'Überspringen'], ['add', 'Als eigene Ausgabe übernehmen']], row.choice);
    } else if (row.potential) {
      body = '<p>' + (row.duplicateTarget ? 'Dieses Spiel wurde schon einer anderen Zeile zugeordnet.' : 'Mögliches doppeltes Spiel') + '</p>' +
        decision(row.key, [['skip', 'Überspringen'], ...(row.exactDuplicate ? [] : [['add', 'Als separates Spiel anlegen']]), ...row.potential.map(game =>
          ['use:' + game.id, 'Vorhandenes Spiel aktualisieren · ' + gameLabel(game)])], row.choice);
    } else {
      body = '';
      if (row.links) {
        body += '<p>' + (row.links.length ? 'Passenden Einsatz auswählen' : 'Kein passender Einsatz gefunden. Dieser Eintrag bleibt offen.') + '</p>';
        if (row.links.length) body += decision('link:' + row.key, [['', 'Automatisch zuordnen'], ['skip', 'Überspringen'], ...row.links.map(entry =>
          [entry.id, gameLabel(entry.game) || 'Einsatz'])], row.chosen ?? '');
      }
    }
    if (row.historyChoices?.length) body += '<p>Offizielle Begegnung prüfen</p>' +
      decision('official:' + row.key, [['', 'Automatische Auswahl'],['skip','Ohne Zuordnung übernehmen'],...row.historyChoices.map(match=>
        [match.key,RefProOfficial.label(match)])],row.historySelection ?? '', 'Offizielle Begegnung') +
      row.historyChoices.map(match=>'<div class="rp17-club-title">' +
        RefProClubs.title(match,central15,'import') + '</div>').join('');
    for (const conflict of row.conflicts ?? []) {
        const key = 'field:' + row.key + ':' + conflict.key;
        const showValue = value => conflict.key === 'result15' ? [value.hs + ':' + value.as,value.finish].filter(Boolean).join(' · ') :
          typeof value === 'object' ? RefProAddress.format(value) : String(value);
        body += '<label>' + esc(label(sheet, conflict.key)) + '<select onchange="RP17Import.choose(' + quote(key) + ',this.value)">' +
          option('keep', 'Vorhandenen Wert behalten · ' + showValue(conflict.current), conflict.choice === 'keep') +
          option('replace', 'Wert aus Tabelle verwenden · ' + showValue(conflict.incoming), conflict.choice === 'replace') + '</select></label>';
    }
    const caption = row.game?.home || row.game?.away ? RefProClubs.title(row.game, central15, 'import') : esc(name || 'Eintrag');
    return '<article class="rp17-import-review">' + origin + '<h3 class="rp17-club-title">' + caption + '</h3>' + body + '</article>';
  }

  function decision(key, options, chosen, title = 'Übernahme') {
    return '<label>' + esc(title) + '<select onchange="RP17Import.choose(' + quote(key) + ',this.value)">' +
      options.map(([value, name]) => option(value, name, value === chosen)).join('') + '</select></label>';
  }

  function review() {
    if (!draft || draft.owner !== RP17.uid) return closeModal();
    const settingsOpen = $('#modal [data-import-advanced]')?.open ?? false;
    const reviewOpen = $('#modal [data-import-review]')?.open ?? draft.reviewOpen ?? false;
    const result = getPlan();
    const sum = totals(result, db.profile.cost);
    const newGames = result.games.filter(entry => !entry.before).length;
    const updates = result.games.length - newGames;
    const pageSize = 12, pages = Math.max(1, Math.ceil(result.review.length / pageSize));
    draft.page = Math.min(draft.page, pages - 1);
    const undatedExpenses = result.expenses.filter(row => !row.expense.date).length;
    const footnotes = [
      result.counts.duplicates ? result.counts.duplicates + ' mögliche Dubletten erkannt.' : '',
      result.counts.costOverlaps ? result.counts.costOverlaps + ' Kostenpositionen nur einmal berücksichtigt.' : '',
      sum.partial ? 'Die Beträge sind Teilsummen der erkannten Werte.' : '',
      undatedExpenses ? undatedExpenses + ' Ausgaben werden der Saison ohne genaues Buchungsdatum zugeordnet.' : ''
    ].filter(Boolean);
    const focus = result.columnIssues.map(issue => {
      const sheet = draft.sheets[issue.sheetIndex];
      return '<div class="rp17-import-review"><strong>' + esc(sheet.name) + '</strong>' +
        (issue.field === 'kind' ? kindPicker(sheet, issue.sheetIndex) :
          columnPicker(sheet, issue.sheetIndex, issue.field, issue.candidates)) + '</div>';
    }).join('');
    const metric = (name, value) => '<div><dt>' + name + '</dt><dd>' + esc(value) + '</dd></div>';
    const next = newGames || updates || result.expenses.length;
    const assigned = result.games.filter(entry=>entry.game.historyOfficial17 && !entry.before?.historyOfficial17).length;
    display('<h2 data-history-import-review>Tabellenimport prüfen</h2><p class="muted rp17-import-name">' + esc(draft.name) + '</p>' +
      '<dl class="rp17-import-summary">' + [
        metric('Neue Spiele', newGames), metric('Einnahmen', money(RefProData.round(sum.income))),
        metric('Kilometer', roundImport(sum.km) + ' km'), metric('Fahrtkosten', money(RefProData.round(sum.travel))),
        metric('Weitere Ausgaben', money(RefProData.round(sum.other))), metric('Überschuss', money(RefProData.round(sum.net)))
      ].join('') + '</dl><p role="status">' + [updates ? updates + ' vorhandene Spiele werden aktualisiert.' : '',
        result.expenses.length ? result.expenses.length + ' Buchungen werden als berufliche Ausgaben gespeichert.' : '',
        assigned ? assigned + ' Spiele werden mit offiziellen Spieldaten ergänzt.' : '',
        ...footnotes, !next ? 'Es sind noch keine Einträge zur Übernahme bereit.' : ''].filter(Boolean).join(' ') + '</p>' +
      (focus || result.review.length ? '<details data-import-review' + (reviewOpen ? ' open' : '') +
        '><summary>' + (result.columnIssues.length + result.review.length) + ' Zuordnungen oder Einträge prüfen</summary>' + focus +
        result.review.slice(draft.page * pageSize, (draft.page + 1) * pageSize).map(reviewRow).join('') +
        (pages > 1 ? '<div class="row"><button class="secondary" onclick="RP17Import.page(-1)"' + (!draft.page ? ' disabled' : '') +
          '>Zurück</button><span>Seite ' + (draft.page + 1) + ' von ' + pages + '</span><button class="secondary" onclick="RP17Import.page(1)"' +
          (draft.page + 1 === pages ? ' disabled' : '') + '>Weiter</button></div>' : '') + '</details>' : '') +
      '<details data-import-advanced ontoggle="RP17Import.settings(this)"' + (settingsOpen ? ' open' : '') +
      '><summary>Erweiterte Einstellungen</summary><div data-import-settings></div></details>' +
      '<div class="row"><button onclick="RP17Import.commit()"' + (!next ? ' disabled' : '') + '>Import bestätigen</button>' +
      '<button class="secondary" onclick="closeModal()">Abbrechen</button></div>');
    if (settingsOpen) settings($('#modal [data-import-advanced]'));
    return result;
  }

  function choose(key, value) {
    if (value) draft.choices.set(key, value);
    else draft.choices.delete(key);
    review();
  }

  function page(direction) { draft.page = Math.max(0, draft.page + direction); review(); }

  function edit(key) {
    const row = getPlan().review.find(item => item.key === key);
    if (!row?.problemFields.length) return;
    draft.reviewOpen = true;
    const [sheetIndex, rowIndex] = key.split(':').map(Number);
    const sheet = draft.sheets[sheetIndex], correction = draft.corrections.get(key);
    const values = correction?.values ?? sheet.rows[rowIndex];
    const mapping = correction?.mapping ?? sheet.mapping;
    display('<h2>Angaben korrigieren</h2><p>' + esc(sheet.name) + ' · Zeile ' + (sheet.start + rowIndex) + '</p>' +
      '<form autocomplete="off" onsubmit="RP17Import.updateRow(event,' + quote(key) + ')"><div class="rp17-fields">' +
      [...new Set(row.problemFields)].map(fieldKey => field(esc(label(sheet, fieldKey)), fieldKey, readable(values[mapping[fieldKey]]))).join('') +
      '</div><div class="row"><button>Angaben übernehmen</button><button class="secondary" type="button" onclick="RP17Import.review()">Zurück</button></div></form>');
  }

  function updateRow(event, key) {
    event.preventDefault();
    const [sheetIndex, rowIndex] = key.split(':').map(Number);
    const sheet = draft.sheets[sheetIndex], prior = draft.corrections.get(key);
    const first = prior?.values ?? sheet.rows[rowIndex];
    const mapping = {...(prior?.mapping ?? sheet.mapping)};
    const row = first.slice();
    for (const [label, value] of new FormData(event.currentTarget)) {
      if (readable(first[mapping[label]]) === value) continue;
      if (mapping[label] === undefined) mapping[label] = row.length;
      row[mapping[label]] = value;
    }
    draft.corrections.set(key, {values: row, mapping});
    draft.choices.delete(key);
    review();
  }

  function saveBatch(games, expenses, batches) {
    const {games: oldGames, expenses: oldExpenses, historyImports17: oldBatches} = db;
    db.games = [...games.values()];
    db.expenses = [...expenses.values()];
    db.historyImports17 = batches;
    if (save()) return true;
    db.games = oldGames;
    if (oldExpenses === undefined) delete db.expenses;
    else db.expenses = oldExpenses;
    if (oldBatches === undefined) delete db.historyImports17;
    else db.historyImports17 = oldBatches;
    return false;
  }

  function importedGame(entry, batchId) {
    const prior = entry.before;
    const game = RefProClubs.associate({...entry.game, id: prior?.id ?? id(), historyImport17: batchId}, central15);
    for (const key of ['statisticsHomeClub17','statisticsAwayClub17']) {
      if (prior && Object.hasOwn(prior,key)) game[key] = prior[key];
    }
    if (!entry.calculatedFee && game.fee != null && (!prior || prior.fee !== game.fee)) {
      game.feeConfirmed = game.feeLocked = true;
      game.feeSource = 'Tabellenimport · erfasstes Honorar';
      if (prior?.excelId) game.excelNet = null;
    }
    if (game.km != null && RefProData.number(prior?.km) !== RefProData.number(game.km)) {
      game.routeSource = 'Tabellenimport';
      if (prior?.route17) game.route17 = {...prior.route17, outboundKm: null, inboundKm: null, totalKm: game.km};
    }
    if (prior?.route17 && game.travelTime && game.travelTime !== prior.travelTime) {
      game.route17 = {...(game.route17 ?? prior.route17), outboundMinutes: null, inboundMinutes: null,
        minutes: RefProData.estimateMinutes({travelTime: game.travelTime})};
    }
    return game;
  }

  function commit() {
    if (!RP17Beta.has('excelImport')) return alert('Tabellenimporte sind für dieses Konto deaktiviert.');
    if (!draft || draft.owner !== RP17.uid) return closeModal();
    const result = getPlan();
    if (!result.games.length && !result.expenses.length) return;
    const batch = {id: id(), name: draft.name, date: new Date().toISOString(), changes: []};
    const games = new Map(db.games.map(item => [item.id, item]));
    const expenses = new Map((db.expenses ?? []).map(item => [item.id, item]));
    for (const entry of result.games) {
      const game = importedGame(entry, batch.id);
      games.set(game.id, game);
      batch.changes.push({id: game.id, before: entry.before ? structuredClone(entry.before) : null, after: structuredClone(game)});
    }
    for (const row of result.expenses) {
      const expense = {...row.expense, id: id(), historyImport17: batch.id};
      expenses.set(expense.id, expense);
      batch.changes.push({id: expense.id, kind: 'expense', before: null, after: structuredClone(expense)});
    }
    if (!saveBatch(games, expenses, [...(db.historyImports17 ?? []), batch])) return;
    draft = null;
    closeModal();
    render();
    alert(batch.changes.length + ' Einträge übernommen.');
    RP17History.resume();
  }

  function undo(batchId) {
    const batch = db.historyImports17?.find(row => row.id === batchId && !row.undone);
    if (!batch) return;
    const games = new Map(db.games.map(row => [row.id, row]));
    const expenses = new Map((db.expenses ?? []).map(row => [row.id, row]));
    const collection = change => change.kind === 'expense' ? expenses : games;
    if (batch.changes.some(change => {
      const other = collection(change).get(change.id)?.historyImport17;
      return other && other !== batchId && db.historyImports17.some(entry => entry.id === other && !entry.undone);
    })) return alert('Ein späterer Import hat diese Einträge geändert. Mache zuerst den neueren Import rückgängig.');
    const mismatch = batch.changes.some(change => !RefProData.equal(collection(change).get(change.id), change.after));
    if (!confirm('Den Import „' + batch.name + '“ vollständig rückgängig machen?' +
        (mismatch ? ' Betroffene Einträge wurden seit dem Import verändert. Beim Rückgängigmachen werden auch diese späteren Änderungen verworfen.' : ''))) return;
    for (const change of batch.changes) {
      if (change.before) collection(change).set(change.id, change.before);
      else collection(change).delete(change.id);
    }
    if (saveBatch(games, expenses, db.historyImports17.map(entry => entry.id === batchId ? {...entry, undone: true, changes: []} : entry))) render();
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

  return {panel, open, readFile, setSheet, setKind, setHeader, setColumn, settings, choose, page, edit, updateRow, review, commit, undo, template};
})();
