const test = require('node:test');
const assert = require('node:assert/strict');
require('../assets/data17.js');
require('../assets/fees17-data.js');
require('../assets/fees17.js');
require('../assets/address17.js');
require('../assets/clubs17-data.js');
require('../assets/catalog17-data.js');
require('../assets/clubs17.js');
require('../assets/import-core17.js');
require('../assets/navigation17.js');
require('../assets/easyref17.js');
require('../assets/assignments17.js');

const content = RefProClubs.withDefaults(RefProFees.withDefaults(require('../data/content.json')));
const game = {date: '2027-01-08', season: '2026/27', league: 'DEB Oberliga Süd', role: 'Hauptschiedsrichter', system: '4'};
const quote = changes => RefProFees.quote({...game, ...changes}, content.fees)?.amount ?? null;

test('matches official 2026/27 rates in both associations by role, system and competition phase', () => {
  assert.equal(quote({}), 315);
  assert.equal(quote({league: 'Oberliga Nord Pre-Playoffs', role: 'LSR'}), 250);
  assert.equal(quote({league: 'Oberliga Süd Playoffs'}), 340);
  assert.equal(quote({league: 'Oberliga Süd Hauptrunde', competitionPhase17:'Playoffs'}), 340);
  assert.equal(quote({league: 'Oberliga Süd Hauptrunde', competitionPhase17:'Playoffs',tariff:'DEB Oberliga Hauptrunde'}), null);
  assert.equal(quote({league: 'DNL Division III Süd', system: '2', role: 'SR'}), 170);
  assert.equal(quote({league: 'DEB DNL Division 2', system: '3', role: 'LSR'}), 135);
  assert.equal(quote({league: 'DEB DNL Division 3', competitionPhase17:'Aufstiegsrunde zur DNL Division 2', system: '3', role: 'LSR'}), 135);
  assert.equal(quote({league: 'DEB DNL Division 3', competitionPhase17:'Aufstiegsrunde', system: '3', role: 'LSR'}), null);
  assert.equal(quote({league: 'DEB DFEL', system: '3', role: 'LSR'}), 120);
  assert.equal(quote({league: 'DEB U17', competitionPhase17: 'Meisterrunde Halbfinale', system: '3'}), 160);
  assert.equal(quote({league: 'DEB U17', system: '3'}), 110);
  assert.equal(quote({league: 'DEB U15 Endturnier', system: '3', role: 'LSR'}), 110);
  assert.equal(quote({league: 'BEV Bayernliga', system: '3'}), 260);
  assert.equal(quote({league: 'BEV Bayernliga Abstiegsrunde', role: 'LSR'}), 160);
  assert.equal(quote({league: 'BEV Bayernliga Playdowns', role: 'LSR'}), 200);
  assert.equal(quote({league: 'BEV Bayernliga Frauen', system: '2', role: 'SR'}), 100);
  assert.equal(quote({league: 'BEV Landesliga Frauen Playoffs'}), 100);
  assert.equal(quote({league: 'BEV Landesliga Gruppe A', system: '2', role: 'SR'}), 150);
  assert.equal(quote({league: 'BEV Bezirksliga Pokal', system: '3'}), 150);
  assert.equal(quote({league: 'BEV U20 Bayernliga Meisterrunde', system: '3', role: 'LSR'}), 100);
  assert.equal(quote({league: 'BEV U13 Landesliga', system: '2'}), 70);
  assert.equal(quote({league: 'BEV U11', system: '1', role: 'SR'}), 70);
});

test('leaves undocumented or ambiguous fees open and keeps exceptional amounts manual', () => {
  assert.equal(quote({league: 'DEB Oberliga Testspiele'}), null);
  assert.equal(quote({league: 'DEB U15', system: '3'}), null);
  assert.equal(quote({league: 'DEB U20', system: '3'}), null);
  assert.equal(quote({league: 'BEV Landesliga', competitionPhase17: 'Playoffs', system: '2'}), null);
  assert.equal(quote({role: 'Schiedsrichter'}), null);
  assert.equal(quote({role: ''}), null);
  assert.equal(quote({date: '2027-07-01'}), null);
  assert.equal(quote({exception: 'ausfall'}), null);
  assert.equal(quote({timeSurcharge: 'Ja'}), null);
  assert.equal(quote({time: '08:00', km: 173, rate: 0.30}), 315);
  const personal = {label: 'DEB Oberliga Hauptrunde', season: '2026/27', system: 4, role: 'Hauptschiedsrichter', amount: 320};
  assert.equal(RefProFees.quote(game, content.fees, [personal]).amount, 320);
  assert.deepEqual(RefProFees.assignment({league: 'Oberliga Süd', assignmentRole17: 'HSR', assignmentSystem17: '4',
    calendarDescription17: 'LSR unterstützt im 3-Mann-System'}), {tariff: '', role: 'Hauptschiedsrichter', system: '4'});
  assert.ok(content.fees.every(row => row.verified && row.from && row.to && row.sourceNote && row.version));
});

