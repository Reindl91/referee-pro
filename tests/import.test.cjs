const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const XLSX = require('../assets/vendor/xlsx.js');
require('../assets/data17.js');
require('../assets/address17.js');
require('../assets/clubs17-data.js');
require('../assets/logo-data17.js');
require('../assets/deb-logo-sources17.js');
require('../assets/clubs17.js');
require('../assets/fees17.js');
require('../assets/schedule-data17.js');
require('../assets/import-core17.js');
require('../assets/import-workbook17.js');

const demoLogo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const content = {...require('../data/content.json')};
const codec = fs.readFileSync(require.resolve('../assets/import-worker17.js'), 'utf8');
const read = (extension, bytes) => {
  let answer;
  const self = {postMessage: value => { answer = value; }};
  const context = vm.createContext({self, TextDecoder, importScripts: () => { context.XLSX = XLSX; }});
  vm.runInContext(codec, context);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  self.onmessage({data: {extension, buffer}});
  return structuredClone(answer);
};

test('imports DEL2 workbook games by role and preserves supplied or previously recorded amounts',()=>{
  const rows=[
    ['Datum','Liga','Spielnummer','Heim','Gast','Funktion','Honorar','Gefahrene Kilometer','Spielbericht-Link'],
    ['01.11.2026','DEL-2','D01','Landshut','Kaufbeuren','LSR','',50,'https://examples.invalid/report/d01'],
    ['02.11.2026','DEL2','D02','Rosenheim','Regensburg','HSR',490,65,''],
    ['03.11.2026','DEL2','D03','Bad Nauheim','Rosenheim','HSR','',35,'']
  ];
  const book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),'Spiele');
  const sheets=read('xlsx',Buffer.from(XLSX.write(book,{type:'buffer',bookType:'xlsx'}))).sheets;
  const record={id:'old',date:'2026-11-03',league:'DEL2',home:'Bad Nauheim',away:'Rosenheim',number:'D03',
    role:'Hauptschiedsrichter',status:'Absolviert',fee:475,feeConfirmed:true,km:35};
  const draft={sheets:sheets.map(sheet=>RefProWorkbook.sheetSetup(sheet)),choices:new Map([['0:3','use:old']]),corrections:new Map()};
  const plan=RefProWorkbook.plan(draft,{games:[record],profile:{cost:.30}},{today:'2026-12-28',content});
  const byNumber=new Map(plan.games.map(entry=>[entry.game.number,entry]));
  const first=byNumber.get('D01');
  assert.equal(first.game.league,'DEL2');
  assert.equal(first.game.fee,328);
  assert.equal(first.calculatedFee,true);
  assert.equal(first.game.result15.source,'https://examples.invalid/report/d01');
  assert.equal(first.game.officialImportLink17,undefined);
  assert.equal(RefProData.gameFinance(first.game,.30).travel,15);
  assert.equal(byNumber.get('D02').game.fee,490);
  assert.equal(byNumber.get('D02').game.feeConfirmed,true);
  assert.equal(byNumber.get('D03')?.game.fee??record.fee,475);
  assert.equal(plan.supportsDeb,false);
});

test('maps future EasyRef clubs locally and gates each raster logo by documented approval', () => {
  const {resolve, associate, importVenue, validate, permittedLogo, safeLogo} = RefProClubs;
  assert.ok(validate({clubs: RefProClubSeed}));
  assert.equal(resolve('Tölzer Löwen U20', 'DEB U20', content).id, 'bad-toelz');
  assert.equal(resolve('HEV', 'DEB Oberliga', content), null);
  const future = importVenue({date: '2028-02-01', home: 'Tölzer Löwen U20', away: 'EVF', league: 'DEB U20', status: 'Eingeteilt'}, content);
  assert.equal(future.homeClub17, 'bad-toelz');
  assert.equal(future.awayClub17, 'fuessen');
  assert.equal(future.address17.postalCode, '83646');
  assert.equal(future.result15, undefined);
  assert.equal(associate({...future, away: 'Unbekannter Club'}, content).awayClub17, undefined);
  const vetted = {...resolve('EVF', '', content), logo: demoLogo, logoSource: 'https://example.invalid/logo-nachweis',
    rights: 'Fiktive schriftliche Freigabe', logoApproved: true};
  assert.ok(validate({clubs: [vetted], clubLogosEnabled: true}));
  assert.ok(!validate({clubs: [vetted, vetted]}));
  assert.equal(permittedLogo(vetted, {}), '');
  assert.equal(permittedLogo({...vetted, rights: ''}, {clubLogosEnabled: true}), '');
  assert.equal(permittedLogo({...vetted, logoSource: ''}, {clubLogosEnabled: true}), '');
  assert.equal(permittedLogo(vetted, {clubLogosEnabled: true}), demoLogo);
  assert.equal(safeLogo('https://api.example.invalid/club.png'), '');
  assert.equal(safeLogo('data:image/svg+xml;base64,PHN2Zz4='), '');
});

