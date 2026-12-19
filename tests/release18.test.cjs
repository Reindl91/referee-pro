const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
require('../assets/data17.js');
require('../assets/statistics18.js');

test('combines season and competition filters and separates planned revenue from paid and recorded amounts', () => {
  const games = [
    {id:'a', season:'2026/27', date:'2026-10-12', org:'DEB', league:'U17', state:'done', fee:125, paid:true, km:80, actualTravel17:22, actualExtra:5},
    {id:'b', season:'2026/27', date:'2026-10-12', org:'DEB', league:'U17', state:'done', fee:100, km:60},
    {id:'c', season:'2026/27', date:'2026-10-12', org:'BEV', league:'U17', state:'done', fee:80, km:50},
    {id:'d', season:'2026/27', date:'2026-11-12', org:'DEB', league:'U17', state:'future', fee:115, km:60},
    {id:'e', season:'2026/27', date:'2026-10-12', org:'DEB', league:'U17', state:'excluded', fee:999, km:50}
  ];
  const expenses = [{gameId:'a',season:'2026/27',date:'2026-10-12',amount:3},{season:'2026/27',date:'2026-10-12',amount:21}];
  const result = RefProStatistics.calculate({games,expenses,defaultRate:.3,filters:{season:'2026/27',org:'DEB',league:'U17'},
    classifyGame:game=>({...game,month:game.date.slice(0,7)}),stateOf:game=>game.state});
  assert.equal(result.done.length,2);
  assert.equal(result.actual.fee,225);
  assert.equal(result.actual.paidFee,125);
  assert.equal(result.actual.costRecorded,22);
  assert.equal(result.actual.costEstimated,18);
  assert.equal(result.actual.other,8);
  assert.equal(result.actual.surplus,177);
  assert.equal(result.planned.fee,115);
  assert.equal(result.months.length,2);
});

test('migration simulation resumes verified private documents and leaves an email collision and admin intact', async () => {
  const {plan,simulate,rollbackSimulation} = await import('../scripts/refpro-migration18.mjs');
  const id = '00000000-0000-4000-8000-000000000001';
  const collision = '00000000-0000-4000-8000-000000000002';
  const admin = '00000000-0000-4000-8000-000000000003';
  const bytes = Buffer.from('fake private pdf');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const path = id + '/v17/' + hash;
  const user = {id, provider:'email', identities:1, email:'one@example.invalid', passwordHash:'$2b$12$' + 'x'.repeat(53),
    role:'beta',status:'active',confirmed:true, workspace:{db:{profile:{avatar18:'rink'},games:[{id:'one',fee:125}]},
      files:{'game15:one':{hash,size:bytes.length,type:'application/pdf'}}},files:[{path,size:bytes.length,sha256:hash}]};
  const source = {environment:'fixture-source',isolated:true,account: requested => requested === id ? user : {...user,id:requested,
    email:'protected@example.invalid',role:requested === admin ? 'admin' : 'referee',workspace:{db:{},files:{}},files:[]},
    read:(owner,key) => owner === id && key === path ? bytes : null};
  const items = new Map(), files = new Map();
  const target = {environment:'fixture-target',isolated:true,
    find:(account,email) => items.get(account) ?? (email === 'protected@example.invalid' ? {id:admin} : null),
    reserve:(_user,signature) => {
      if (!items.has(id)) items.set(id,{id,migration:{state:'copying',signature}});
      return items.get(id).migration;
    },
    read:(_marker,key) => files.get(key),
    write:(_marker,file,data) => files.set(file.path,data),
    complete:(marker,original) => {
      marker.state = 'complete';
      items.get(id).user = structuredClone(original);
    },
    rollback:(account,signature) => {
      if (items.get(account)?.migration.signature !== signature) return false;
      items.delete(account); files.delete(path); return true;
    }};
  const approval = {source,target,approvedIds:[id,collision,admin]};
  assert.deepEqual((await plan(approval)).accounts.map(row=>row.state),['ready','identity-conflict','protected-role-or-status']);
  for (const change of [{status:'blocked'}, {status:'pending'}, {confirmed:false}]) {
    const attempt = await simulate({...approval,approvedIds:[id],source:{...source, account:()=>({...user,...change})}});
    assert.equal(attempt.accounts[0].state,change.status ? 'protected-role-or-status' : 'identity-review');
  }
  let reads = 0;
  const changed = await simulate({...approval,approvedIds:[id],source:{...source,
    account:()=>++reads === 1 ? user : {...user,status:'blocked'}}});
  assert.equal(changed.accounts[0].state,'source-changed');
  assert.equal(items.size,0);
  await assert.rejects(simulate({...approval,onProgress:()=>{throw Error('interrupted');}}),/interrupted/);
  assert.equal((await plan(approval)).accounts[0].state,'copying');
  const result = await simulate(approval);
  assert.equal(result.accounts[0].state,'complete');
  assert.equal(files.size,1);
  assert.equal(items.get(id).user.workspace.db.games[0].fee,125);
  assert.equal(items.get(id).user.workspace.db.profile.avatar18,'rink');
  assert.equal((await simulate(approval)).accounts[0].state,'complete');
  await assert.rejects(simulate({...approval,target:{...target,isolated:false}}),/isolated/);
  assert.equal(await rollbackSimulation(target,result.accounts[0]),true);
  assert.equal(files.size,0);
});

