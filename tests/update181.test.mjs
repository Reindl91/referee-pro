import './refpro-results-timing-crew.test.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {PGlite} from '@electric-sql/pglite';
import {stageLibrary,insertLibrary,requireCompleteLibrary} from '../scripts/update181/library.mjs';
const require=createRequire(import.meta.url);
for(const name of ['data17','address17','clubs17-data','catalog17-data','clubs17','schedule-data17','fees17','schedule17','history-match17','import-core17','import-workbook17','home181','crew181'])require('../assets/'+name+'.js');
const content=RefProClubs.withDefaults(require('../data/content.json'));
test('DEL2 assignments never schedule or fetch DEB reports even with an older DEB association',async()=>{
  const {backfill}=await import('../worker/backfill181.mjs');
  const del2={id:'del2-manual',date:'2026-11-12',home:'Landshut',away:'Rosenheim',league:'DEL 2',time:'19:30',
    officialId15:'legacy',officialLeague17:'DEB Oberliga',deb16:{org:'DEB'},fee:328};
  const index=RefProSchedule.index([]);
  assert.deepEqual(RefProSchedule.match(del2,index,content),{state:'manual'});
  assert.deepEqual(RefProHistoryMatch.inspect(del2,index,content),{state:'manual'});
  assert.deepEqual(RefProSchedule.priorityTargets([del2],[],content),{urls:[],resultUrls:[]});
  const legacy={id:'legacy',key:'deb-online.live:legacy'};
  assert.equal(RefProSchedule.claimed(legacy,'another-game',[del2]),false);
  assert.deepEqual(RefProSchedule.linkDuplicates(legacy,[del2],content),{exact:[],possible:[]});
  const calls=[];
  const result=await backfill({fetch:()=>assert.fail('DEL2 game must not read or request a DEB fixture')},async path=>{
    calls.push(path);
    return [{user_id:'fixture',games:[del2],reports:true}];
  },Date.UTC(2026,11,28),true);
  assert.deepEqual(result,{changed:0});
  assert.deepEqual(calls,['/rest/v1/rpc/rp181_candidates']);
  const {categories}=await import('../assets/statistics18.js').then(()=>globalThis.RefProStatistics);
  assert.deepEqual(categories(del2),['DEL2']);
  const teams=RefProClubs.statisticsData([{...del2,home:'EV Landshut',away:'Starbulls Rosenheim',
    homeClub17:'bad-toelz',deb16:{home:'Bad Tölz',age:'U17'}}],
    content,{league:'DEL2',age:'Senioren'});
  assert.equal(teams.records.length,2);
  assert.ok(teams.records.every(team=>/landshut|rosenheim/i.test(team.name)));
});
test('single-cell Excel game, officials and financial lock',()=>{
  const sheet=RefProWorkbook.sheetSetup({name:'Spiele',rows:[['Spiel','HSR 1','LSR','Honorar'],['U17-Spiel in Garmisch am 13.10.2026','Beispiel, Eva','Tim Test','88,50']]});
  const {game,problems}=RefProImport.parseRow(sheet.rows[1],sheet.mapping,{headings:sheet.rows[0],today:'2026-12-19',content});
  assert.deepEqual(problems,[]);
  assert.equal(game.date,'2026-10-13');
  assert.match(game.city,/Garmisch/);
  assert.equal(game.league,'U17');
  assert.equal(game.colleagues,'HSR Eva Beispiel; LSR Tim Test');
  assert.equal(game.fee,88.5); assert.equal(game.feeLocked,true);
});
test('role-aware schedule, corrections, team officials excluded, unique played assignments',t=>{
  const {official}=require('./fixtures/deb-live-easyref-2026-12-10.json').cases[0];
  const row=RefProScheduleData.row({...official,report:'https://deb-online.live/spielbericht/?gameId='+official.id,scheduleSource:official.schedule,officials:[{name:'Eva Beispiel',role:'referee'},{name:'Eva Beispiel',role:'HSR'},{name:'A B',role:'coach'},{name:'Test Self',role:'HSR'}],linesmen:['Jörg Muster']});
  assert.equal(row.officials.length,3);
  const base={date:row.date,home:row.home,away:row.away,fee:27,paid:true};
  assert.equal(RefProSchedule.apply(base,row,content).colleagues,undefined);
  assert.equal(RefProCrew.teammates(row,'Not Listed'),'');
  assert.equal(RefProCrew.teammates({...row,officials:[...row.officials,{name:'Self Test',role:'LSR'}]},'Test Self'),'');
  const prior=globalThis.db;
  t.after(()=>{if(prior===undefined)delete globalThis.db;else globalThis.db=prior});
  globalThis.db={profile:{name:'Self Test'}};
  assert.equal(RefProSchedule.apply({...base,status:'Abgebrochen'},row,content).colleagues,undefined);
  assert.equal(RefProSchedule.apply(base,{...row,report:''},content).colleagues,undefined);
  const game=RefProSchedule.apply(base,row,content);
  assert.equal(game.colleagues,'HSR Eva Beispiel; LSR Jörg Muster');
  assert.equal(game.officialRole181,'HSR');
  assert.equal(RefProSchedule.crew({...game,colleagues:'edited'},row).colleagues,'edited');
  assert.equal(RefProSchedule.crew({...game,colleagues:'',crewManual181:true},row).colleagues,'');
  assert.equal(RefProSchedule.crew({...base,date:'2025-10-13'},row).colleagues,undefined);
  const stats=RefProCrew.ranking([game,game,{id:'x',colleagues:'LSR Muster, Joerg'}],'Beispiel Eva');
  assert.equal(stats.length,1);assert.equal(stats[0].LSR,2);
  assert.equal(game.fee,27);
});
test('no individual report requests for duplicates, disputed games or abandoned matches',async()=>{
 const {backfill}=await import('../worker/backfill181.mjs');
 const {official}=require('./fixtures/deb-live-easyref-2026-12-10.json').cases[0];
 const row={...official,status:'Beendet',hs:1,as:0,periods:'1:0 · 0:0 · 0:0',report:'https://deb-online.live/spielbericht/?gameId='+official.id};
 const base={id:'a',date:row.date,officialId15:row.id};
 for(const games of [[base,{...base,id:'b'}],[{...base,officialRecheck17:true}],[{...base,status:'Abgebrochen'}]]){
   const queue={fetch:async url=>{
     assert.ok(url.endsWith('schedule-cached'));
     return Response.json({games:[row]});
   }};
   const result=await backfill(queue,async path=>{
     assert.ok(path.endsWith('candidates'));
     return [{games,reports:true,self:'Test Self'}];
   },Date.now(),true);
   assert.equal(result.changed,0);
 }
});
test('home widget order always enumerates stable ids',()=>{
 assert.deepEqual(RefProHome.settings({home181:{order:[2,2,1,8],hidden:[0,'x']}}),{order:[2,1,0,3],hidden:[0]});
});
test('library drafts are pinned, idempotent and preserve edited content and publication',async()=>{
 const db=await PGlite.create();
 try {
  await db.exec('create schema rp17_private; create table rp17_private.library_entries (id uuid primary key, content jsonb, attachment bytea)');
  const pins=['link','confirmed','review','review'].map((type,i)=>({type,id:crypto.randomUUID(),digest:String(i)}));
  const rows=pins.map(({id,digest},i)=>({id,digest,content:{scope:'DEB',published:true,...(i?{kind:'contact',mobile:'0000000'+i,title:'Test '+i}:{kind:'link',title:'Spielnotiz',url:'https://survey.questionstar.com/demo'})}}));
  const src={query:async()=>({rows})};
  const bytes=Buffer.from('%PDF-1.4 test'),sha256=createHash('sha256').update(bytes).digest('hex');
  const drafts=await stageLibrary(src,pins,[{bytes,sha256}]);
  assert.throws(()=>requireCompleteLibrary(drafts));
  assert.match(drafts[4].content.title,/SpD-Zusatzmeldung/);
  const fake=await stageLibrary(src,pins,Array(3).fill({bytes,sha256}));
  assert.throws(()=>requireCompleteLibrary(fake));
  assert.equal((await db.transaction(tx=>insertLibrary(tx,drafts))).inserted,5);
  await db.exec("update rp17_private.library_entries set content=content||'{\"title\":\"edited\",\"published\":true}' where content->>'kind'='link'");
  assert.equal((await db.transaction(tx=>insertLibrary(tx,drafts))).skipped,5);
  assert.equal((await db.query("select count(*) n from rp17_private.library_entries where content->>'published'='true' and content->>'title'='edited'")).rows[0].n,1);
  await assert.rejects(stageLibrary(src,pins,[{bytes,sha256:'wrong'}]));
  rows[1].digest='changed';await assert.rejects(stageLibrary(src,pins,[]));
 }finally{await db.close()}
});
test('authorized calendar only takes explicit roles and cannot replace local corrections',()=>{
 require('../assets/easyref17.js');
 const names=RefProCrew.calendar('HSR: Eva Beispiel\nLSR 1: Test, Tim\nLSR 2: Jörg Muster\nE-Mail: private@example.invalid','Tim Test');
 assert.deepEqual(names,{colleagues:'HSR Eva Beispiel; LSR Jörg Muster'});
 assert.deepEqual(RefProCrew.calendar('Kollegin Eva Beispiel ist dabei',''),{});
 const row={uid:'demo',home:'A',away:'B',date:'2026-10-13',status:'Eingeteilt',sequence17:2,...names};
 const game={id:'x',calendarUid:'demo',home:'A',away:'B',date:row.date,status:'Absolviert',fee:66,paid:true};
 const plan=g=>RefProEasyRef.plan([row],[g],content,()=>null,()=>true);
 const updated=RefProEasyRef.apply(plan(game),[game],null,content).games[0];
 assert.equal(updated.colleagues,names.colleagues);assert.equal(updated.fee,66);
 assert.equal(plan({...game,crewManual181:true,colleagues:'Korrektur'})[0].patch?.colleagues,undefined);
});
test('scoped pre-update snapshot decrypts and rejects corrupt storage before writes',async()=>{
 const {snapshotScope,hash}=await import('../scripts/update181/preflight.mjs');
 const pgp=await import('openpgp');
 const {privateKey,publicKey}=await pgp.generateKey({type:'ecc',curve:'curve25519Legacy',userIDs:[{name:'Synthetic test'}]});
 const fixture={query:async sql=>sql.includes('legal,registration')?{rows:[{legal:{privacy:'Example'},registration:'closed'}]}:{rows:[{content:{published:false},pdf:'fixture'}]}};
 let bytes;
 const vault={putIfAbsent:async(digest,data)=>{bytes=data},read:async()=>bytes};
 const info=await snapshotScope(fixture,pgp,publicKey,hash(publicKey),vault);
 assert.equal(hash(bytes),info.digest);
 const restored=await pgp.decrypt({message:await pgp.readMessage({binaryMessage:bytes}),decryptionKeys:await pgp.readPrivateKey({armoredKey:privateKey})});
 assert.equal(JSON.parse(restored.data).library[0].pdf,'fixture');
 await assert.rejects(snapshotScope(fixture,pgp,publicKey,hash(publicKey),{...vault,read:async()=>bytes.slice(0,-1)}));
});
test('activation refuses an unscheduled database and an unverified project',async()=>{
 const {prepareUsage,hash}=await import('../scripts/update181/preflight.mjs');
 const {assertDatabase}=await import('../scripts/update181/library.mjs');
 const {readFile}=await import('node:fs/promises');
 const privacy=await readFile(new URL('../supabase/release/texte/datenschutz.txt',import.meta.url),'utf8');
 assert.throws(()=>assertDatabase({connectionParameters:{host:'example.invalid'}},'test'));
 const db=await PGlite.create();
 try{
  await db.exec("create schema rp17_private; create table rp17_private.beta_settings (singleton boolean,registration text,legal jsonb);insert into rp17_private.beta_settings values(true,'closed','{}')");
  await assert.rejects(prepareUsage(db,hash('{}'),privacy,hash(privacy)));
  assert.equal((await db.query("select to_regclass('rp17_private.usage_day') as table_name")).rows[0].table_name,null);
  assert.deepEqual((await db.query('select legal from rp17_private.beta_settings')).rows[0].legal,{});
 }finally{await db.close()}
});
test('maintenance preflight blocks the frozen source and accepts only inert cutover guards',async()=>{
 const {requireOpenTarget}=await import('../scripts/update181/preflight.mjs');
 const db=await PGlite.create();
 try{
  await db.exec(`
   create role authenticated;
   create schema auth;
   create schema rp17_private;
   create schema rp18_stop;
   create table auth.users(id int);
   create table auth.identities(id int);
   create table rp17_private.workspaces(id int);
   create function rp17_private.active_user() returns boolean language sql as 'select true';
   create function public.rp17_profile() returns boolean language sql as 'select true';
   create function rp18_stop.guard() returns trigger language plpgsql as $$begin raise exception 'maintenance'; end$$;
   create trigger refpro018_stop after insert or update or delete on auth.users for each row execute function rp18_stop.guard();
   create trigger refpro018_stop after insert or update or delete on rp17_private.workspaces for each row execute function rp18_stop.guard();
  `);
  await assert.rejects(requireOpenTarget(db),/Datenbankfreigabe/);
  await db.exec('create or replace function rp18_stop.guard() returns trigger language plpgsql as $$begin return null; end$$');
  await requireOpenTarget(db);
  await db.exec('revoke execute on function rp17_private.active_user() from public,authenticated');
  await assert.rejects(requireOpenTarget(db),/Datenbankfreigabe/);
 }finally{await db.close()}
});
test('a transactional scheduler installation never replaces an existing job or targets another database',async()=>{
 const {ensureScheduler}=await import('../scripts/update181/preflight.mjs');
 for(const scenario of ['ready','new','other','occupied','timezone','absent']){
   const writes=[];
   const client={async query(sql){
     if(sql.startsWith('create'))return writes.push(sql);
     if(sql.includes('cron.job'))return {rows:[{n:scenario==='occupied'?1:0}]};
     return {rows:scenario==='absent'?[]:[{installed:scenario!=='new',utc:scenario!=='timezone',local_db:scenario!=='other'}]};
   }};
   if(['ready','new'].includes(scenario))await ensureScheduler(client);
   else await assert.rejects(ensureScheduler(client));
   assert.deepEqual(writes,scenario==='new'?['create extension pg_cron']:[]);
 }
});