test('keeps U17 divisions separate and resolves the official rate after applying the personal crew default', () => {
  const second = {...game,league:'Unbekannt',officialLeague17:'U17',officialId15:'fixture-22668',role:'',system:'',
    deb16:{org:'DEB',age:'U17',division:'Division 2 Süd',phase:'Qualifikation'}};
  const first = {...second,deb16:{...second.deb16,division:'DIV1 Nord',phase:'Hauptrunde'}};
  const defaults = {'DEB U17':{system:'2',role:'Schiedsrichter'}};
  assert.equal(RefProFees.context(first).competition,'DEB U17 Division 1');
  assert.equal(RefProFees.context(second).competition,'DEB U17 Division 2');
  assert.equal(RefProFees.proposal(first,content.fees,[],defaults).fee,125);
  assert.equal(RefProFees.proposal(second,content.fees,[],defaults).fee,125);
  // A verified, centrally configured division-specific tariff takes precedence over a shared rule.
  const fallback = content.fees.find(row => row.label === 'DEB U17 regulär' && row.system === 2);
  const amended = [...content.fees,{...fallback,label:'DEB U17 Division 2',h:115}];
  const current = RefProFees.proposal(second,amended,[],defaults);
  assert.equal(current.fee,115);
  assert.equal(RefProFees.proposal(first,amended,[],defaults).fee,125);
  assert.equal(RefProFees.quote({...second,tariff:'DEB U17 Division 1',system:'2',role:'SR'},amended),null);
  assert.equal(RefProFees.quote({...first,league:'BEV U17',officialLeague17:'BEV U17',system:'2',role:'SR'},amended),null);
  assert.equal(RefProFees.protectedFee({...second,feeSource:'Manuelle Abweichung',fee:110}),true);
  assert.equal(RefProFees.protectedFee({...second,feeConfirmed:true}),true);
  assert.equal(RefProFees.protectedFee(second,'',[{g:{id:'saved'}}]),false);
  assert.equal(RefProFees.protectedFee({...second,id:'saved'},'',[{g:{id:'saved'}}]),true);
});

test('uses the same sport order for official classes and distinguishes BEV youth leagues with shared rates', () => {
  const keys = RefProFees.classes(content.fees).map(group=>group.key);
  assert.deepEqual(keys.slice(0,9),['DEL2','DEB Oberliga','DEB DNL Division 1','DEB DNL Division 2','DEB DNL Division 3',
    'DEB U17 Division 1','DEB U17 Division 2','DEB U15','DEB DFEL']);
  assert.ok(keys.indexOf('BEV U15 Bayernliga') < keys.indexOf('BEV U15 Landesliga'));
  assert.equal(quote({league:'BEV U15 Bezirksliga',system:'2',role:'SR'}),80);
  assert.equal(quote({league:'BEV U20 Bayernliga Meisterrunde',system:'2',role:'SR'}),100);
});

test('DEL2 official roles determine the standard fee without inferring a system, phase or travel allowance',()=>{
  const del2={...game,league:'DEL-2',system:'',competitionPhase17:'Playoffs',cost:.32,km:100,hours:4};
  const referee=RefProFees.proposal(del2,content.fees);
  const lines=RefProFees.proposal({...del2,role:'LR'},content.fees);
  assert.equal(referee.fee,530);
  assert.equal(lines.fee,328);
  assert.equal(referee.system,'');
  assert.equal(referee.role,'Hauptschiedsrichter');
  const personal=[{label:'DEL2',season:del2.season,system:'',role:'Hauptschiedsrichter',amount:540},
    {label:'DEL2',season:del2.season,system:'4',role:'Hauptschiedsrichter',amount:550}];
  assert.equal(RefProFees.proposal(del2,content.fees,personal).fee,540);
  assert.equal(RefProFees.proposal({...del2,system:'4'},content.fees,personal).fee,550);
  assert.equal(RefProFees.proposal({...del2,role:'LR'},content.fees,personal).fee,328);
  assert.equal(RefProData.gameFinance({...del2,...lines}).travel,32);
  assert.equal(RefProData.gameFinance({...del2,...lines}).hours,4);
  assert.equal(RefProFees.proposal({...del2,role:'Schiedsrichter'},content.fees).fee,null);
  assert.equal(RefProFees.quote({...del2,status:'Abgesagt'},content.fees),null);
  assert.equal(RefProFees.quote({...del2,tariff:'DEB Oberliga Hauptrunde'},content.fees),null);
  assert.equal(RefProFees.context({...del2,officialLeague17:'DEB Oberliga',deb16:{org:'DEB'}}).competition,'DEL2');
  assert.deepEqual(RefProClubs.statisticsCompetition(del2),{org:'DEL2',keys:['DEL2'],label:'DEL2'});
});

