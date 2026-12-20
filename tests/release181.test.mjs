import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publish,authorize,deploymentUrl} from '../scripts/update181/release.mjs';
const sha='a'.repeat(40),digest='b'.repeat(64);
const env={GITHUB_REPOSITORY:'Reindl91/referee-pro',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',
 GITHUB_ACTOR:'Reindl91',GITHUB_TRIGGERING_ACTOR:'Reindl91',GITHUB_SHA:sha,APPROVED_SHA:sha,APPROVED_DIGEST:digest,
 RELEASE_GATE:'ready:'+digest,SCHEMA_DIGEST:digest,PAGES_TOKEN:'test'};
test('Pages release requires exact approval and limits rollback to this deployment',async()=>{
 for(const k of Object.keys(env))assert.throws(()=>authorize({...env,[k]:''},digest));
 for(const receipt of ['ready:'+'c'.repeat(64),env.RELEASE_GATE+'\n',' '+env.RELEASE_GATE,digest]){
   assert.throws(()=>authorize({...env,RELEASE_GATE:receipt},digest),/^Error: Installationsbeleg stimmt nicht überein\.$/);
 }
 for(const outcome of ['ok','bad','concurrent','no-clock','auto','wrong-project']){
   const old=crypto.randomUUID(),next=crypto.randomUUID(),services={REFPRO_API:{service:'refpro-api'}};
   let active=old,rollback=0;
   const api=async(path,method)=>{
    if(method==='POST'){assert.equal(path,'/deployments/'+old+'/rollback');rollback++;active=old;return}
    if(path)return {url:'https://abc123.ref-pro-7k9.pages.dev',services,uses_functions:true,aliases:['https://ref-pro.de']};
    return {name:'ref-pro',subdomain:'ref-pro-7k9.pages.dev',source:{type:'github',config:{owner:'Reindl91',
      repo_name:outcome==='wrong-project'?'other':'referee-pro',production_deployments_enabled:outcome==='auto'}},production_branch:'main',domains:['ref-pro.de'],deployment_configs:{production:{services}},
      canonical_deployment:{id:active,url:"https://def123.ref-pro-7k9.pages.dev",uses_functions:true,environment:'production',latest_stage:{status:'success'},
       deployment_trigger:{metadata:{commit_hash:active===old?'old':outcome==='concurrent'?'other':sha}}}};
   };
   const job=publish(env,{digest},{api,precheck:async()=>{if(outcome==='no-clock')throw Error('missing clock')},deploy:()=>{active=next;return true},pause:async()=>{},verify:async()=>outcome==='ok'});
   if(outcome==='ok')await job;else await assert.rejects(job);
   if(['no-clock','auto','wrong-project'].includes(outcome))assert.equal(active,old);
   assert.equal(rollback,Number(outcome==='bad'));
 }
});

test('a release fails closed on a missing or inactive scheduler, including a Pages HTML fallback',async()=>{
 const {assertResults}=await import('../scripts/update181/release.mjs');
 for(const res of [Response.json({ready:true,calendar:true}),Response.json({ready:false}),Response.json({ready:true},{status:503}),new Response('<html></html>')]){
   await assert.rejects(assertResults('https://example.invalid',async()=>res));
 }
 await assertResults('https://example.invalid',async(url,opts)=>{
   assert.equal(url.pathname,'/api/refpro/results-ready');assert.equal(opts.redirect,'error');
   return Response.json({ready:true});
 });
});