test('official report integration uses the current colleague format and protects locked accounts and settled finances',async t=>{
 const {readSheet}=await import('../worker/report181.mjs');
 const {backfill}=await import('../worker/backfill181.mjs');
 const {readFile}=await import('node:fs/promises');
 const link='https://deb-online.live/spielbericht/?gameId=a87654b3-2b33-4f68-9880-55f6abc3bedb';
 const lines=['6 : 2','Team A','Spiel beendet','Team B','Spielstand','3:0','2:1','1:1','0:0','Geplantes Datum','13.12.26','Geplante Uhrzeit','18:45','1. Schiedsrichter','Test Self','2. Schiedsrichter','Ref Other','1. Linienrichter','Line One','2. Linienrichter','Line Two'].join('\n');
 const row=readSheet(lines,link);
 assert.equal(row.officials.length,4);
 assert.equal(readSheet(lines.replace('6 : 2','6 : 1'),link),null);
 const pg=new PGlite(); t.after(()=>pg.close());
 await pg.exec(`create role service_role;create role authenticated;create role anon;
 create schema rp17_private;create table public.rp_users(id uuid primary key,status text);
 create table rp17_private.workspaces(user_id uuid primary key,revision bigint,snapshot jsonb,updated_at timestamptz);`);
 await pg.exec(await readFile(new URL('../supabase/release/0181-results.sql',import.meta.url),'utf8'));
 await pg.exec(await readFile(new URL('../supabase/release/0181-results-role.sql',import.meta.url),'utf8'));
 await pg.exec(await readFile(new URL('../supabase/release/0181-history.sql',import.meta.url),'utf8'));
 const id=crypto.randomUUID(), game={id:'a',role:'Hauptschiedsrichter',date:row.date,officialKey17:row.key,officialId15:row.id,paid:true,fee:71};
 const add=async(uid,status,g)=>{
  await pg.query('insert into rp_users values ($1,$2)',[uid,status]);
  await pg.query('insert into rp17_private.workspaces values ($1,1,$2,now())',[uid,{db:{games:[g],profile:{name:'Test Self'}}}]);
 };
 await add(id,'active',game);
 await add(crypto.randomUUID(),'blocked',game);
 const manual=crypto.randomUUID();
 await add(manual,'active',{...game,colleagues:'Own Crew',resultManual15:true,result15:{hs:9,as:9}});
 const rpc=async(path,{body:b})=>(await (path.endsWith('candidates')?pg.query('select rp181_candidates() as value'):
  pg.query('select rp181_enrich($1,$2,$3) as value',[b.p_user,b.p_revision,b.p_changes]))).rows[0].value;
 const queue={fetch:async url=>url.endsWith('sheet')?Response.json({game:row}):Response.json({games:[{...row,officials:[]}]})};
 const run=()=>backfill(queue,rpc,Date.now(),true);
 assert.equal((await run()).changed,0);
 await pg.exec('update rp17_private.result_control181 set enabled=true,reports=true');
 const projected=(await rpc('candidates',{body:{}})).find(a=>a.user_id===id).games[0];
 assert.equal(projected.role,game.role);
 assert.ok(!('fee' in projected));
 await run();
 const rows=(await pg.query('select user_id,revision::int,snapshot from rp17_private.workspaces')).rows;
 const enriched=rows.find(x=>x.user_id===id).snapshot.db.games[0];
 assert.equal(enriched.result15.hs,6);
 assert.equal(enriched.result15.periods,'3:0 · 2:1 · 1:1');
 assert.equal(enriched.colleagues,'HSR Ref Other; LSR Line One; LSR Line Two');
 assert.equal(enriched.fee,71);assert.equal(enriched.paid,true);
 const own=rows.find(x=>x.user_id===manual).snapshot.db.games[0];
 assert.equal(own.result15.hs,9);assert.equal(own.colleagues,'Own Crew');
 assert.equal(rows.find(x=>![manual,id].includes(x.user_id)).revision,1);
 assert.equal((await run()).changed,0);
 assert.equal(await rpc('enrich',{body:{p_user:id,p_revision:1,p_changes:{a:{fee:12}}}}),-1);
});