test('repairs previously automatic fees in place while preserving private and settled values', () => {
  const imported = {...game, date:'2026-12-12', id:'automatic', officialId15:'fixture',
    officialLeague17:'U17', deb16:{org:'DEB',age:'U17',division:'Division 2 Süd',phase:'Qualifikation'},
    fee:110, feeSource:'Verband · alte Fassung', role:'Schiedsrichter', system:'2', km:42, notes:'Fiktive Notiz'};
  const games = [imported, {...imported,id:'confirmed',feeConfirmed:true}, {...imported,id:'settled'},
    {...imported,id:'manual',feeManual17:true}, {...imported,id:'historical',status:'Absolviert'},
    {...imported,id:'import',historyImport17:'excel-batch'}];
  const state = {games, profile:{assignmentDefaults17:{'DEB U17 Division 2':{system:'3',role:'Linienrichter'}}},
    receipts:[{g:{id:'settled'}}]};
  Object.assign(globalThis,{db:state, central15:content, today:()=> '2026-12-13', save:()=>true});
  try {
    assert.equal(RefProAssignments.reprice(),1);
    assert.deepEqual(state.games.map(item => item.fee),[125,110,110,110,110,110]);
    assert.deepEqual([state.games[0].system,state.games[0].role,state.games[0].km,state.games[0].notes],
      ['2','Schiedsrichter',42,'Fiktive Notiz']);
    assert.equal(RefProAssignments.reprice(),0);
  } finally {
    for (const key of ['db','central15','today','save']) delete globalThis[key];
  }
});

test('links current official names and older aliases without guessing an ambiguous rink or club', () => {
  assert.ok(RefProClubs.validate(content));
  const resolve = (name, league) => RefProClubs.resolve(name, league, content)?.id;
  assert.equal(resolve('KSW Icefighters Leipzig', 'DEB Oberliga Nord'), 'leipzig');
  assert.equal(resolve('LEI', 'DEB Oberliga Nord'), 'leipzig');
  assert.equal(resolve('Tölzer Löwen U20', 'DEB DNL'), 'bad-toelz');
  const future = RefProClubs.importVenue({home: 'ECT', away: 'EVF', league: 'DEB Oberliga Süd'}, content);
  assert.equal(future.arenaId17, 'toelz');
  assert.equal(future.address17.postalCode, '83646');
  assert.equal(RefProClubs.importVenue({home: 'EV Füssen', league: 'DEB Oberliga Süd'}, content).address17, undefined);
  const secondRink = RefProClubs.importVenue({home: 'EV Füssen', venue: 'Füssen - Sparkassen Arena'}, content);
  assert.equal(secondRink.arenaId17, 'fussen-sparkassen-arena');
  assert.equal(secondRink.address17, undefined);
  const club = {...content.clubs.find(row => row.id === 'bad-toelz'), arenaIds: ['toelz', 'fuessen']};
  const multiple = {...content, clubs: [club]};
  assert.equal(RefProClubs.importVenue({home: 'ECT'}, multiple).address17, undefined);
  assert.equal(RefProClubs.importVenue({home: 'ECT', venue: 'Bundesstützpunkt Füssen'}, multiple).arenaId17, 'fuessen');
  assert.equal(RefProClubs.importVenue({home: 'ECT', address: 'Beispielweg 5, 98765 Musterort'}, multiple).address17, undefined);
  assert.equal(RefProClubs.resolve('ECT', '', {...content, clubs: [{...club, excludedAliases: ['ECT']}]}), null);
});