test('keeps the production fixture identity and presents separate finance and duplicate review', async () => {
  const {previewOwnerReconciliation,workspaceTotals}=await import('../scripts/refpro-release-merge.mjs');
  const existing={id:'primary',officialKey17:'deb-online.live:published',date:'2026-01-03',time:'19:30',home:'Heim',
    away:'Gast',fee:115,km:100,paid:true,notes:'Produktionsnotiz'};
  const incoming={...existing,id:'fixture-beta',notes:'Betanotiz',fee:125,paid:false,venue:'Eisstadion'};
  const primary={games:[existing],profile:{cost:.3},expenses:[{amount:10}],receipts:[{id:'p-receipt',number:'1',g:{id:'primary'}}]};
  const beta={games:[incoming,{id:'unknown',date:'2026-01-04'}],profile:{cost:.32},receipts:[{id:'b-receipt',number:'2',g:{id:'fixture-beta'}}]};
  const preserved=JSON.stringify(primary);
  const review=previewOwnerReconciliation(primary,beta);
  assert.deepEqual(review.games[0],{state:'merge',source:'fixture-beta',target:'primary',fill:['venue'],review:['notes'],
    finance:[{field:'fee',production:115,beta:125},{field:'paid',production:true,beta:false}]});
  assert.deepEqual(review.games[1],{state:'add',source:'unknown'});
  assert.equal(review.receipts[0].retainedGame,'primary');
  assert.equal(review.receipts[0].state,'review');
  assert.equal(review.settings.profile.state,'review');
  assert.equal(workspaceTotals(primary).travel,30);
  assert.equal(workspaceTotals(primary).extra,10);
  assert.equal(JSON.stringify(primary),preserved);
  beta.games.push({...incoming,id:'duplicate-beta'});
  assert.equal(previewOwnerReconciliation(primary,beta).games[0].state,'review');
  beta.games=[{...incoming,officialKey17:'deb-online.live:other',id:'primary'}];
  assert.equal(previewOwnerReconciliation(primary,beta).games[0].state,'review');
});

test('stages the final Pages files with the production binding and a closed Auth configuration', async () => {
  const {stageProduction}=await import('../scripts/refpro-production-artifact.mjs');
  const {mkdtemp,readFile,rm}=require('node:fs/promises');
  const {tmpdir}=require('node:os');
  const path=require('node:path');
  const base=await mkdtemp(path.join(tmpdir(),'rp18-production-fixture-'));
  const out=path.join(base,'candidate');
  try {
    await assert.rejects(stageProduction(out,'service_role_sample'));
    await stageProduction(out,'sb_publishable_fictional-development-fixture');
    const read=relative=>readFile(path.join(out,relative),'utf8');
    assert.equal(JSON.parse(await read('pages/version.json')).version,'0.18.0');
    assert.match(await read('pages/sw.js'),/BUILD = '0\.18\.0'/);
    assert.match(await read('pages/assets/config17.js'),/ricpnsfulcepzcseylnm\.supabase\.co/);
    const config=await read('pages/assets/config17.js');
    for (const flag of ['clubLogos','ruleDownloads','externalModel','easyRefOnline','officialOnline']) assert.ok(config.includes('"'+flag+'": false'));
    const enabled=path.join(base,'licensed');
    await stageProduction(enabled,'sb_publishable_fictional-development-fixture',{debLogos:true});
    const logoFile=f=>readFile(path.join(enabled,'pages',f),'utf8');
    assert.equal(await logoFile('assets/config17.js'),config.replace('"clubLogos": false','"clubLogos": true'));
    for (const html of ['index.html','admin/index.html']) assert.match(await logoFile(html),/config17\.js\?v=018-logos-1/);
    assert.match(await logoFile('sw.js'),/refpro-shell-.*-logos-1/);
    const route=await read('pages/functions/api/refpro/[[path]].js');
    assert.match(route,/env\.REFPRO_API\.fetch/);
    assert.doesNotMatch(route,/REFPRO_API_TEST/);
    const auth=JSON.parse(await read('auth-preview-only.json'));
    assert.equal(auth.disable_signup,true);
    assert.equal(auth.mailer_autoconfirm,false);
    assert.equal(auth.site_url,'https://ref-pro.de/');
    assert.match(auth.mailer_templates_confirmation_content,/ref-pro\.de\/icon-192\.png/);
    assert.doesNotMatch(JSON.stringify(auth),/ltvfbktn|pages\.dev|smtp_pass|service_role/);
  } finally {await rm(base,{recursive:true,force:true});}
});