test('private backfill activation verifies a fresh recoverable workspace and independent report evidence',async t=>{
 const {activateBackfill,hash}=await import('../scripts/update181/preflight.mjs');
 const {schemaDigest}=await import('../scripts/update181/release.mjs');
 const pgp=await import('openpgp');
 const {publicKey,privateKey}=await pgp.generateKey({type:'ecc',curve:'curve25519Legacy',userIDs:[{name:'Test'}]});
 const db=await PGlite.create();t.after(()=>db.close());
 await db.exec(`create role authenticated;create schema auth;create schema rp17_private;
   create table auth.users(id int);create table auth.identities(id int);
   create function rp17_private.active_user() returns boolean language sql as 'select true';
   create function public.rp17_profile() returns boolean language sql as 'select true';
   create table rp17_private.workspaces(user_id int, revision bigint, snapshot jsonb);
   insert into rp17_private.workspaces values(1,1,'{"value":9007199254740993}');
   create table rp17_private.beta_settings(singleton boolean,registration text);
   insert into rp17_private.beta_settings values(true,'closed');
   create table rp17_private.result_control181(singleton boolean,enabled boolean,reports boolean);
   insert into rp17_private.result_control181 values(true,false,false)`);
 const project='ricpnsfulcepzcseylnm',commit='a'.repeat(40);
 const schema=await schemaDigest('enabled','disabled');
 const target={connectionParameters:{host:'db.'+project+'.supabase.co',database:'postgres',ssl:{rejectUnauthorized:true}},
   connection:{stream:{authorized:true}},query:(...args)=>db.query(...args)};
 const approval={project,commit,schema,action:'start-0181',expires:Date.now()+60000,easyref:'disabled',reports:false};
 const live={schema,commit,version:'0.18.1',domain:'ref-pro.de',ready:true,results:true,crewAuthorized:true};
 let bytes;
 const vault={putIfAbsent:async(id,data)=>{bytes=data},read:async()=>bytes};
 const run=opts=>activateBackfill({target,approval,pgp,operator:publicKey,operatorDigest:hash(publicKey),vault,verifyRelease:async()=>live,...opts});
 await assert.rejects(run({approval:{...approval,reports:true}}));
 await assert.rejects(run({verifyRelease:async()=>({...live,ready:false})}));
 assert.equal(bytes,undefined);
 await assert.rejects(run({vault:{...vault,read:async()=>bytes.slice(0,-1)}}));
 await assert.rejects(run({vault:{...vault,read:async()=>{
   await db.query('update rp17_private.workspaces set revision=revision+1');
   return bytes;
 }}}));
 const control=async()=>(await db.query('select enabled,reports from rp17_private.result_control181')).rows[0];
 assert.deepEqual(await control(),{enabled:false,reports:false});
 const receipt=await run();
 assert.equal(hash(bytes),receipt.digest);
 const opened=await pgp.decrypt({message:await pgp.readMessage({binaryMessage:bytes}),decryptionKeys:await pgp.readPrivateKey({armoredKey:privateKey})});
 assert.match(opened.data,/9007199254740993/);
 assert.equal(JSON.parse(opened.data).rows[0].revision,2);
 assert.deepEqual(await control(),{enabled:true,reports:false});
 await assert.rejects(run());
});