test('0.18.1 release package carries link, results, EasyRef policy and only the intended production API binding', async(t)=>{
 const {build}=await import('../scripts/update181/build.mjs');
 const {readFile,mkdtemp,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const folder=await mkdtemp(join(tmpdir(),'rp181-build-'));
 t.after(()=>rm(folder,{recursive:true,force:true}));
 for(const easyref of [false,true]){
   const site=await build(join(folder,String(easyref)),{publishable:'sb_publishable_isolated',easyref,commit:sha});
   const read=p=>readFile(join(site.pages,p),'utf8');
   assert.equal(JSON.parse(await read('version.json')).commit,sha);
   const config=await read('assets/config17.js');
   const flags=JSON.parse(config.slice(config.indexOf('{'),config.lastIndexOf('}')+1));
   assert.equal(flags.officialOnline,true);assert.equal(flags.linkLookup181,true);
   assert.equal(flags.easyRefOnline,easyref);
   assert.equal(flags.releaseSite,true);
   assert.doesNotMatch(config,/demoReports|demo\.invalid/);
   assert.equal(flags.api,'/api/refpro/');
   const fn=await read('functions/api/refpro/[[path]].js');
   assert.match(fn,/env\.REFPRO_API\.fetch/);assert.doesNotMatch(fn,/REFPRO_API_TEST/);
   const html=await read('index.html');
   for(const name of ['game-link17','official17','schedule17','schedule-data17','features17','auth17']){
     assert.ok(html.includes(name+'.js?v=0.18.1'),name);
   }
 }
});

test('0.18.1 refuses a stale main commit before activation',async()=>{
 const {assertHead}=await import('../scripts/update181/release.mjs');
 for(const id of [sha,'b'.repeat(40)]){
   const check=assertHead({...env,MAIN_READ_TOKEN:'test'},async()=>Response.json({object:{sha:id}}));
   if(id===sha)await check;else await assert.rejects(check);
 }
});
function workerFixture(scenario){
   const plain={SUPABASE_URL:'https://ricpnsfulcepzcseylnm.supabase.co',SUPABASE_PUBLISHABLE_KEY:'fixture',
     RP18_OPERATIONS_APPROVED:'false',DEB_ACCESS_ENABLED:'false',DEB_SCHEDULE_SOURCES:'default',
     DEB_UPSTREAM:'https://referee-pro-deb.reindlflorian2.workers.dev',DEB_DAILY_LIMIT:'50',
     DEB_QUEUE_DAILY_LIMIT:'40',DEB_QUEUE_INTERVAL_MINUTES:'5',RP18_CONTACT_TO:'kontakt@ref-pro.de',
     RP18_MAIL_APPROVED:'true',RP18_CONTACT_APPROVED:'true',ENABLE_CLUB_LOGOS:'true',RP18_LOGOS_APPROVED:'true'};
   if(scenario==='bad-binding')plain.DEB_UPSTREAM='https://invalid.invalid';
   const keys=['DEB_UPSTREAM_TOKEN','RESEND_INVITE_API_KEY','RESEND_INVITE_FROM','SUPABASE_PRODUCTION_STORAGE_KEY','HEIGIT_API_KEY'];
   if(scenario==='missing-secret')keys.shift();
   const bindings=[...Object.entries(plain).map(([name,text])=>({name,text,type:'plain_text'})),
    ...keys.map(name=>({name,type:'secret_text'})),{name:'BROWSER',type:'browser'},
    {name:'REFPRO_VERSION',type:'version_metadata'},{name:'BUDGET',type:'durable_object_namespace',class_name:'Budget',namespace_id:'existing'}];
   const script_runtime={compatibility_date:'2026-02-01',compatibility_flags:['nodejs_compat']};
   return {bindings,script_runtime};
}
test('0.18.1 installs the clock exactly once, preserves bindings, rolls back a failed setup and rejects drift',async()=>{
 const {provision,cron}=await import('../scripts/update181/worker-release.mjs');
 for(const scenario of ['normal','bad-binding','clock-failed','racing','changed-namespace','missing-secret']){
   const base=crypto.randomUUID(),id=crypto.randomUUID(),other=crypto.randomUUID();
   let current=base,latest=base,posts=0,puts=0,clocks=[{cron:'0 2 * * *'}];
   const {bindings,script_runtime}=workerFixture(scenario);
   const keys=bindings.filter(b=>b.type==='secret_text').map(b=>b.name);
   const versions={[base]:{resources:{bindings,script_runtime}}};
   const api=async(path,method='GET',data)=>{
     if(path==='/deployments'){
       if(method==='POST')current=data.versions[0].version_id;
       return {deployments:[{versions:[{version_id:current,percentage:100}]}]};
     }
     if(path==='/versions?per_page=1')return {items:[{id:latest}]};
     if(path.startsWith('/versions/'))return versions[path.split('/')[2]];
     if(path==='/schedules'){
       if(method==='PUT'){
         puts++;if(scenario==='clock-failed')throw Error('failed');
         clocks=data;
       }
       return {schedules:clocks};
     }
     assert.equal(path,'/versions');assert.equal(method,'POST');posts++;
     const meta=JSON.parse(data.get('metadata'));
     for(const name of keys)assert.deepEqual(meta.bindings.find(b=>b.name===name),{name,type:'inherit'});
     versions[id]={annotations:meta.annotations,resources:{script_runtime,bindings:meta.bindings.map(b=>
       b.type==='inherit'?{...b,type:'secret_text'}:b.name==='BUDGET'?{...b,namespace_id:scenario==='changed-namespace'?'other':'existing'}:b)}};
     latest=id;
     if(scenario==='racing')current=other;
     return {id};
   };
   const run=()=>provision({env:{...env,REFPRO_PUBLISHABLE:'fixture'},code:Buffer.from('fixture'),api,checkHead:async()=>{}});
   if(scenario==='normal'){
     const original=await run();const reused=await run();await reused.restore();assert.equal(posts,1);assert.equal(puts,1);
     assert.deepEqual(clocks.map(c=>c.cron),['0 2 * * *',cron]);assert.equal(current,id);
     await original.restore();
     assert.equal(current,base);assert.deepEqual(clocks,[{cron:'0 2 * * *'}]);
     await assert.rejects(original.restore());
   }else{
     await assert.rejects(run);
     assert.equal(current,scenario==='racing'?other:base);
     assert.deepEqual(clocks,[{cron:'0 2 * * *'}]);
   }
 }
});

test('only the production Pages project can supply deployment addresses',()=>{
 const url='https://abc123.ref-pro-7k9.pages.dev';
 assert.equal(deploymentUrl(url),url);
 for(const other of [url.replace('-7k9',''),url+'.invalid',url+'/path',url+'?x=1',url.replace('https','http'),url.replace('abc123','a@b')])
   assert.throws(()=>deploymentUrl(other));
});

test('guard the main push without touching preview, bindings or another project',async()=>{
 const {holdGitDeployment}=await import('../scripts/update181/release.mjs');
 const id=crypto.randomUUID(),services={REFPRO_API:{service:'refpro-api'}};
 const target={name:'ref-pro',subdomain:'ref-pro-7k9.pages.dev',source:{type:'github',config:{
   owner:'Reindl91',repo_name:'referee-pro',production_deployments_enabled:true,preview_deployment_setting:'all'}},
   production_branch:'main',domains:['ref-pro.de'],deployment_configs:{production:{services}},
   canonical_deployment:{id,environment:'production',latest_stage:{status:'success'}}};
 let writes=0;
 const api=async(path,method,payload)=>{
   if(method){
     assert.equal(method,'PATCH');assert.equal(path,'');
     assert.deepEqual(payload,{source:{type:'github',config:{production_deployments_enabled:false}}});
     writes++;target.source.config.production_deployments_enabled=false;
   }
   if(path)return {url:'https://abc123.ref-pro-7k9.pages.dev',services,uses_functions:true,aliases:['https://ref-pro.de']};
   return structuredClone(target);
 };
 await assert.rejects(holdGitDeployment(api,crypto.randomUUID()));
 assert.equal(writes,0);
 await holdGitDeployment(api,id);await holdGitDeployment(api,id);
 assert.equal(writes,1);
 target.source.config.owner='other';
 await assert.rejects(holdGitDeployment(api,id));
});

test('custom domain smoke checks reject an old PWA, stale code or disabled results',async(t)=>{
 const {verifySite}=await import('../scripts/update181/release.mjs');
 const {build}=await import('../scripts/update181/build.mjs');
 const {readFile,mkdtemp,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const folder=await mkdtemp(join(tmpdir(),'rp181-live-check-'));
 t.after(()=>rm(folder,{recursive:true,force:true}));
 const publishable='sb_publishable_isolated';
 const site=await build(join(folder,'live'),{publishable,commit:sha,statistics:true});
 for(const failure of ['','/sw.js','/assets/game-link17.js','/assets/admin17.js','/assets/history-match17.js','/api/refpro/results-ready','/version.json']){
   const request=async (url,options)=>{
     assert.equal(url.origin,'https://ref-pro.de');
     assert.equal(options.redirect,'error');
     if(url.pathname===failure)return new Response('stale');
     if(url.pathname==='/api/refpro/results-ready')return Response.json({ready:true,calendar:false});
     return new Response(await readFile(join(site.pages,url.pathname==='/'?'index.html':url.pathname)));
   };
   const result=verifySite('https://ref-pro.de',{...env,STATISTICS:'enabled',REFPRO_PUBLISHABLE:publishable},site,'0.18.1',false,request);
   if(failure)await assert.rejects(result);
   else assert.equal(await result,true);
 }
});

test('protected access check is read-only, scoped to main and checks both real service bindings before a release',async()=>{
 const {access}=await import('../scripts/update181/access.mjs');
 const id=crypto.randomUUID(),origin='https://abc123.ref-pro-7k9.pages.dev';
 const input={...env,MAIN_READ_TOKEN:'gh',WORKER_TOKEN:'worker',PAGES_TOKEN:'pages',GITHUB_EVENT_NAME:'push'};
 const services={REFPRO_API:{service:'refpro-api'}};
 const target={name:'ref-pro',subdomain:'ref-pro-7k9.pages.dev',source:{type:'github',config:{owner:'Reindl91',
   repo_name:'referee-pro',production_deployments_enabled:false}},production_branch:'main',domains:['ref-pro.de'],
   deployment_configs:{production:{services}},canonical_deployment:{id,environment:'production',latest_stage:{status:'success'}}};
 const ok=result=>Response.json({success:true,result});
 for(const failure of ['','main','shared','pages','worker','bad-key','domain','stale','clock']){
   const settings={...input};
   if(failure==='main')settings.GITHUB_REF='refs/heads/other';
   if(failure==='shared')settings.WORKER_TOKEN=settings.PAGES_TOKEN;
   const request=async(address,options)=>{
     const {hostname,pathname,origin:site}=new URL(address);
     assert.equal(options.method||'GET','GET');
     assert.equal(options.redirect,'error');
     const auth=options.headers?.Authorization;
     if(hostname==='api.github.com'){
       assert.equal(auth,'Bearer gh');return Response.json({object:{sha}});
     }
     if(hostname==='api.cloudflare.com'){
       const pages=pathname.includes('/pages/projects/ref-pro');
       assert.equal(auth,'Bearer '+(pages?'pages':'worker'));
       if(failure===(pages?'pages':'worker'))return new Response(null,{status:403});
       if(pages)return ok(pathname.endsWith(id)?{url:origin,uses_functions:true,aliases:['https://ref-pro.de'],services}:target);
       if(pathname.endsWith('/deployments'))return ok({deployments:[{versions:[{version_id:id,percentage:100}]}]});
       if(pathname.endsWith('/versions'))return ok({items:[{id}]});
       if(pathname.endsWith('/schedules'))return ok(failure==='clock'?{}:[]);
       const resources=workerFixture('normal');
       resources.bindings.find(b=>b.name==='SUPABASE_PUBLISHABLE_KEY').text='sb_publishable_isolated';
       return ok({resources});
     }
     assert.equal(auth,undefined);
     if(pathname==='/assets/config17.js')return Response.json({api:'/api/refpro/',releaseSite:true,clubLogos:true,
       supabase:'https://ricpnsfulcepzcseylnm.supabase.co',publishableKey:failure==='bad-key'?'sb_publishable_wrong':'sb_publishable_isolated'});
     assert.equal(pathname,'/version.json');
     if(site!==origin && failure==='domain')return new Response(null,{status:403});
     return Response.json({version:site!==origin&&failure==='stale'?'0.16.1':'0.18.0'});
   };
   if(failure)await assert.rejects(access(settings,request));
   else assert.equal(await access(settings,request),'sb_publishable_isolated');
 }
});