test('opens the full rink destination with iPhone, desktop and explicit preferences', () => {
  const phone = {userAgent: 'iPhone'};
  const match = {home: 'Tölzer Löwen', league: 'DEB Oberliga Süd'};
  const apple = RefProNavigation.links(match, content, '', phone);
  assert.equal(apple.order[0][0], 'Apple Karten');
  assert.equal(new URL(apple.order[0][1]).searchParams.get('daddr'), apple.address);
  assert.equal(apple.confirmAddress, true);
  const desktop = RefProNavigation.links(match, content, '', {userAgent: 'Windows'});
  assert.equal(desktop.order[0][0], 'Google Maps');
  assert.equal(new URL(desktop.order[0][1]).searchParams.get('destination'), apple.address);
  assert.equal(RefProNavigation.links(match, content, 'google', phone).order[0][0], 'Google Maps');
  const profile = {street:'Heimatweg 1',city:'83646 Bad Tölz'};
  const fromAway = RefProNavigation.links(match, content, '', phone, profile);
  const appleURL = new URL(fromAway.order[0][1]);
  assert.equal(appleURL.searchParams.get('dirflg'),'d');
  assert.equal(appleURL.searchParams.has('saddr'),false);
  assert.equal(appleURL.searchParams.has('source'),false);
  assert.equal(new URL(fromAway.order[1][1]).searchParams.has('origin'),false);
  const coords = RefProNavigation.links({venue:'Eisfläche',venueCoordinates:{latitude:47.1,longitude:11.2}},null,'apple',phone);
  assert.equal(new URL(coords.order[0][1]).searchParams.get('daddr'),'47.1,11.2');
  assert.equal(RefProNavigation.links({venueCoordinates:{latitude:100,longitude:11.2}},null,'apple',phone),null);
  assert.equal(RefProNavigation.links({venue: 'Unbekannte Halle'}, content, '', phone), null);
});

test('reconciles multiple EasyRef assignments and protects notes, mileage and confirmed fees', () => {
  const fixture = {...game, uid: 'schedule-a', sequence17: 1, time: '18:30', number: 'X50', home: 'ECT', away: 'EVF',
    venue: 'Eisstadion Bad Tölz', calendarLocation: 'Eisstadion Bad Tölz', status: 'Eingeteilt'};
  const row = RefProClubs.importVenue(fixture, content);
  const second = {...row, uid: 'schedule-b', date: '2027-01-22', number: 'X51'};
  const setup = event => ({...event, id: event.uid, fee: 315, feeSource: 'Verband', notes: 'Privat', km: 44});
  const plans = RefProEasyRef.plan([row, row, second], [], content);
  assert.deepEqual(plans.map(action => action.kind), ['new', 'new']);
  const first = RefProEasyRef.apply([plans[0]], [], setup, content);
  assert.deepEqual(first.count, {added: 1, changed: 0, linked: 0});
  const locked = {...first.games[0], feeConfirmed: true, fee: 500};
  const latest = {...row, sequence17: 2, time: '20:00', competitionPhase17: 'Playoffs', calendarDescription17: 'Verschoben'};
  const reconciliation = RefProEasyRef.plan([latest, row, second], [locked], content);
  assert.deepEqual(reconciliation[0].blocked, ['Phase']);
  const updated = RefProEasyRef.apply(reconciliation, [locked], setup, content).games[0];
  assert.equal(updated.time, '20:00');
  assert.equal(updated.notes, 'Privat');
  assert.equal(updated.km, 44);
  assert.equal(updated.fee, 500);
  assert.equal(RefProEasyRef.plan([row], [updated], content)[0].kind, 'existing');
  const existing = {...first.games[0], calendarUid: '', excelId: 'old-spreadsheet', fee: 111};
  const crossImport = RefProEasyRef.plan([row], [existing], content);
  assert.equal(crossImport[0].link, true);
  const linked = RefProEasyRef.apply(crossImport, [existing], setup, content);
  assert.equal(linked.count.added, 0);
  assert.equal(linked.games[0].fee, 111);
  const unlocked = RefProEasyRef.plan([latest], first.games, content);
  const proposed = RefProEasyRef.apply(unlocked, first.games, setup, content,
    newGame => ({fee: quote(newGame), feeSource: 'Verband', tariff: 'DEB Oberliga Playoffs'})).games[0];
  assert.equal(proposed.fee, 340);
  const relocation = {...row, sequence17: 3, calendarLocation: 'Andere Halle', venue: 'Andere Halle', address: '', address17: '', city: '', arenaId17: ''};
  const moved = RefProEasyRef.apply(RefProEasyRef.plan([relocation], first.games, content), first.games, setup, content).games[0];
  assert.equal(moved.address17, '');
  assert.equal(moved.km, 44);
});