test('uses only documented DEB LIVE sources and displays approved original files across the app', () => {
  const {permittedLogo, validate} = RefProClubs;
  const original = {...RefProClubs.resolve('EVF', '', content), logo:demoLogo, logoSource:'https://deb-online.live/liga/herren/oberliga-sued/',
    rights:'Fiktive DEB-Freigabe', logoApproved:true, logoGrant:'deb-platform', logoOriginal:true};
  for (const view of ['home', 'games', 'game-details', 'import', 'statistics']) assert.equal(permittedLogo(original, {}, view), demoLogo);
  assert.equal(permittedLogo(original, {}, 'export'), '');
  assert.equal(permittedLogo({...original, logoOriginal:false}, {}, 'games'), '');
  assert.equal(permittedLogo({...original, logoSource:'https://example.invalid/quelle'}, {}, 'home'), '');
  assert.equal(permittedLogo(original, {clubLogosEnabled:false}, 'games'), '');
  assert.ok(validate({clubs:[original]}));
  const asset = RefProDebLogos.fuessen.asset;
  assert.equal(RefProLogoData.approvedAsset('fuessen'), asset);
  assert.equal(RefProLogoData.approvedAsset('fuessen', {clubLogosEnabled:false}), '');
  assert.equal(RefProLogoData.approvedAsset('fuessen', {clubs:[{id:'fuessen', logoDisabled:true}]}), '');
  assert.equal(RefProLogoData.approvedAsset('fuessen', {clubs:[original]}), '');
  assert.equal(RefProLogoData.asset(asset + '?width=32'), '');
});

test('parses German CSV, quoted fields and unknown data without inventing finances', () => {
  const result = read('csv', Buffer.from('Bericht 2025\r\nDatum;Heim;Gast;Einnahmen;Gefahrene Kilometer;Fahrtkosten;Fahrzeit;Gesamtabwesenheit (h);Bemerkungen;Endstand\r\n' +
    '09.11.2025;Tölzer Löwen;EV Füssen;1.234,56 €;52,5;28,70 €;01:30;3,75;"Text; mit ""Zitat""\nund Zeile";4:3 n.V.\r\n' +
    '31.02.2025;Fehler Heim;Fehler Gast;;;;;;;\r\nSumme;;;1.234,56;;;;;;\r\n'));
  assert.ok(!result.error, result.error);
  const rows = result.sheets[0].rows;
  const head = RefProImport.detectHeader(rows);
  assert.equal(head.index, 1);
  assert.equal(RefProImport.ignorable(rows[4], head.mapping), true);
  const parse = row => RefProImport.parseRow(row, head.mapping, {headings: rows[1], today: '2026-01-01', content});
  const {game, problems} = parse(rows[2]);
  assert.deepEqual(problems, []);
  assert.equal(game.fee, 1234.56);
  assert.equal(game.km, 52.5);
  assert.equal(game.actualTravel17, 28.7);
  assert.equal(game.hours, 3.75);
  assert.equal(game.travelTime, '90 Minuten');
  assert.equal(game.cost, undefined);
  assert.equal(game.feeLocked, true);
  assert.equal(game.result15.hs, 4);
  assert.equal(game.result15.finish, 'n.V.');
  assert.equal(game.notes, 'Text; mit "Zitat"\nund Zeile');
  assert.equal(RefProData.gameFinance(game).travel, 28.7);
  assert.equal(RefProData.gameFinance(game).rate, null);
  const broken = parse(rows[3]);
  assert.match(broken.problems.join(), /Spieldatum/);
  assert.equal(broken.game.fee, undefined);
  assert.deepEqual(RefProImport.duplicates(game, [{date: game.date, home: 'EC Bad Tölz U20', away: 'EVF'}], content).length, 1);
});