test('incomplete archive needs unique sheet, own identity and consistent role, missing time is not a wildcard',async()=>{
 const {backfill}=await import('../worker/backfill181.mjs');
 const date='2026-10-12', now=Date.parse('2026-12-20T01:00Z');
 const id=crypto.randomUUID(),report='https://deb-online.live/spielbericht/?gameId='+id;
 const row={id,report,date,home:'Heim',away:'Gast',city:'Teststadt',league:'DNL',hs:2,as:1,status:'Beendet',periods:'1:0 · 1:1 · 0:0'};
 const game={id:'entry',date,league:row.league,city:row.city,role:'Linienrichter'};
 const officials=[{name:'Test Self',role:'LSR'},{name:'Ref Other',role:'HSR'}];
 const simulate=async (g,extra=[],roster=officials)=>{
   const patches=[];
   let requests=0;
   const queue={fetch:async(url,opts)=>{
     if(url.endsWith('cached'))return Response.json({games:[]});
     if(url.endsWith('history'))return Response.json({windows:[{key:RefProHistoryMatch.windowFor(g).key,
       games:[row,...extra],state:'queued'}]});
     assert.ok(url.endsWith('sheet'));requests++;
     assert.equal(JSON.parse(opts.body).url,report);
     return Response.json({game:{...row,officials:roster}});
   }};
   const stats=await backfill(queue,async(path,{body})=>{
     if(path.endsWith('candidates'))return [{user_id:'test',revision:1,games:[g],self:'Self Test',reports:true}];
     patches.push(body.p_changes.entry);return 1;
   },now,true);
   return {patches,requests,stats};
 };
 const ok=await simulate(game);
 assert.equal(ok.stats.changed,1);
 assert.equal(ok.patches[0].result15.source,report);
 assert.equal(ok.patches[0].colleagues,'HSR Ref Other');
 assert.equal((await simulate({...game,role:'Hauptschiedsrichter'})).stats.changed,0);
 assert.equal((await simulate(game,[],officials.slice(1))).stats.changed,0);
 assert.equal((await simulate({...game,city:'Andere Stadt'})).requests,0);
 const second=crypto.randomUUID();
 assert.equal((await simulate(game,[{...row,id:second,report:report.replace(id,second)}])).requests,0);
 assert.equal((await simulate(game,[{...row,hs:5}])).requests,0);
});

test('linked report outside cache can supply a missing score and crew without editing finances',async()=>{
 const {backfill}=await import('../worker/backfill181.mjs');
 const id=crypto.randomUUID(),source='https://deb-online.live/spielbericht/?gameId='+id;
 const fixture={date:'2026-10-12',time:'15:45',home:'Heim',away:'Gast'};
 const game={id:'a',officialId15:id,linkedReport:source,...fixture,paid:true,fee:57};
 const row={id,report:source,...fixture,status:'Beendet',hs:3,as:0,periods:'1:0 · 1:0 · 1:0',
   officials:[{name:'Test Self',role:'HSR'},{name:'Line Other',role:'LSR'}]};
 const queue={fetch:async url=>url.endsWith('sheet')?Response.json({game:row}):Response.json({games:[]})};
 let patch;
 const run=()=>backfill(queue,async(path,{body})=>{
   if(path.endsWith('candidates'))return [{games:[game],reports:true,self:'Test Self'}];
   patch=body.p_changes.a;return 1;
 },Date.parse('2026-12-20T03:00Z'),true);
 assert.equal((await run()).changed,1);
 assert.equal(patch.result15.hs,3);
 assert.equal(patch.colleagues,'LSR Line Other');
 assert.ok(!('fee' in patch || 'paid' in patch));
 row.home='Anderes Team';
 assert.equal((await run()).changed,0);
});