test('derives only priced system/role combinations and resolves personal defaults and deviations by phase', () => {
  const fees = content.fees;
  const dnl = {...game, officialId15:'fixture-dnl', league:'DNL', officialLeague17:'DNL', system:'', role:'',
    deb16:{org:'DEB', age:'U20', division:'Division 2', phase:'Hauptrunde'}};
  const systems = RefProFees.classes(fees).find(item => item.key === 'DEB DNL Division 2').pairs;
  assert.deepEqual(systems.filter(item => item.system === '2'), [{system:'2',role:'Schiedsrichter'}]);
  assert.deepEqual([...new Set(systems.map(item => item.system))], ['2','3','4']);
  assert.deepEqual(RefProFees.options({...game, competitionPhase17:'Playoffs'},fees).map(item => item.system), ['4','4']);
  const preset = {'DEB DNL Division 2':{system:'3',role:'Linienrichter'}};
  const first = RefProFees.proposal(dnl, fees, [], preset);
  assert.equal(first.fee, 135);
  assert.equal(first.tariff, 'DEB DNL Division 2');
  assert.equal(first.feeConfirmed, false);
  assert.equal(RefProFees.proposal(dnl, fees, [], {}).fee, null);
  assert.equal(RefProFees.proposal({...dnl,role:'Hauptschiedsrichter',system:'3'}, fees, [], preset).fee, 240);
  assert.equal(RefProFees.proposal({...dnl,role:'Hauptschiedsrichter',system:'4'}, fees, [], preset).fee, 160);
  assert.equal(RefProFees.proposal({...dnl,role:'Linienrichter',system:'2'}, fees, [], preset).fee, null);
  assert.equal(RefProFees.proposal({...dnl,role:'Schiedsrichter',system:'2'}, fees, [], preset).fee, 250);
  assert.equal(RefProFees.proposal({...dnl, ...first}, fees, [], {'DEB DNL Division 2':{system:'2',role:'Schiedsrichter'}}).fee, 250);
  assert.equal(RefProFees.proposal({...dnl, ...first}, fees, [], {}).fee, null);
  const personal = [{label:'DEB DNL Division 2', season:'2026/27',system:3,role:'Linienrichter',amount:123.45}];
  assert.equal(RefProFees.proposal(dnl, fees, personal, preset).fee, 123.45);
  assert.equal(RefProFees.proposal({...game,officialId15:'fixture-no-phase'}, fees).fee, null);
  assert.equal(RefProFees.proposal({...game,officialId15:'fixture-ol',competitionPhase17:'Hauptrunde',role:'Linienrichter'}, fees).fee, 230);
  assert.equal(RefProFees.proposal({...game,officialId15:'fixture-ol',competitionPhase17:'Playoffs'}, fees).fee, 340);
  assert.equal(RefProFees.protectedFee({...game, id:'archive'}, game.date, [{g:{id:'archive'}}]), true);
  assert.equal(RefProFees.protectedFee({...game, feeManual17:true}), true);
  assert.equal(RefProFees.protectedFee({...game, paid:true}), true);
  assert.equal(RefProFees.protectedFee(game, '2027-01-09'), true);
  assert.equal(RefProFees.protectedFee(game, '2027-01-07'), false);
});