for (const extension of ['xlsx', 'xls']) {
  test('reads a real ' + extension.toUpperCase() + ' workbook with separate years and an ambiguous layout', () => {
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([['Einsätze 2024'], ['Spieldatum', 'Uhrzeit', 'Honorar €', 'Heimmannschaft', 'Gastmannschaft'],
      [45607, 0.8125, 75.5, 'EVF', 'EC Bad Tölz'], [45608, 0.75, null, 'EVF', 'EVL']]);
    sheet.A3.z = 'dd.mm.yyyy';
    sheet.B3.z = 'hh:mm';
    sheet.C4 = {t: 'n', f: 'SUM(1,2)', v: 3};
    XLSX.utils.book_append_sheet(book, sheet, '2024');
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Meine Zeit', 'Heimteam', 'Away Team', 'Fee', 'Fee'],
      ['20.10.2023', 'EVF', 'EC Bad Tölz', null, 47]]), '2023');
    const result = read(extension, XLSX.write(book, {type: 'buffer', bookType: extension === 'xls' ? 'biff8' : 'xlsx'}));
    assert.ok(!result.error, result.error);
    assert.deepEqual(result.sheets.map(row => row.name), ['2024', '2023']);
    const first = result.sheets[0];
    const head = RefProImport.detectHeader(first.rows);
    const parsed = RefProImport.parseRow(first.rows[2], head.mapping, {...first, headings: first.rows[1], today: '2026-01-01', content});
    assert.equal(parsed.game.date, '2024-11-11');
    assert.equal(parsed.game.time, '19:30');
    assert.equal(parsed.game.fee, 75.5);
    assert.equal(parsed.game.homeClub17, 'fuessen');
    const second = result.sheets[1];
    const ambiguous = RefProImport.detectHeader(second.rows).mapping;
    assert.equal(ambiguous.date, undefined);
    assert.equal(ambiguous.fee, undefined);
    const remapped = RefProImport.parseRow(second.rows[1], {...ambiguous, date: 0, fee: 4},
      {...second, headings: second.rows[0], today: '2026-01-01', content});
    assert.equal(remapped.game.fee, 47);
    assert.equal(remapped.game.date, '2023-10-20');
  });
}

test('rejects malformed or mislabeled workbooks and recognizes Windows-1252 CSV', () => {
  assert.match(read('xlsx', Buffer.from('invalid argument')).error, /kein gültiges XLSX/);
  const windows = Buffer.from('Datum;Heim;Honorar\r\n02.03.2025;EC Bad Tölz;20', 'latin1');
  assert.equal(read('csv', windows).sheets[0].rows[1][1], 'EC Bad Tölz');
  assert.match(read('csv', Buffer.from('Datum;Heim\n02.03.2025;"offen')).error, /Anführungszeichen/);
});

test('offers differing historical kilometres for review without changing the saved standard', () => {
  require('../assets/trips17.js');
  const home = {street: 'Weg 7', city: '12345 Musterstadt'};
  const base = {home: 'Tölzer Löwen', league: 'DEB U20', status: 'Absolviert', historyImport17: 'import1'};
  const games = [
    RefProClubs.importVenue({...base, km: 60, date: '2025-11-30'}, content),
    RefProClubs.importVenue({...base, km: 71, date: '2024-12-30'}, content)
  ];
  const target = RP17Trips.identify(games[0], content.venues);
  const old = {id: target.id, name: target.name, address: target.address, originKey: RP17Trips.homeKey(home), totalKm: 65};
  const database = {profile: home, games, personalRoutes17: [old]};
  const history = RP17Trips.historicalRoutes(database, content.venues, game => game.status === 'Absolviert');
  assert.equal(history.get(target.id).totalKm, 60);
  assert.deepEqual(history.get(target.id).alternatives.map(row => row.totalKm), [71]);
  assert.equal(RP17Trips.knownRoute(database, target, history).totalKm, 65);
  assert.deepEqual(database.games.map(game => game.km), [60, 71]);
});