test('official score can precede the breakdown and never replaces an existing score',async()=>{
 const {changesFor}=await import('../worker/backfill181.mjs');
 const id=crypto.randomUUID(),report='https://deb-online.live/spielbericht/?gameId='+id;
 const row={date:'2026-09-11',time:'19:30',home:'Heim',away:'Gast',report,id,hs:3,as:1,status:'Beendet'};
 const idx=()=>RefProSchedule.index([RefProScheduleData.feed({games:[row]})]);
 const game={id:'a',officialId15:id,date:row.date,crewKnown:true};
 const now=Date.parse('2026-12-20T03:00Z');
 const patch=changesFor([game],idx(),now).a;
 assert.equal(patch.result15.hs,3);
 Object.assign(game,patch);
 row.periods='1:0 · 1:0 · 1:1';
 assert.equal(changesFor([game],idx(),now).a.result15.periods,row.periods);
 assert.ok(!changesFor([{...game,resultManual15:true}],idx(),now).a);
 row.hs=4;
 assert.ok(!changesFor([game],idx(),now).a);
});

test('Excel history links independently from final and crew, protects settlement and manual fields in PostgreSQL',async t=>{
 const {backfill}=await import('../worker/backfill181.mjs');
 const {readFile}=await import('node:fs/promises');
 const pg=new PGlite(); t.after(()=>pg.close());
 await pg.exec(`create role service_role;create role authenticated;create role anon;
 create schema rp17_private;create table public.rp_users(id uuid primary key,status text);
 create table rp17_private.workspaces(user_id uuid primary key,revision bigint,snapshot jsonb,updated_at timestamptz);`);
 for(const name of ['results','results-role','history','history'])
   await pg.exec(await readFile(new URL('../supabase/release/0181-'+name+'.sql',import.meta.url),'utf8'));
 const id=crypto.randomUUID(),date='2026-10-10',now=Date.parse('2026-12-20T08:17:00Z');
 const legacy={id:'local',date,league:'DNL',historyImport17:'file',city:'Muenchen',role:'LSR',paid:true,km:21,fee:71,notes:'kept'};
 await pg.query('insert into rp_users values ($1,$2)',[id,'active']);
 await pg.query('insert into rp17_private.workspaces values ($1,1,$2,now())',[id,{db:{games:[legacy],profile:{name:'Test Self'}}}]);
 await pg.exec('update rp17_private.result_control181 set enabled=true,reports=true');
 const fixture=()=>pg.query('select snapshot,revision::int from rp17_private.workspaces').then(r=>r.rows[0]);
 const gid=crypto.randomUUID(),report='https://deb-online.live/spielbericht/?gameId='+gid;
 const row={id:gid,date,report,time:'13:00',city:'München',home:'EHC München',away:'Gast',league:'DEB U20',status:'Geplant'};
 let writes=0,roster=[];
 const rpc=async(path,{body:b})=>{
   if(path.endsWith('candidates'))return (await pg.query('select rp181_candidates() as value')).rows[0].value;
   writes++;
   return (await pg.query('select rp181_enrich($1,$2,$3) as value',[b.p_user,b.p_revision,b.p_changes])).rows[0].value;
 };
 const queue={fetch:async url=>{
   if(url.endsWith('cached'))return Response.json({games:[]});
   if(url.endsWith('sheet'))return Response.json({game:{...row,officials:roster}});
   return Response.json({windows:[{key:RefProHistoryMatch.windowFor(legacy).key,state:'queued',scheduleComplete:true,games:[row]}]});
 }};
 const run=()=>backfill(queue,rpc,now,true);
 assert.equal((await run()).changed,1);
 let g=(await fixture()).snapshot.db.games[0];
 assert.equal(g.officialImportLink17,report);assert.equal(g.home,row.home);assert.equal(g.away,row.away);
 assert.equal(g.result15,undefined);assert.equal(g.colleagues,undefined);
 Object.assign(row,{status:'Beendet',hs:3,as:1,periods:'1:0 · 1:0 · 1:1'});
 assert.equal((await run()).changed,1);
 g=(await fixture()).snapshot.db.games[0];
 assert.equal(g.result15.source,report);assert.equal(g.result15.periods,row.periods);
 roster=[{name:'Self Test',role:'LSR'},{name:'Other Test',role:'HSR'}];
 assert.equal((await run()).changed,1);
 g=(await fixture()).snapshot.db.games[0];
 assert.equal(g.colleagues,'HSR Other Test');assert.equal(g.officialRole181,'LSR');
 assert.equal(RefProCrew.ranking([g],'Test Self')[0].HSR,1);
 for(const [k,v] of Object.entries(legacy))assert.deepEqual(g[k],v);
 assert.equal((await run()).changed,0);assert.equal(writes,3);
 const before=await fixture();
 assert.equal(await rpc('enrich',{body:{p_user:id,p_revision:before.revision,p_changes:{local:{
   officialId15:gid,officialKey17:g.officialKey17,officialImportLink17:report,home:'Other',km:0,fee:1,notes:'lost',paid:false}}}}),0);
 assert.deepEqual(await fixture(),before);
 // Send the roster alone, with an empty archive and an unusable period table.
 const locked={...g,resultManual15:true};
 for(const k of ['crewSource181','colleagues','officialRole181'])delete locked[k];
 await pg.query("update rp17_private.workspaces set snapshot=jsonb_set(snapshot,'{db,games,0}',$1::jsonb),revision=revision+1",[locked]);
 const sheets={fetch:async url=>url.endsWith('sheet')?
   Response.json({game:{id:gid,date,report,home:row.home,away:row.away,officials:roster,rosterOnly:true}}):
   Response.json({games:[],windows:[]})};
 assert.equal((await backfill(sheets,rpc,now,true)).changed,1);
 assert.deepEqual((await fixture()).snapshot.db.games[0],{...locked,crewSource181:g.crewSource181,colleagues:g.colleagues,officialRole181:g.officialRole181});
 assert.equal((await backfill(sheets,rpc,now,true)).changed,0);
});