test('infers a statistics-only club for old and new Excel rows using the central arena directory', () => {
  const fixtures = new Map([
    ['Garmisch','garmisch'],['Garmisch-Partenkirchen','garmisch'],['GAP','garmisch'],['G.A.P.','garmisch'],
    ['Tölz','bad-toelz'],['Bad Toelz','bad-toelz'],['Rosenheim','rosenheim'],['Peiting','peiting'],
    ['Kaufbeuren','kaufbeuren'],['Fuessen','fuessen'],['Erding','erding'],['Miesbach','miesbach'],
    ['Hacker-Pschorr Arena','bad-toelz'],['Eisstadion am Pferdeturm','hannover-indians']
  ]);
  for (const [venue,clubId] of fixtures) {
    const saved = {venue,excelId:'legacy',season:'2020/21',fee:132,km:55,home:''};
    const imported = {...saved,excelId:undefined,historyImport17:'batch',season:'2026/27'};
    assert.equal(RefProClubs.statisticsHome(saved,content).club?.id,clubId,venue);
    assert.equal(RefProClubs.statisticsHome(imported,content).club?.id,clubId,venue);
    assert.deepEqual(saved,{venue,excelId:'legacy',season:'2020/21',fee:132,km:55,home:''});
  }
  const berlin = {city:'Berlin',historyImport17:'batch',season:'2026/27'};
  assert.equal(RefProClubs.statisticsHome(berlin,content).club,undefined);
  assert.equal(RefProClubs.statisticsHome({...berlin,league:'DEB DNL Division 1'},content).club?.id,'berlin-eisbaeren');
  assert.equal(RefProClubs.statisticsHome({...berlin,league:'DEB DFEL'},content).club?.id,'berlin-eisbaeren');
  assert.equal(RefProClubs.statisticsHome({...berlin,league:'BEV U11'},content).club,undefined);
  assert.equal(RefProClubs.statisticsHome({...berlin,statisticsHomeClub17:'berlin-frauen'},content).club?.id,'berlin-frauen');
  assert.equal(RefProClubs.statisticsHome({...berlin,statisticsHomeClub17:null},content).club,undefined);
  assert.equal(RefProClubs.statisticsHome({...berlin,statisticsHomeClub17:'berlin-frauen',homeClub17:'garmisch'},content).club?.id,'garmisch');
  assert.equal(RefProClubs.statisticsHome({...berlin,statisticsHomeClub17:'berlin-frauen',deb16:{home:'SC Riessersee'}},content).club?.id,'garmisch');
  assert.equal(RefProClubs.statisticsHome({...berlin,city:'Erding',home:'Fehlerhafter Excel-Wert'},content).club?.id,'erding');
  assert.equal(RefProClubs.statisticsHome({city:'Erding'},content).club,undefined);
});

test('club statistics count catalog teams once, reject free text and facet actual game competitions', () => {
  const games = [
    {id:'a',season:'2025/26',league:'DNL2',excelId:'archive',venue:'Bad Tölz',home:'2-Mann',away:'Derby'},
    {id:'b',season:'2025/26',league:'DEB Oberliga Süd',home:'Tölzer Löwen',away:'EC Bad Tölz'},
    {id:'c',season:'2026/27',league:'BEV U17 Landesliga',home:'Starbulls Rosenheim',away:'DNL3'},
    {id:'d',season:'2025/26',league:'DEB Oberliga Nord',excelId:'archive',home:'Doppelspiel',away:'Freitext'},
    {id:'e',season:'2025/26',league:'DEB U17',deb16:{org:'DEB',division:'Division 2 Süd'},home:'Bad Tölz',excelId:'alt'}
  ];
  const all=RefProClubs.statisticsData(games,content);
  assert.equal(all.counted,4);
  assert.equal(all.rows,5);
  assert.deepEqual(all.records.map(row=>[row.name,row.games.length]),[['EC Bad Tölz',3],['Starbulls Rosenheim',1]]);
  assert.ok(all.review.some(row=>row.game.away==='Derby' && row.side==='away'));
  const dnl=RefProClubs.statisticsData(games,content,{season:'2025/26',org:'DEB',league:'DNL Division 2',age:'U20'});
  assert.equal(dnl.counted,1);
  assert.equal(dnl.records[0].club.id,'bad-toelz');
  assert.ok(dnl.leagues.includes('DNL gesamt'));
  assert.ok(dnl.leagues.includes('Oberliga Nord'));
  assert.ok(!dnl.leagues.includes('BEV gesamt'));
  assert.equal(RefProClubs.statisticsData(games,content,{org:'BEV',league:'Landesliga',age:'U17'}).counted,1);
});

test('merges catalog aliases and existing official IDs without editing the saved game', () => {
  const identity = content.clubs.find(club=>club.id==='bad-toelz');
  const former = {...identity,id:'toelz-historisch',name:'Historischer Tölzer Verein',aliases:['HTV'],mergedInto17:'bad-toelz'};
  const directory = {...content,clubs:[...content.clubs,former]};
  assert.equal(RefProClubs.validate(directory),true);
  assert.equal(RefProClubs.resolve('HTV','',directory).id,'bad-toelz');
  const games = [{homeClub17:'toelz-historisch',home:'HTV',away:'EC Bad Tölz',league:'Oberliga Nord'}];
  assert.equal(RefProClubs.statisticsData(games,directory).records[0].games.length,1);
  assert.equal(games[0].homeClub17,'toelz-historisch');
  assert.equal(RefProClubs.validate({...directory,clubs:directory.clubs.map(club=>
    club.id===identity.id ? {...club,mergedInto17:former.id} : club)}),false);
  assert.equal(RefProClubs.statisticsCompetition({notes:'DEB Oberliga Nord'}).org,'');
});