test('blocked transfer requires explicit preservation, status readback and stable identity', async () => {
  const {simulate} = await import('../scripts/refpro-migration18.mjs');
  const id='00000000-0000-4000-8000-000000000080';
  const user={id,email:'locked@example.invalid',role:'beta',status:'blocked',provider:'email',identities:1,
    confirmed:true,passwordHash:'$2b$12$'+'x'.repeat(53),workspace:{db:{games:[{id:'one'}]},files:{}},files:[]};
  const source={environment:'source',isolated:true,account:()=>structuredClone(user)};
  let saved;
  const target={environment:'target',isolated:true,find:()=>saved,
    reserve:(u,signature)=>(saved={...u,migration:{signature,state:'copying'}}).migration,
    isBlocked:(key,sig)=>key===saved.id && sig===saved.migration.signature && saved.status==='blocked',
    complete:marker=>{marker.state='complete';}};
  const opts={source,target,approvedIds:[id],preserveBlockedIds:[id]};
  await assert.rejects(simulate({...opts,approvedIds:['00000000-0000-4000-8000-000000000081']}),/explicit/);
  await assert.rejects(simulate({...opts,target:{...target,isBlocked:undefined}}),/verification/);
  assert.equal(saved,undefined);
  assert.equal((await simulate(opts)).accounts[0].targetStatus,'blocked');
  assert.equal((await simulate(opts)).accounts[0].state,'complete');
  assert.equal(saved.workspace.db.games.length,1);
  saved.status='active';
  await assert.rejects(simulate(opts),/remain blocked/);
  user.status='active';
  assert.equal((await simulate(opts)).accounts[0].state,'protected-role-or-status');
});

test('audits original backup receipts without extending retention on copy or accepting altered bytes',async()=>{
  const {auditReceipt}=await import('../scripts/refpro-retention18.mjs');
  const bytes=Buffer.from('sample'),file='fixture.pgp';
  const when='2026-12-15T13:00:00.000Z';
  const receipt={file,when,bytes:bytes.length,sha256:require('node:crypto').createHash('sha256').update(bytes).digest('hex')};
  const deadline=Date.parse('2027-01-14T13:00:00.000Z');
  assert.equal(auditReceipt(receipt,file,bytes,deadline-1).status,'pending');
  assert.equal(auditReceipt(receipt,file,bytes,deadline).status,'overdue');
  assert.throws(()=>auditReceipt(receipt,file,Buffer.from('change'),deadline));
  assert.throws(()=>auditReceipt({...receipt,when:undefined},file,bytes,deadline));
});

test('counts the cutover backups but keeps staging data separate from recoverable archives', async t=>{
  const {inventory}=await import('../scripts/refpro-retention18.mjs');
  const fs=require('node:fs/promises'),p=require('node:path');
  const dir=await fs.mkdtemp(p.join(require('node:os').tmpdir(),'refpro-cutover-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  await fs.mkdir(p.join(dir,'delivery'));
  const bytes=Buffer.from('test');
  for(const name of ['production-database.json','production-storage.tar','beta-database.json','Staging.json']){
    const file='RefPro-Bereit-1712-'+name+'.pgp';
    await fs.writeFile(p.join(dir,'delivery',file),bytes);
    await fs.writeFile(p.join(dir,file+'.json'),JSON.stringify({file,when:new Date().toISOString(),bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}));
  }
  assert.equal((await inventory(dir)).verified,3);
});

test('rollback fingerprints reject a changed rollout or ambiguous Pages deployment',async()=>{
  const {rollbackTargets}=await import('../scripts/refpro-cutover18.mjs');
  const hash=v=>createHash('sha256').update(v).digest('hex');
  const pages={id:'fixture',environment:'production',latest_stage:{status:'success'}};
  const worker={id:'worker',versions:[{version_id:'old',percentage:100}]};
  const record={PAGES_CHECK:hash(pages.id),WORKER_CHECK:hash(worker.id+'|'+JSON.stringify(worker.versions)),SERVICE_STATE:'matched'};
  assert.equal(rollbackTargets(record,[pages],[worker]).worker,worker.id);
  assert.throws(()=>rollbackTargets(record,[pages,pages],[worker]));
  assert.throws(()=>rollbackTargets(record,[{...pages,environment:'preview'}],[worker]));
  assert.throws(()=>rollbackTargets(record,[pages],[{...worker,versions:[{version_id:'new',percentage:100}]}]));
});