test('historic result without a location uses official sheet site, rejects wrong venue, stores no names in location cache',async()=>{
 const {backfill}=await import('../worker/backfill181.mjs');
 const date='2026-10-12', id=crypto.randomUUID(),report='https://deb-online.live/spielbericht/?gameId='+id;
 const row={id,report,date,home:'Heim',away:'Gast',league:'DNL',hs:2,as:1,status:'Beendet',periods:'1:0 · 1:1 · 0:0'};
 const game={id:'entry',date,league:'DEB U20',city:'Teststadt',role:'LSR',imported181:true};
 const second={...row,id:crypto.randomUUID(),city:game.city};
 second.report=report.replace(id,second.id);
 const simulate=async (venue,extra=[],officials=[])=>{
   const sites=new Map();sites.put=sites.set;let patch;
   const queue={fetch:async url=>{
     if(url.endsWith('cached'))return Response.json({games:[]});
     if(url.endsWith('history'))return Response.json({windows:[{key:RefProHistoryMatch.windowFor(game).key,
       games:[row,...extra],state:'available',from:date,to:date}]});
     return Response.json({game:{...row,venue,officials}});
   }};
   await backfill(queue,async(path,{body})=>{
     if(path.endsWith('candidates'))return [{games:[game],self:'Self Test',reports:true}];
     patch=body.p_changes.entry;return 1;
   },Date.parse('2026-12-20T08:17Z'),true,sites);
   assert.doesNotMatch(JSON.stringify([...sites]),/officials|Other Test|Self Test/);
   return patch;
 };
 const crew=[{name:'Test Self',role:'LSR'},{name:'Other Test',role:'HSR'}];
 assert.equal((await simulate('Teststadt')).result15.hs,2);
 assert.equal(await simulate('Anderswo'),undefined);
 assert.equal(await simulate('Teststadt',[second]),undefined);
 assert.equal((await simulate('Teststadt',[second],crew)).colleagues,'HSR Other Test');
 assert.equal(await simulate('Teststadt',[second],[{name:'Test Self',role:'HSR'},crew[1]]),undefined);
 assert.equal(RefProHistoryMatch.windowFor({date,league:'BEV Frauen'}).age,'frauen');
 assert.equal(RefProHistoryMatch.windowFor({date,league:'BEV U20'}).org,'BEV');
});

test('recorded official schedule and results support independent history searches',async()=>{
 const {legacyFixtures}=await import('../worker/legacy-schedule.mjs');
 const directory=RefProClubs.withDefaults({});
 for(const mode of ['schedule','results']){
   const raw=require('./fixtures/deb-live-22653-'+mode+'.json');
   const games=legacyFixtures(raw,{url:raw.sourceUrl,org:'DEB',league:'DNL',age:'U20',division:'Division 1',season:2026},[],mode==='results');
   const index=RefProSchedule.index([{games,officialRolling:true}]);
   assert.equal(games.length,mode==='schedule'?68:44);
   for(const g of games){
     const entry={date:g.date,league:'DNL',...(mode==='schedule'?{city:g.city||g.venue}:{home:g.home,away:g.away})};
     if(mode==='schedule')index.historyWindows=new Map([[RefProHistoryMatch.windowFor(entry).key,{scheduleComplete:true,games}]]);
     else entry.city='Teststadt';
     const answer=RefProHistoryMatch.inspect(entry,index,directory);
     assert.ok(answer.row && answer.row.id===g.id);
   }
 }
});

test('rotates DNL, Oberliga and U17 without times across accounts, independently of sheet quota',async()=>{
 const {backfill}=await import('../worker/backfill181.mjs');
 const make=(league,i)=>({id:league+i,date:'2026-'+String(8+i%5).padStart(2,'0')+'-'+String(10+Math.floor(i/5)),
   imported181:true,league,city:league+' Testort',km:100,fee:182});
 const games=[...Array.from({length:18},(_,i)=>make('DNL',i)),...Array.from({length:17},(_,i)=>make('Oberliga',i)),
   ...Array.from({length:10},(_,i)=>make('U17',i)),make('BEV U20',0),make('BYL',1),make('BYL',2),make('U15',3)];
 const accounts=[{games:[make('U13',0),make('U11',1)],user_id:'other'},{games,user_id:'large'}];
 const archive=new Map();
 for(const a of accounts)for(const g of a.games){
   const {key}=RefProHistoryMatch.windowFor(g), id=crypto.randomUUID();
   if(!archive.has(key))archive.set(key,[]);
   archive.get(key).push({id,report:'https://deb-online.live/spielbericht/?gameId='+id,date:g.date,
     league:g.league,city:g.city,home:'Heim',away:'Gast',hs:2,as:1,status:'Beendet',periods:'1:0 · 1:1 · 0:0'});
 }
 const queue={fetch:async(url,params)=>{
   if(url.endsWith('cached'))return Response.json({games:[]});
   assert.ok(url.endsWith('history'));
   const {windows,dates}=JSON.parse(params.body);assert.ok(windows.length<=8);
   return Response.json({windows:windows.map(({key})=>({key,scheduleComplete:true,state:'available',
     games:archive.get(key).filter(g=>dates.includes(g.date))}))});
 }};
 const call=async(path,{body})=>{
   if(path.endsWith('candidates'))return accounts.reverse();
   const a=accounts.find(a=>a.user_id===body.p_user);
   for(const [id,patch] of Object.entries(body.p_changes)){
     assert.ok(!('fee' in patch || 'km' in patch || 'colleagues' in patch));
     Object.assign(a.games.find(g=>g.id===id),patch);
   }
   return Object.keys(body.p_changes).length;
 };
 for(let i=0;i<8;i++)await backfill(queue,call,Date.UTC(2026,11,21,i),false);
 assert.equal(games.filter(g=>g.officialId15 && g.home && g.away && g.result15?.hs===2 && g.fee===182).length,49);
});

test('one verified canonical report fills roles for a linked import without clock or colleagues',async()=>{
 const {backfill}=await import('../worker/backfill181.mjs');
 const {readSheet}=await import('../worker/report181.mjs');
 const id=crypto.randomUUID(),date='2026-10-10',report='https://deb-online.live/spielbericht/?gameId='+id+'&divisionId=123';
 const g={id:'old',date,league:'DNL',officialId15:id,home:'Heim',away:'Gast',imported181:true,city:'Berlin'};
 const row=readSheet(['2:1','Heim','Spiel beendet','Gast','Spielstand','1:0','1:1','0:0','Geplantes Datum','10.10.26','Ort','Berlin','HSR 1: Test, Elli','LSR 2: Person, Max'].join('\n'),report);
 let patch,requests=0;
 const queue={fetch:async url=>{
   if(url.endsWith('cached'))return Response.json({games:[{...row,officials:[],report:'https://deb-online.live/spielbericht/?divisionId=123&gameId='+id}]});
   if(url.endsWith('history'))return Response.json({windows:[]});
   requests++;return Response.json({game:row});
 }};
 await backfill(queue,async(path,{body})=>{
   if(path.endsWith('candidates'))return [{games:[g],self:'Max Person',reports:true}];
   patch=body.p_changes.old;return 1;
 },Date.UTC(2026,11,21),true);
 assert.equal(requests,1);assert.equal(patch.officialRole181,'LSR');assert.equal(patch.colleagues,'HSR Elli Test');
});

