const RP17Reports = (() => {
  const values = () => db.expenses || [];
  const picker = {period: 'season', year: +today().slice(0, 4), month: today().slice(0, 7), planning: false};
  const realDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !Number.isNaN(Date.parse(value));
  const gameRows = (filter, planning = false) => db.games.filter(game => realDate(game.date) && active14(game) &&
    (planning ? ['done', 'future'].includes(state12(game)) : state12(game) === 'done') && filter(game))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || ''))
    .map(game => RefProData.gameFinance(game, db.profile.cost));
  const yearOptions = () => [...new Set([+today().slice(0, 4), ...[...db.games, ...values()].filter(item => realDate(item.date))
    .map(item => +item.date.slice(0, 4))])].sort((a, b) => b - a);
  const number = value => value == null ? '—' : Number(value).toLocaleString('de-DE', {maximumFractionDigits: 2});
  const euro = value => value == null ? '—' : money(value);
  const place = game => gameCity(game) || game.venue || game.address || '';
  const pairing = game => [game.home, game.away].filter(Boolean).join(' – ');
  const yearMatch = (value, year) => realDate(value) && value.startsWith(String(year) + '-');
  const caution = 'Zur Vorbereitung der Steuererklärung. Der Bericht ersetzt keine amtliche EÜR. Das Spieldatum gilt als Einnahmedatum.';

  function periodData() {
    const filter = item => picker.period === 'season' ? item.season === season :
      picker.period === 'year' ? yearMatch(item.date, picker.year) : realDate(item.date) && item.date.startsWith(picker.month);
    return {rows: gameRows(filter, picker.planning), expenses: values().filter(filter)};
  }
  function incomplete(summary) {
    return [
      summary.missingGross && summary.missingGross + ' Honorare fehlen',
      summary.missingTravel && summary.missingTravel + ' Strecken fehlen',
      summary.missingHours && summary.missingHours + ' Gesamtabwesenheiten fehlen',
      summary.missingMinutes && summary.missingMinutes + ' Fahrzeiten fehlen'
    ].filter(Boolean).join(' · ');
  }
  function monthly(rows,expenses) {
    const months=new Map();
    function entry(date){
      const key=date?.slice(0,7);
      if(!/^\d{4}-\d{2}$/.test(key))return;
      if(!months.has(key))months.set(key,{rows:[],expenses:[]});
      return months.get(key);
    }
    for(const row of rows)entry(row.game.date)?.rows.push(row);
    for(const expense of expenses)entry(expense.date)?.expenses.push(expense);
    if(!months.size)return '';
    return '<h2>Monatliche Übersicht</h2><div class="months19">'+[...months.keys()].sort().reverse().map((key,i)=>{
      const item=months.get(key),s=RefProData.summarize(item.rows,item.expenses);
      const month=new Intl.DateTimeFormat('de-DE',{month:'long',year:'numeric'}).format(new Date(key+'-01T12:00:00'));
      return `<details ${i===0?'open':''}><summary>${esc(month)} · ${s.count} Einsätze</summary>
        <p class="muted">${picker.planning?'Inklusive Planung':'Ist-Werte'}${incomplete(s)?' · Teilsummen':''}</p>
        ${[['Honorare',s.gross],['Erstattungen',s.reimbursement],['Fahrtkosten',s.travel],['Ausgaben',s.other],['Überschuss',s.net]].map(([label,v])=>'<div class="row spread"><span>'+label+'</span><b>'+euro(v)+'</b></div>').join('')}</details>`;
    }).join('')+'</div>';
  }
  function financePanel() {
    const {rows, expenses} = periodData();
    const s = RefProData.summarize(rows, expenses);
    const periods = [['season', 'Saison'], ['month', 'Monat'], ['year', 'Kalenderjahr']];
    const seasons = [...new Set([season, db.profile.season, ...[...db.games, ...values()].map(item => item.season).filter(Boolean)])].sort().reverse();
    const opts = (list, selected) => list.map(([value, name]) =>
      '<option value="' + esc(value) + '"' + (String(value) === String(selected) ? ' selected' : '') + '>' + esc(name) + '</option>').join('');
    return '<section class="card"><h2>Einnahmen und persönliche Kosten</h2><div class="rp17-fields"><label>Zeitraum<select onchange="RP17Reports.setPeriod(\'period\',this.value)">' +
      opts(periods, picker.period) + '</select></label>' +
      (picker.period === 'season' ? '<label>Saison<select onchange="RP17Reports.setPeriod(\'season\',this.value)">' +
        opts(seasons.map(value => [value, value]), season) + '</select></label>' :
        picker.period === 'year' ? '<label>Kalenderjahr<select onchange="RP17Reports.setPeriod(\'year\',this.value)">' +
          opts(yearOptions().map(value => [value, value]), picker.year) + '</select></label>' :
          field('Monat', 'periodMonth', picker.month, 'month', 'onchange="RP17Reports.setPeriod(\'month\',this.value)"')) +
      '</div><label class="rp17-check"><input type="checkbox"' + (picker.planning ? ' checked' : '') +
      ' onchange="RP17Reports.setPeriod(\'planning\',this.checked)"> Geplante Einsätze einbeziehen</label>' +
      '<div class="grid rp17-kpis">' + metric('Einsätze', s.count) + metric('Bruttoeinnahmen', euro(s.gross)) +
      metric('Kilometer', number(s.km) + ' km') + metric('Fahrzeit', number(s.minutes) + ' min') +
      metric('Persönliche Fahrtkosten', euro(s.travel)) + metric('Weitere Ausgaben', euro(s.other)) +
      (s.reimbursement ? metric('Erhaltene Fahrtkostenerstattungen', euro(s.reimbursement)) : '') +
      metric('Überschuss vor Steuern', euro(s.net)) + metric('Ø Honorar je Einsatz', euro(s.average)) +
      metric('Effektiver Stundenverdienst', s.hourly === null ? '—' : euro(s.hourly) + '/h') +
      '</div><p class="muted">Für den Stundenverdienst zählt die gesamte Abwesenheit einschließlich Fahrt. ' +
      (incomplete(s) ? '<br>Teilsummen · ' + esc(incomplete(s)) + '.' : '') + '</p>' + monthly(rows,expenses) + financeTable(rows) + '</section>';
  }

  function table(headers, rows, className = '') {
    return '<div class="stat-table ' + className + '"><table><thead><tr>' + headers.map(head => '<th scope="col">' + esc(head) + '</th>').join('') +
      '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map(value => '<td>' + esc(value ?? '—') + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
  }

  function financeTable(rows) {
    if (!rows.length) return '<p class="muted">Keine Einsätze in diesem Zeitraum.</p>';
    return '<details><summary>Einzelaufstellung</summary>' + table(['Spieldatum', 'Spiel', 'Ort', 'Honorar', 'km', 'Fahrt min',
      'Fahrtkosten', 'Weitere Kosten', 'Überschuss', 'Verdienst/h'], rows.map(row => [
      date(row.game.date), pairing(row.game), place(row.game), euro(row.gross), number(row.km), number(row.minutes),
      euro(row.travel), euro(row.other), euro(row.net), euro(row.hourly)
    ])) + '</details>';
  }

  function setPeriod(key, value) {
    if (key === 'season') season = value;
    else if (key === 'year') picker.year = +value;
    else if (key === 'month' && !/^\d{4}-\d{2}$/.test(value)) return;
    else picker[key] = value;
    (db.ui17 ??= {}).finances = {...picker};
    db.ui17.viewSeason = season;
    save();
    render();
  }

  let selectedTaxYear = +today().slice(0, 4);
  function taxPanel() {
    selectedTaxYear = Number(db.ui17?.taxYear ?? selectedTaxYear);
    const years = [...new Set([...yearOptions(), selectedTaxYear])].sort((a, b) => b - a);
    return '<section class="card rp17-tax"><h2>Steuerbericht</h2><p>' + caution + '</p><label>Kalenderjahr<select id="rp17-tax-year" onchange="RP17Reports.taxYear(this.value)">' +
      years.map(year => '<option' + (year === selectedTaxYear ? ' selected' : '') + '>' + year + '</option>').join('') +
      '</select></label><div class="row"><button onclick="RP17Reports.exportReport(\'pdf\',this)">PDF speichern</button>' +
      '<button class="secondary" onclick="RP17Reports.exportReport(\'xlsx\',this)">Excel exportieren</button>' +
      '<button class="secondary" onclick="RP17Reports.previewReport()">Druckansicht</button></div><p class="muted" id="rp17-tax-status" role="status"></p></section>';
  }

  function taxYear(value) {
    selectedTaxYear = +value;
    (db.ui17 ??= {}).taxYear = +value;
    save();
  }

  function report(year) {
    const rows = gameRows(item => yearMatch(item.date, year));
    const expenses = values().filter(item => yearMatch(item.date, year)).sort((a, b) => a.date.localeCompare(b.date));
    const undated = values().filter(item => !realDate(item.date) &&
      (String(item.season || '').startsWith(year + '/') || String(item.season || '').startsWith((year - 1) + '/')));
    const summary = RefProData.summarize(rows, expenses);
    const monthly = Array.from({length: 12}, (_, index) => {
      const prefix = year + '-' + String(index + 1).padStart(2, '0');
      return {month: new Date(year, index, 15).toLocaleDateString('de-DE', {month: 'long'}),
        ...RefProData.summarize(rows.filter(row => row.game.date.startsWith(prefix)), expenses.filter(row => row.date.startsWith(prefix)))};
    });
    const receipts = [
      ...expenses.filter(expense => expense.attachment).map(expense => [expense.date, 'Ausgabenbeleg', expense.title, expense.attachment]),
      ...db.receipts.filter(receipt => yearMatch(receipt.g?.date, year)).map(receipt =>
        [receipt.g.date, 'Abrechnung', pairing(receipt.g), receiptFilename(receipt)]),
      ...rows.flatMap(({game}) => (game.documents15 || []).map(doc => [game.date, doc.category || 'Spieldokument', pairing(game), doc.name]))
    ].sort((a, b) => a[0].localeCompare(b[0]));
    const expensesTotal = RefProData.round(summary.travel + summary.other);
    const personal = [
      ['Name', RefProData.billingName(db.profile)], ['Anschrift', [db.profile.street, db.profile.city, db.profile.country].filter(Boolean).join(', ')],
      ['Steuer-Nr. / USt-ID', db.profile.taxId], ['Verband', db.profile.association]
    ];
    const sections = [
      {name: 'Übersicht', head: ['Kennzahl', 'Wert'], rows: [
        ['Kalenderjahr', String(year)], ...personal, ['Einsätze', summary.count], ['Bruttoeinnahmen (€)', summary.gross],
        ['Gefahrene Kilometer', summary.km], ['Fahrzeit (Min.)', summary.minutes], ['Persönliche Fahrtkosten (€)', summary.travel],
        ...(summary.reimbursement ? [['Separat erhaltene Fahrtkostenerstattungen (€)',summary.reimbursement]] : []),
        ['Weitere berufliche Ausgaben (€)', summary.other], ['Gesamtausgaben (€)', expensesTotal], ['Überschuss vor Steuern (€)', summary.net],
        ['Standard-Kilometersatz (€/km)', RefProData.number(db.profile.cost) ?? 0.30],
        ['Hinweis', caution], ...(incomplete(summary) ? [['Teilsummen', incomplete(summary)]] : [])
      ], widths: [210, 550]},
      {name: 'Einsätze', head: ['Spieldatum', 'Spiel', 'Spielort', 'Honorar €', 'km', '€/km', 'Fahrtkosten €', 'Weitere Kosten €', 'Überschuss €',
        'Spielklasse', 'Wettbewerbsphase'],
        widths: [68, 153, 125, 68, 50, 50, 74, 90, 82, 140, 112],
        rows: rows.map(row => [row.game.date, pairing(row.game), place(row.game), row.gross, row.km, row.rate, row.travel, row.other, row.net,
          RefProFees.context(row.game)?.competition || RefProFees.competitionFields(row.game).league, RefProFees.competitionFields(row.game).phase])},
      {name: 'Monate', head: ['Monat', 'Einsätze', 'Brutto €', 'km', 'Fahrt min', 'Fahrtkosten €', 'Weitere Kosten €', 'Gesamtausgaben €', 'Überschuss €'],
        widths: [108, 65, 75, 58, 65, 90, 94, 103, 102],
        rows: monthly.map(row => [row.month, row.count, row.gross, row.km, row.minutes, row.travel, row.other,
          RefProData.round(row.travel + row.other), row.net])},
      {name: 'Fahrtennachweis', head: ['Spieldatum', 'Start', 'Ziel', 'Hin km', 'Zurück km', 'Gesamt km', 'Hin min', 'Zurück min', 'Gesamt min', 'Quelle'],
        widths: [66, 112, 121, 55, 55, 62, 50, 60, 67, 112], rows: rows.map(({game, km, minutes}) => [
          game.date, game.departure || '', game.route17?.destination || game.address || game.calendarLocation || place(game),
          game.route17?.outboundKm, game.route17?.inboundKm, km, game.route17?.outboundMinutes, game.route17?.inboundMinutes,
          minutes, game.routeSource || 'Manuell / Altbestand'])},
      {name: 'Weitere Ausgaben', head: ['Datum', 'Kategorie', 'Bezeichnung', 'Betrag €', 'Beleg', 'Bemerkung'],
        widths: [74, 122, 160, 76, 158, 170],
        rows: [...expenses.map(item => [item.date, item.category, item.title, RefProData.number(item.amount), item.attachment, item.note]),
          ...undated.map(item => [item.dateNote || 'Ohne Datum', item.category, item.title, RefProData.number(item.amount), item.attachment,
            'Nicht der Jahressumme zugerechnet. ' + (item.note || '')])]},
      {name: 'Belegübersicht', head: ['Datum', 'Art', 'Einsatz oder Ausgabe', 'Datei'], widths: [80, 145, 245, 290], rows: receipts}
    ];
    return {year, sections};
  }

  function previewReport() {
    const data = report(selectedTaxYear);
    show('<div class="paper rp17-print"><h2>RefPro · Steuerbericht ' + data.year + '</h2>' +
      data.sections.map(section => '<section><h3>' + esc(section.name) + '</h3>' +
        table(section.head, section.rows.map(row => row.map(value => typeof value === 'number' ? number(value) : value))) + '</section>').join('') +
      '</div><div class="row rp17-no-print"><button onclick="window.print()">Drucken</button><button class="secondary" onclick="closeModal()">Schließen</button></div>');
  }

  const xml = value => String(value ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/[<>&"']/g,
    char => ({'<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;'}[char]));
  const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const spreadsheetNS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const relationshipNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageNS = 'http://schemas.openxmlformats.org/package/2006/relationships';

  function excelColumn(index) {
    let name = '';
    for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
      name = String.fromCharCode(65 + (value - 1) % 26) + name;
    }
    return name;
  }

  function xlsx(reportData) {
    const files = {};
    const add = (path, text) => { files[path] = fflate.strToU8(declaration + text); };
    const relationships = (targets, ns = relationshipNS) => '<Relationships xmlns="' + packageNS + '">' +
      targets.map(([type, target], index) => '<Relationship Id="rId' + (index + 1) + '" Type="' + ns + '/' + type + '" Target="' + target + '"/>').join('') +
      '</Relationships>';
    const list = reportData.sections.map((_, index) => 'worksheets/sheet' + (index + 1) + '.xml');
    add('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      list.map(path => '<Override PartName="/xl/' + path + '" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>');
    add('_rels/.rels', relationships([['officeDocument', 'xl/workbook.xml']]));
    add('xl/_rels/workbook.xml.rels', relationships(list.map(path => ['worksheet', path])));
    add('xl/workbook.xml', '<workbook xmlns="' + spreadsheetNS + '" xmlns:r="' + relationshipNS + '"><bookViews><workbookView/></bookViews><sheets>' +
      reportData.sections.map(({name}, index) => '<sheet name="' + xml(name) + '" sheetId="' + (index + 1) + '" r:id="rId' + (index + 1) + '"/>').join('') +
      '</sheets></workbook>');
    for (const [index, section] of reportData.sections.entries()) {
      add('xl/' + list[index], '<worksheet xmlns="' + spreadsheetNS + '"><sheetViews><sheetView workbookViewId="0">' +
        '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' +
        section.widths.map((width, column) => '<col min="' + (column + 1) + '" max="' + (column + 1) +
          '" width="' + Math.max(12, Math.min(75, Math.round(width / 5))) + '" customWidth="1"/>').join('') +
        '</cols><sheetData>' + [section.head, ...section.rows].map((row, rowIndex) => '<row r="' + (rowIndex + 1) + '">' +
          row.map((value, column) => {
            if (value === undefined || value === null) return '';
            const cell = '<c r="' + excelColumn(column) + (rowIndex + 1) + '"';
            return typeof value === 'number' && Number.isFinite(value) ? cell + '><v>' + value + '</v></c>' :
              cell + ' t="inlineStr"><is><t xml:space="preserve">' + xml(value) + '</t></is></c>';
          }).join('') + '</row>').join('') + '</sheetData></worksheet>');
    }
    return fflate.zipSync(files);
  }

  async function pdf(reportData) {
    const {PDFDocument, StandardFonts, rgb} = PDFLib;
    const doc = await PDFDocument.create();
    doc.setTitle('RefPro Steuerbericht ' + reportData.year);
    doc.setCreator('RefPro');
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const ink = rgb(0.13, 0.13, 0.15), muted = rgb(0.35, 0.35, 0.38), gold = rgb(0.85, 0.68, 0.24);
    const pale = rgb(0.96, 0.95, 0.93), white = rgb(1, 1, 1);
    let page, y;
    const safeText = raw => [...String(raw ?? '—')].map(char => {
      try { font.encodeText(char); return char; } catch { return char === '\n' ? ' ' : '?'; }
    }).join('');
    function wrap(raw, width, size, face) {
      const lines = [];
      let line = '';
      for (const word of safeText(raw).replace(/\s+/g, ' ').split(' ')) {
        const next = line ? line + ' ' + word : word;
        if (face.widthOfTextAtSize(next, size) <= width) { line = next; continue; }
        if (line) lines.push(line);
        line = '';
        for (const char of word) {
          if (face.widthOfTextAtSize(line + char, size) > width && line) { lines.push(line); line = ''; }
          line += char;
        }
      }
      return [...lines, line];
    }
    function newPage(name) {
      page = doc.addPage([842, 595]);
      page.drawRectangle({x: 0, y: 529, width: 842, height: 66, color: ink});
      page.drawRectangle({x: 0, y: 525, width: 842, height: 4, color: gold});
      page.drawText('RefPro · Steuerbericht ' + reportData.year, {x: 40, y: 547, size: 23, font: bold, color: white});
      page.drawText(name, {x: 40, y: 495, size: 15, font: bold, color: ink});
      page.drawText('Seite ' + doc.getPageCount(), {x: 744, y: 25, size: 9, font, color: muted});
      y = 474;
    }
    function drawRow(section, values, header = false, shaded = false) {
      const face = header ? bold : font;
      const lines = section.widths.map((width, index) => {
        const value = values[index];
        const euroValue = section.head[index].includes('€') || (section.name === 'Übersicht' && /€/.test(values[0]));
        const label = typeof value !== 'number' ? value : euroValue ?
          value.toLocaleString('de-DE', {minimumFractionDigits: 2, maximumFractionDigits: 2}) : number(value);
        return wrap(label, width - 10, 9, face);
      });
      const count = Math.max(...lines.map(cell => cell.length));
      for (let offset = 0; offset < count;) {
        if (!header && y < 72) {
          newPage(section.name + ' · Fortsetzung');
          drawRow(section, section.head, true);
        }
        const visible = Math.min(count - offset, Math.max(1, Math.floor((y - 54) / 12)));
        const height = 8 + visible * 12;
        let x = 40;
        if (header || shaded) page.drawRectangle({x, y: y - height, width: 760, height, color: header ? gold : pale});
        for (const [index, cell] of lines.entries()) {
          for (const [lineIndex, text] of cell.slice(offset, offset + visible).entries()) {
            page.drawText(text, {x: x + 5, y: y - 13 - lineIndex * 12, size: 9, font: face, color: ink});
          }
          x += section.widths[index];
        }
        y -= height;
        offset += visible;
      }
    }
    for (const section of reportData.sections) {
      newPage(section.name);
      drawRow(section, section.head, true);
      if (!section.rows.length) page.drawText('Keine Einträge.', {x: 45, y: y - 19, size: 10, font, color: muted});
      for (const [index, row] of section.rows.entries()) drawRow(section, row, false, index % 2 === 0);
    }
    return doc.save();
  }

  async function exportReport(format, button) {
    if (button) button.disabled = true;
    const status = $('#rp17-tax-status');
    try {
      const data = report(selectedTaxYear);
      const contents = format === 'pdf' ? await pdf(data) : xlsx(data);
      download('RefPro-Steuerbericht-' + data.year + '.' + format, contents, format === 'pdf' ?
        'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      if (status) status.textContent = 'Bericht erstellt.';
    } catch (error) {
      if (status) status.textContent = 'Der Bericht konnte nicht erstellt werden. ' + error.message;
    } finally { if (button) button.disabled = false; }
  }

  function preferences() {
    if (db.ui17?.finances) Object.assign(picker, db.ui17.finances);
  }

  function perGame(game) {
    const row = RefProData.gameFinance(game, db.profile.cost);
    return '<p class="muted">Hin- und Rückfahrt ' + number(row.km) + ' km · Fahrtzeit ' + number(row.minutes) + ' min · ' +
      (row.recordedTravel === null ? 'Kalkulierte Fahrtkosten ' : 'Erfasste Fahrtkosten ') + euro(row.travel) +
      (row.recordedTravel !== null && row.calculatedTravel !== null ? ' · kalkulierter Vergleich ' + euro(row.calculatedTravel) : '') +
      ' · Honorar nach Fahrtkosten ' + euro(row.afterTravel) + (row.reimbursement === null ? '' : ' · erhaltene Erstattung ' + euro(row.reimbursement)) +
      ' · weitere Ausgaben ' + euro(row.other) + ' · Überschuss ' + euro(row.net) +
      (row.hourly !== null ? ' · ' + euro(row.hourly) + '/h' : '') + '</p>' +
      (game.trip17NeedsReview ? '<p>Bitte bestätige die Strecke für deine neue Startadresse.</p>' : '');
  }

  return {financePanel, taxPanel, taxYear, exportReport, previewReport, preferences, setPeriod, perGame, report, xlsx, pdf};
})();
