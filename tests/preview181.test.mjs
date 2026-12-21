import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,devices} from 'playwright';
import {existsSync} from 'node:fs';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {build} from '../scripts/update181/build.mjs';
test('private demonstration · widgets, calendar, library, usage, installed offline shell', {timeout:70000},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'rp181-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const site=await build(join(dir,'demo'),{demo:true});
 const server=createServer(async(req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  const path=pathname.slice(6)+(pathname.endsWith('/')?'index.html':'');
  if(!pathname.startsWith('/v181/')||!Object.hasOwn(site.sums,path))return res.writeHead(404).end();
  const ext=path.split('.').pop();
  res.setHeader('Content-Type',({html:'text/html; charset=utf-8',js:'application/javascript',css:'text/css',json:'application/json'})[ext]||'image/png');
  res.end(await readFile(join(site.pages,path)));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
 const url='http://127.0.0.1:'+server.address().port+'/v181/';
 const b=await chromium.launch({executablePath:process.env.REFPRO_CHROMIUM||(existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined),args:['--no-sandbox']});t.after(()=>b.close());
 for(const device of [devices['iPhone 13'],{viewport:{width:1280,height:890}}]){
  const c=await b.newContext(device),page=await c.newPage();
  page.setDefaultTimeout(6500);
  const errors=[],outside=[];
  page.on('pageerror',e=>errors.push(e.message));
  c.on('request',req=>{if(/^https?:/.test(req.url())&&!req.url().startsWith(url))outside.push(req.url())});
  // Establish the fixture clock before the first schedule cache read.
  await page.clock.setFixedTime(new Date('2026-12-18T09:00:00Z'));
  await page.goto(url);
  await page.getByText('Demo öffnen',{exact:true}).click();
  await page.locator('#rp181-home summary').click();
  await page.locator('#rp181-home input').first().uncheck();
  await page.locator('#rp181-home button').nth(1).click();
  assert.deepEqual(await page.evaluate(()=>db.profile.home181),{order:[1,0,2,3],hidden:[0]});
  await page.getByText('Nächster Einsatz',{exact:true}).waitFor();
  const calendar=await page.evaluate(()=>calendarRows17('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:demo181\nDTSTART:20261013T180000\nSUMMARY:Heim - Gast\nDESCRIPTION:Liga: DEB Oberliga\\nHSR: Eva Beispiel\nEND:VEVENT\nEND:VCALENDAR')[0]);
  assert.equal(calendar.league,'DEB Oberliga');assert.equal(calendar.colleagues,'HSR Eva Beispiel');assert.notEqual(calendar.role,'Hauptschiedsrichter');
  await page.locator('#nav').getByRole('button',{name:'Mehr'}).click();
  await page.getByRole('button',{name:/Regelwerk/}).first().click();
  const library=page.locator('#rp-private-library');
  await library.locator('input[type=search]').fill('mueller');
  await library.locator('a[href^="tel:"]').waitFor();
  assert.equal(await library.locator('[data-library-row]:visible').count(),1);
  await library.locator('input[type=search]').fill('');
  await library.locator('[data-category]').selectOption('Spielberichte');
  await c.route('https://demo.invalid/v181/version.json',route=>route.fulfill({json:{version:site.version}}));
  const opened=c.waitForEvent('page');await library.locator('a[target="_blank"]').click();
  const tab=await opened;await tab.waitForLoadState();assert.equal(tab.url(),'https://demo.invalid/v181/version.json');await tab.close();
  await page.getByRole('button',{name:/Statistik/}).first().click();
  await page.locator('.rp181-crew .rank19').first().waitFor();
  const stats=page.locator('#rp181-stats');
  await stats.locator('summary').click();
  await stats.locator('input').first().uncheck();
  await stats.getByRole('button',{name:'Honorar · absolviert nach oben',exact:true}).click();
  assert.equal(await page.locator('.rp18-kpi').count(),8);
  assert.equal(await page.locator('.rp18-kpi span').first().innerText(),'Honorar · absolviert');
  assert.deepEqual(await page.evaluate(()=>db.profile.stats181),{order:[0,2,1,3,4,5,6,7,8],hidden:[0]});
  assert.deepEqual(await page.evaluate(()=>db.profile.home181.hidden),[0]);
  assert.equal(await page.locator('.rp181-crew .rank19').count(),2);
  await page.locator('.rp181-crew select').selectOption('LSR');
  assert.equal(await page.locator('.rp181-crew .rank19').count(),1);
  await page.locator('.rp181-crew .rank19').first().click();
  assert.ok(await page.locator('#modal .menu19').count());
  await page.locator('#modal').getByRole('button',{name:'Schließen',exact:true}).last().click();
  for(const name of ['Kollegen','Vereine']){
    await page.locator('.tabs19').getByRole('button',{name,exact:true}).click();
    for(const category of ['U17','DNL/U20','Nachwuchs gesamt','Oberliga','Bayernliga','Gesamt']){
      await page.locator('.groups19').getByRole('button',{name:category,exact:true}).click();
      assert.equal(await page.locator('.groups19 [aria-pressed=true]').textContent(),category);
      assert.ok(await page.locator('.focus19').isVisible());
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    }
  }
  await page.locator('[data-theme-toggle]').click();
  assert.equal(await page.evaluate(()=>localStorage.getItem('refpro-theme19')),'light');
  await page.locator('.rp18-home').click();
  await page.locator('#rp181-home').waitFor({state:'attached'});
  await checkLinks(page);
  await page.evaluate(async()=>{await navigator.serviceWorker.ready});
  await page.goto(url+'admin/');
  await page.locator('#usage-181 summary').click();
  await page.locator('#usage-181 select').selectOption('3');
  assert.equal(await page.locator('.usage181-chart > div').count(),3);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.locator('[data-section="status"]').click();
  await page.getByText(/7 erfolgreich · 1 fehlgeschlagen/).waitFor();
  await page.getByText(/Zeitüberschreitung.*UPSTREAM_TIMEOUT/).waitFor();
  await page.getByText(/2 nach erwartetem Ende offen/).waitFor();
  await c.setOffline(true);await page.goto(url);
  await page.locator('#rp181-home').waitFor({state:'attached'});
  assert.deepEqual(await page.evaluate(()=>db.profile.home181.hidden),[0]);
  assert.deepEqual(await page.evaluate(()=>db.profile.stats181),{order:[0,2,1,3,4,5,6,7,8],hidden:[0]});
  await page.getByRole('button',{name:/Statistik/}).first().click();
  await stats.locator('summary').click();
  await stats.getByText('Standard wiederherstellen').click();
  assert.equal(await page.locator('.rp18-kpi').count(),9);
  assert.deepEqual(await page.evaluate(()=>db.profile.home181.hidden),[0]);
  assert.deepEqual(errors,[]);assert.deepEqual(outside,['https://demo.invalid/v181/version.json']);
  await c.close();
 }
});

async function checkLinks(page){
 await page.addLocatorHandler(page.locator('#modal').getByRole('button',{name:'Später erledigen'}),button=>button.click());
 await page.getByRole('button',{name:/Übersicht/}).first().click();
 const reports=await page.evaluate(()=>globalThis.demoReports);
 assert.deepEqual(reports.map(g=>[g.org,g.status]),[['BEV','Geplant'],['BEV','Beendet'],['DEB','Geplant'],['DEB','Beendet']]);
 const dialog=page.locator('#modal');
 for(const g of reports){
   await page.getByRole('button',{name:'+ Spiel hinzufügen',exact:true}).click();
   await dialog.getByRole('button',{name:'Über Spiel-Link hinzufügen',exact:true}).click();
   await dialog.getByLabel('DEB-LIVE-Spiel-Link').fill(g.report+'&utm_source=private');
   await dialog.getByRole('button',{name:'Spiel übernehmen',exact:true}).click();
   await dialog.getByRole('heading',{name:'Spiel prüfen'}).waitFor();
   const preview=await dialog.locator('[aria-label="Spielvorschau"]').innerText();
   assert.ok(preview.includes(g.org)&&preview.includes(g.age));
   if(g.periods)assert.ok(preview.includes(g.periods));
   const system=dialog.getByLabel('Schiedsrichtersystem');
   const role=dialog.getByLabel('Funktion',{exact:true});
   await system.selectOption({label:'3-Mann-System'});
   await role.selectOption('Hauptschiedsrichter');
   await dialog.getByRole('button',{name:'Spiel speichern',exact:true}).click();
   await page.waitForFunction(id=>db.games.some(g=>g.officialId15===id),g.id,{timeout:5000});
   const saved=await page.evaluate(id=>db.games.find(g=>g.officialId15===id),g.id);
   assert.equal(saved.linkImport17.lookup181,true);
   assert.equal(saved.deb16.source,g.report);
   assert.equal(saved.deb16.org,g.org);
   assert.equal(saved.deb16.age,g.age);
   assert.equal(saved.officialLeague17,g.league);
   assert.equal(saved.date,g.date);assert.equal(saved.time,g.time);
   assert.equal(saved.home,g.home);assert.equal(saved.away,g.away);
   if(g.venue)assert.ok(saved.venue);
   if(g.status==='Beendet'){
     assert.equal(saved.result15.hs,g.hs);assert.equal(saved.result15.as,g.as);
     assert.equal(saved.result15.periods,g.periods);
     assert.notEqual(saved.status,'Absolviert');
   }
   await page.getByRole('button',{name:/Übersicht/}).first().click();
 }
 await page.clock.setFixedTime(new Date('2026-12-18T21:15:00Z'));
 const checked=await page.evaluate(async row=>{
   const old=fetch,game=db.games.find(g=>g.officialId15===row.id);
   const id=game.id;
   const before=game.fee;
   // A previous manually entered assignment without a link, with a settled receipt.
   db.games.push({id:'settled-fixture',home:row.home,away:row.away,date:'2026-12-17',time:row.time,
     league:row.league,km:88,fee:71,paid:true,notes:'Unverändert',status:'Absolviert',role:'LSR',travelTime:'1:10'});

   let calls=0;
   window.fetch=async (input,init)=>{
     if(new URL(String(input)).pathname.endsWith('/deb/feed')){
       calls++;
       const official={...row,status:'Beendet',hs:2,as:1,periods:'1:0 · 1:0 · 0:1',complete:true,
         referees:['Demo Administration','Eva Beispiel'],linesmen:['Kai Test']};
       const other='22222222-2222-4222-8222-222222222222';
       const manual={...official,id:other,date:'2026-12-17',report:row.report.replace(row.id,other)};
       return Response.json({officialRolling:true,games:[official,manual]},{headers:{'X-RefPro-Schedule-Checked':String(Date.now())}});
     }
     return old(input,init);
   };
   try{
     await RefProOfficial.sync();
     const updated=db.games.find(g=>g.id===id);
     const final=updated.result15?.hs;
     const rendered=RP17Features.resultLines(updated).includes('1:0 · 1:0 · 0:1');
     updated.resultManual15=true;updated.result15.hs=7;
     await RefProOfficial.sync(false,true,id);
     const backfilled=db.games.find(g=>g.id==='settled-fixture');
     return [calls>=1,final,rendered,updated.fee===before,db.games.find(g=>g.id===id).result15.hs,updated.colleagues,
       backfilled.result15?.hs,backfilled.km,backfilled.fee,backfilled.paid,backfilled.notes,backfilled.status,backfilled.role,backfilled.travelTime];
   }finally{window.fetch=old}
 },reports[0]);
 assert.deepEqual(checked,[true,2,true,true,7,'HSR Eva Beispiel; LSR Kai Test',2,88,71,true,'Unverändert','Absolviert','LSR','1:10']);
}

test('visible match sheet preserves adjacent inline period cells and rejects inconsistent totals',async t=>{
 const {visibleSheet}=await import('../worker/report181.mjs');
 const browser=await chromium.launch({executablePath:process.env.REFPRO_CHROMIUM||(existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined),args:['--no-sandbox']});
 t.after(()=>browser.close());
 const page=await browser.newPage();
 const link='https://deb-online.live/spielbericht/?gameId=a87654b3-2b33-4f68-9880-55f6abc3bedb';
 let last='4 : 2';
 await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`
   <style>.row div{display:inline}</style>
   <div>6 : 4</div><div>Team A</div><div>Spiel beendet</div><div>Team B</div>
   <div class="row"><div>Spielstand</div><div>2 : 1</div><div>0 : 1</div><div>${last}</div><div>0 : 0</div></div>
   <div hidden><div>Spielstand</div><div>6:4</div><div>0:0</div><div>0:0</div></div>
   <div>Geplantes Datum</div><div>13.12.26</div><div>Geplante Uhrzeit</div><div>18:45</div>
   <div>1. Schiedsrichter</div><div>Test Self</div><div>LSR 1: Other, Test</div>
 `}));
 const row=await visibleSheet(page,link);
 assert.equal(row?.periods,'2:1 · 0:1 · 4:2');
 assert.deepEqual(row.officials.map(o=>o.role),['HSR','LSR']);
 last='3 : 2';
 assert.equal(await visibleSheet(page,link),null);
});