function workbookDraft(definitions, name = 'Fiktives_Kassenbuch_2025_2026.xlsx') {
  const book = XLSX.utils.book_new();
  for (const [name, rows, configure] of definitions) {
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    configure?.(sheet);
    XLSX.utils.book_append_sheet(book, sheet, name);
  }
  const input = read('xlsx', XLSX.write(book, {type: 'buffer', bookType: 'xlsx'}));
  assert.ok(!input.error, input.error);
  return {name, sheets: input.sheets.map(sheet => RefProWorkbook.sheetSetup(sheet)), corrections: new Map(), choices: new Map()};
}
const planContext = {today: '2026-03-01', content};
const emptyDatabase = {games: [], expenses: [], profile: {cost: .30}};

test('separates formatted game revenue, expense details and overview references in a realistic workbook', () => {
  const book = workbookDraft([
    ['Einnahmen', [
      ['Datum', 'Altersklasse', 'Spielhonorar (€)', 'Abfahrtsort', 'Spielort', 'Gefahrene km (Hin-& Rückfahrt)', 'Abfahrtszeit',
        'Rückkehr', 'Gesamtabwesenheit (h)', 'Spesen', 'Reinigunspauschale', 'Verbandsabgabe + DESRV', 'Schlittschuh schleifen', 'Nettoeinnahmen (€)'],
      [45950, 'Fiktive Altersklasse', 100, 'Beispielstadt', 'Musterhausen', 60, .5, .75, 6, 3, 5, 2, 4, 68],
      [45954, 'Fiktive Altersklasse', 90, '', 'Musterhausen', 30],
      ['', '', '', '', '', '', '', '', 0, '', 5, 2, 4, -11],
      ['Summe', '', 190, '', '', 90]
    ], sheet => {
      sheet.A2.z = 'dd.mm.yy';
      sheet.G2.z = 'hh:mm';
      sheet.I4 = {t:'n', v:0, f:'(H4-G4)*24'};
      sheet.N2 = {t:'n', v:68, f:'C2-(F2*0.3)-J2-K2-L2-M2'};
      sheet.C5 = {t:'n', v:190, f:'SUM(C2:C4)'};
    }],
    ['Ausgaben', [['Datum', 'Art', 'Kosten'], ['08.10.2025', 'Fiktive Fortbildung', 70],
      ['10.-12.10.2025', 'Fiktive Übernachtung', 45], ['', 'Fiktives Lehrmaterial', 12],
      ['Gesamtsumme', '', 127]], sheet => {
      sheet.C2 = {t:'n', v:70, f:'SUM(35*2)'};
      sheet.C5 = {t:'n', v:127, f:'SUM(C2:C4)'};
    }],
    ['Übersicht', [['Abfahrt', 'Spielort', 'Adresse Spielort', 'Kilometer (Hin- & Rückfahrt'],
      ['Beispielstadt', 'Musterhausen', 'Hallenweg 5, 12345 Musterhausen', 150]]]
  ]);
  assert.deepEqual(book.sheets.map(row => row.kind), ['games', 'expenses', 'ignore']);
  const result = RefProWorkbook.plan(book, emptyDatabase, planContext);
  assert.deepEqual(result.columnIssues, []);
  assert.deepEqual(result.review, []);
  assert.equal(result.games.length, 2);
  assert.equal(result.expenses.length, 3);
  assert.equal(result.games[0].game.address17.postalCode, '12345');
  assert.equal(result.games[0].game.departure, 'Beispielstadt');
  assert.equal(result.games[0].game.actualExtra, 14);
  assert.equal(result.games[0].game.km, 60);
  assert.equal(result.games[0].game.cost, .30);
  assert.equal(result.games[0].game.depart, '12:00');
  assert.equal(result.expenses[1].expense.date, '');
  assert.equal(result.expenses[1].expense.dateNote, '10.-12.10.2025');
  assert.equal(result.expenses[2].expense.season, '2025/26');
  const sums = RefProWorkbook.totals(result, .30);
  assert.deepEqual(sums, {income: 190, km: 90, travel: 27, other: 141, net: 22, partial: false});
});