test('0.19 independent report queue fills an already settled game without a usable score table',async()=>{
 const {backfill}=await import('../worker/backfill181.mjs');
 const {readRoster}=await import('../worker/report181.mjs');
 const id=crypto.randomUUID(),report='https://deb-online.live/spielbericht/?gameId='+id;
 const text=['3:2','Heim','Spiel beendet','Gast','Geplantes Datum','10.11.26','HSR1: Test, Elli','2. Linienrichter','Max Person'].join('\n');
 const sheet=readRoster(text,report);
 assert.equal(sheet.rosterOnly,true);
 assert.equal(readRoster(text.replace('Spiel beendet','Läuft'),report),null);
 assert.equal(readRoster(text.replace('Max Person','Test, Elli'),report),null);
 const base={id:'old',officialKey17:sheet.key,officialId15:id,date:sheet.date,league:'U17',role:'LSR',home:'Heim',away:'Gast',
   resultManual15:true,result15:{status:'Beendet',hs:3,as:0,periods:'1:0 · 1:0 · 1:0',source:report},paid:true,fee:71,km:18};
 async function run(change={},self='Max Person',accounts=true){
   let writes=[],reads=0;
   const queue={fetch:async(url,opt)=>{
     if(url.endsWith('cached'))return Response.json({games:[]});
     if(url.endsWith('history'))return Response.json({windows:[]});
     reads++;
     assert.deepEqual(JSON.parse(opt.body).urls,[report]);
     return Response.json({game:sheet});
   }};
   await backfill(queue,async(path,{body})=>{
     if(path.endsWith('candidates'))return [{games:[{...base,...change}],reports:accounts,self}];
     writes.push(body.p_changes.old);return 1;
   },Date.UTC(2026,11,22),true);
   assert.ok(reads<=1);
   return writes;
 }
 const crew={officialId15:id,officialKey17:sheet.key,colleagues:'HSR Elli Test',crewSource181:'HSR Elli Test',officialRole181:'LSR'};
 assert.deepEqual(await run(),[crew]);
 assert.deepEqual(await run({result15:null,linkedReport:report,imported181:true}),[crew]);
 assert.deepEqual(await run({result15:null,officialImportLink17:report,imported181:true}),[crew]);
 for(const g of [{crewKnown:true},{crewManual181:true},{role:'HSR'},{away:'Anderer Verein'},{date:'2026-11-09'},
   {historyOfficialDismissed17:true},{officialRecheck17:true},{officialId15:crypto.randomUUID()}])assert.deepEqual(await run(g),[]);
 assert.deepEqual(await run({},'Unbekannt Test'),[]);
 assert.deepEqual(await run({},'Max Person',false),[]);
});
test('0.19 common filters, club identity and shared game detail retain only eligible appearances',()=>{
 require('../assets/statistics18.js');
 const groups=RefProStatistics.categories;
 for(const league of ['DNL','U20','DEB DNL Division 2'])assert.ok(groups({league}).includes('DNL/U20'));
 for(const league of ['U17','DNL','U15'])assert.ok(groups({league}).includes('Nachwuchs gesamt'));
 assert.ok(!groups({league:'Oberliga'}).includes('Nachwuchs gesamt'));
 assert.ok(groups({league:'BEV Bayernliga'}).includes('Bayernliga'));
 const first={id:'a',officialId15:'one',colleagues:'HSR Sam Beispiel; LSR Test Muster; LSR Test Muster'};
 const second={...first,id:'b',officialId15:'two',colleagues:'HSR Muster, Test'};
 const rows=RefProCrew.ranking([first,{...first,id:'dup'},second],'Sam Beispiel');
 assert.equal(rows.length,1);assert.equal(rows[0].count,2);
 assert.deepEqual(rows[0].games.map(x=>x.game.id),['a','b']);
 assert.equal(RefProCrew.ranking([first,second],'Sam Beispiel','LSR')[0].games.length,1);
});

test('archived finals can prove a unique class and rink without a start time or crew',async()=>{
 const {backfill}=await import('../worker/backfill181.mjs');
 const date='2026-10-10',id=crypto.randomUUID(),report='https://deb-online.live/spielbericht/?gameId='+id;
 const record={id:'legacy',date,league:'BEV U20',city:'Testort',imported181:true,fee:88};
 const row={id,report,date,home:'Heim',away:'Gast',league:'U20',org:'BEV',age:'U20',status:'Beendet',hs:2,as:1,periods:'1:0 · 1:1 · 0:0'};
 async function run(resultsComplete,city,officials=[]){
   let saved;
   await backfill({fetch:async url=>{
     if(url.endsWith('cached'))return Response.json({games:[]});
     if(url.endsWith('history'))return Response.json({windows:[{key:RefProHistoryMatch.windowFor(record).key,state:'queued',resultsComplete,games:[row]}]});
     return Response.json({game:officials.length?{id,report,date,home:row.home,away:row.away,rosterOnly:true,city,officials}:{...row,city}});
   }},async(path,{body})=>{
     if(path.endsWith('candidates'))return [{games:[record],reports:true,self:'Elli Test'}];
     saved=body.p_changes.legacy;return 1;
   },Date.parse('2026-12-19T13:17Z'),true);
   return saved;
 }
 assert.equal(await run(false,'Testort'),undefined);
 assert.equal(await run(true,'Anderswo'),undefined);
 const result=await run(true,'Testort');
 assert.equal(result.home,'Heim');assert.equal(result.result15.hs,2);
 assert.ok(!('fee' in result || 'colleagues' in result));
 const crew=await run(true,'Testort',[{name:'Test, Elli',role:'LSR'},{name:'Änne Test',role:'HSR'},{name:'Max Beispiel',role:'LSR'}]);
 assert.equal(crew.officialRole181,'LSR');assert.equal(crew.result15.hs,2);
 assert.deepEqual(RefProCrew.ranking([crew,crew],'Elli Test').map(p=>p.count),[1,1]);
 assert.equal(RefProCrew.key('A\u0308nne Test'),RefProCrew.key('Test, Aenne'));
});
test('a comment in the matchup column stays a note',()=>{
 const {game}=RefProImport.parseRow(['12.12.2026','Derby – Achtung!','Text'],{date:0,pairing:1,notes:2},{headings:['Datum','Spiel','Notizen'],today:'2026-12-19',content});
 assert.ok(!game.home&&!game.away);
 assert.match(game.notes,/Derby/);assert.match(game.notes,/Text/);
});