test('decision header, empty second referee slot and adjacent trainer stay separate',async t=>{
 const {visibleSheet}=await import('../worker/report181.mjs');
 const browser=await chromium.launch({executablePath:process.env.REFPRO_CHROMIUM||(existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined),args:['--no-sandbox']});
 t.after(()=>browser.close());
 const page=await browser.newPage();
 const link='https://deb-online.live/spielbericht/?gameId='+crypto.randomUUID();
 let mode='OT';
 await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`
   <style>.row div{display:inline}</style>
   <div>3 : 2</div><div>Team A</div><div>Spiel beendet (${mode})</div><div>Team B</div>
   <div class="row"><div>Spielstand</div><div>1 : 0</div><div>0 : 1</div><div>1 : 1</div>${mode==='SO'?'<div>0:0</div>':''}<div>1 : 0</div></div>
   <div>Geplantes Datum</div><div>12.11.26</div><div>Ort</div><div>Testhalle</div>
   <div><div>1. Schiedsrichter</div><div>Erste Person</div></div>
   <div><div>2. Schiedsrichter</div><div></div></div>
   <div><div>Cheftrainer</div><div>Niemals Wertung</div></div>
   <div><div>1. Linienrichter</div><div>Test Selbst</div></div>
   <div><div>2. Linienrichter</div><div>Weitere Person</div></div>
 `}));
 for(mode of ['OT','SO']){
   const row=await visibleSheet(page,link);
   assert.equal(row?.periods,'1:0 · 0:1 · 1:1');
   assert.equal(row.overtime,mode==='OT'?'1:0':'');
   assert.equal(row.shootout,mode==='SO'?'1:0':'');
   assert.deepEqual(row.officials.map(p=>p.role),['HSR','LSR','LSR']);
   assert.ok(!JSON.stringify(row.officials).includes('Niemals'));
 }
});