test('joins separate income and journeys without doubling bookings, and keeps genuinely separate expenses', () => {
  const book = workbookDraft([
    ['Spiele', [['Spieldatum', 'Begegnung', 'Spiel Nr.', 'Nebenkosten', 'Spielort'],
      ['22.11.2025', 'Tölzer Löwen gegen EVF', '0012', 15, 'Bad Tölz']]],
    ['Zahlungen', [['Zahlungsdatum', 'Spiel Nr.', 'Betrag'], ['07.12.2025', '12', 120], ['07.12.2025', '12', 120],
      ['31.12.2025', '13', 80]]],
    ['Fahrtenbuch', [['Datum', 'Spiel Nr.', 'KM-Stand Start', 'KM-Stand Ende'], ['22.11.2025', '12', 3000, 3080]]],
    ['Betriebsausgaben', [['Belegdatum', 'Spiel Nr.', 'Beschreibung', 'Betrag', 'Belegnummer'],
      ['22.11.2025', '12', 'Parkgebühr', 15, 'P-1'], ['22.11.2025', '12', 'Fahrtkosten', 24, 'F-1'],
      ['22.11.2025', '', 'Gesonderte Fortbildung', 40, 'K-1'], ['22.11.2025', '', 'Gesonderte Fortbildung', 40, 'K-1']]]
  ]);
  const result = RefProWorkbook.plan(book, emptyDatabase, planContext);
  assert.equal(result.games.length, 1);
  assert.equal(result.games[0].game.homeClub17, 'bad-toelz');
  assert.equal(result.games[0].game.awayClub17, 'fuessen');
  assert.equal(result.games[0].game.fee, 120);
  assert.equal(result.games[0].game.km, 80);
  assert.equal(result.games[0].game.actualExtra, null);
  assert.deepEqual(result.expenses.map(row => row.expense.title), ['Parkgebühr', 'Gesonderte Fortbildung']);
  assert.equal(result.review.filter(row => row.links).length, 1);
  assert.equal(result.counts.costOverlaps, 2);
  assert.deepEqual(RefProWorkbook.totals(result, .3), {income: 120, km: 80, travel: 24, other: 55, net: 41, partial: false});
});

test('asks only for ambiguous or missing fields and keeps previously booked expenses out', () => {
  const draft = workbookDraft([
    ['Spiele', [['Datum', 'Heimteam', 'Gastteam', 'Honorar', 'Vergütung'], ['05.10.2025', 'Team X', 'Team Y', 60, 75]]],
    ['Ausgaben', [['Datum', 'Art', 'Betrag'], ['05.10.2025', 'Adapter', 25], ['30.02.2025', 'Testbeleg', 50]]]
  ]);
  const original = {id: 'expense-1', title: 'Adapter', date: '2025-10-05', amount: 25};
  const result = RefProWorkbook.plan(draft, {...emptyDatabase, expenses: [original]}, planContext);
  assert.deepEqual(result.columnIssues, [{sheetIndex:0, field:'fee', candidates:[3,4]}]);
  assert.equal(result.expenses.length, 0);
  assert.equal(result.review.find(row => row.expense.title === 'Adapter').choice, 'skip');
  assert.deepEqual(result.review.find(row => row.expense.title === 'Testbeleg').problemFields, ['date']);
  assert.deepEqual(original, {id: 'expense-1', title: 'Adapter', date: '2025-10-05', amount: 25});
});

test('imports explicit colleague headings and refuses to combine conflicting team names', () => {
  const headings=['Datum','Heim','Paarung','SR Kollegen'];
  const mapping=RefProImport.mapHeader(headings);
  const parse=home=>RefProImport.parseRow(['07.11.2026',home,'Nord – Süd','Testpartner'],mapping,
    {headings,today:'2026-12-01',content});
  const valid=parse('NORD');
  assert.equal(valid.game.away,'Süd');
  assert.equal(valid.game.colleagues,'Testpartner');
  assert.equal(RefProImport.mapHeader([...headings,'Partner']).colleagues,undefined);
  const mismatch=parse('West');
  assert.equal(mismatch.game.home,'West');
  assert.ok(!mismatch.game.away);
  assert.ok(mismatch.problems.includes('Spielpaarung prüfen'));
});