test('German decisions retain exactly three periods and a separate decider',()=>{
 for(const [finish,field] of [['n. V.','overtime'],['n.P.','shootout']]){
   const id=crypto.randomUUID(),row=RefProScheduleData.row({id,report:'https://deb-online.live/spielbericht/?gameId='+id,date:'2026-10-10',home:'Heim',away:'Gast',
     status:'Beendet',hs:2,as:1,periods:'(1:0, 0:1, 0:0, 1:0)',finish});
   assert.equal(row.periods,'1:0 · 0:1 · 0:0');assert.equal(row[field],'1:0');
 }
});

test('Public portal links, decisions and independent named officials',async()=>{
  const {fixture,parsePortalReport}=await import('../worker/portal190.mjs');
  const id='12345678-1234-1234-1234-123456789abc';
  const base='https://deb-online.live/?hl_div=123&hl_game='+id;
  const url=base+'&hl_test=42';
  const old='https://deb-online.live/spielbericht/?gameId='+id+'&divisionId=123';
  assert.equal(RefProScheduleData.reportHref(old),base);
  assert.equal(RefProScheduleData.gameLink(url).url,url);
  for(const bad of [url+'&hl_div=1',url+'&redirect=x',base+'#x',base.replace('live/','live.invalid/')])
    assert.equal(RefProScheduleData.gameLink(bad),null);
  const raw={id,home:'Heim',away:'Gast',venue:'Stadt - Halle',date:'Sat, 01/08/2026',test:'42',score:'3 : 2',periods:'(1:0,1:1,0:1,0:0,1:0)'};
  const item=fixture(raw,'123',true);
  assert.equal(item.shootout,'1:0');
  assert.equal(item.report,url);
  assert.equal(fixture({...raw,periods:'(1:0,1:1,0:1,1:0)'},'123',true).overtime,'1:0');
  assert.equal(fixture({...raw,score:'5 : 2'},'123',true).hs,undefined);
  assert.equal(fixture({...raw,score:'Cancelled'},'123',true).status,'Abgesagt');
  const r={url,teams:[raw.home,raw.away],top:'Friendly Final score · Sat, 01/08/2026 · 14:30',score:'3:2',periods:'1:0 | 1:1 | 1:1',
    labels:[['1. Schiedsrichter','Test, Eva'],['2. Schiedsrichter',''],['1. Linienrichter','Max Muster'],['2. Linienrichter','Tim Beispiel'],['Trainer','Falsche Person']]};
  const sheet=parsePortalReport(r,url);
  assert.equal(sheet.officials.length,3);
  assert.equal(RefProCrew.teammates(sheet,'Muster Max'),'HSR Eva Test; LSR Tim Beispiel');
  assert.equal(parsePortalReport(r,base),null);
  assert.equal(parsePortalReport({...r,periods:''},url).rosterOnly,true);
  for(const people of ['Eva Test','Eva Test, Tom Test']){
    const report=parsePortalReport({...r,labels:[['Referees:',people],['Linespersons:',people.includes(',')?'Max Muster, Tim Beispiel':'Max Muster']]},url);
    assert.equal(report.officials.length,people.includes(',')?4:2);
  }
  assert.equal(parsePortalReport({...r,labels:[['Referees:','Test, Muster']]},url).officials,undefined);
  const a=RefProScheduleData.row({...item,league:'DNL',division:'Gruppe A'});
  const b=RefProScheduleData.row({...item,league:'DNL',division:'Gruppe B',report:url.replace('div=123','div=456')});
  assert.equal(RefProSchedule.index([{games:[a,b]}]).conflicts.size,0);
  assert.equal(RefProSchedule.index([{games:[a,{...b,hs:5}]}]).conflicts.size,1);
});

test('roster backfill recovers the published friendly link from the verified fixture',async()=>{
 const {backfill}=await import('../worker/backfill181.mjs');
 const id='12345678-4321-4321-8321-000000000001',date='2026-11-10';
 const legacy='https://deb-online.live/spielbericht/?gameId='+id+'&divisionId=123';
 const report='https://deb-online.live/?hl_div=123&hl_game='+id+'&hl_test=42';
 const row={id,date,report,home:'Heimverein',away:'Gastverein',league:'DNL',org:'DEB',
   status:'Beendet',hs:2,as:1,periods:'1:0 · 1:0 · 0:1'};
 const game={id:'own',date,home:row.home,away:row.away,role:'LSR',league:row.league,officialId15:id,
   officialImportLink17:legacy,fee:71,paid:true,resultManual15:true};
 async function run(cached,expected,record=game){
   const writes=[];
   const queue={fetch:async(url,{body}={})=>{
     if(url.endsWith('cached'))return Response.json({games:[cached]});
     if(url.endsWith('history'))return Response.json({windows:[]});
     assert.equal(JSON.parse(body).url,expected);
     return Response.json({game:expected===report?{...row,officials:[
       {name:'Max Beispiel',role:'LSR'},{name:'Eva Muster',role:'HSR'}
     ]}:null});
   }};
   await backfill(queue,async(path,{body})=>{
     if(path.endsWith('candidates'))return [{games:[record],reports:true,self:'Max Beispiel'}];
     writes.push(body.p_changes.own);return 1;
   },Date.UTC(2026,11,28),true);
   return writes;
 }
 assert.deepEqual(await run(row,report),[{officialId15:id,officialKey17:'deb-online.live:'+id,officialLeague17:'DNL',
   officialRole181:'LSR',colleagues:'HSR Eva Muster',crewSource181:'HSR Eva Muster'}]);
 assert.deepEqual(await run({...row,date:'2026-11-11'},legacy),[]);
 assert.deepEqual(await run({...row,away:'Anderer Verein'},legacy),[]);
 assert.deepEqual(await run(row,legacy,{...game,date:'2027-01-01'}),[]);
});
