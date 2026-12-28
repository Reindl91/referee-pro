// Runs only from the protected release job. Separate deployment scopes, no privileged database access, account management or DNS access.
import {readFile, mkdtemp, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {assertInstalled} from './installation.mjs';
import {workerRelease} from './worker-release.mjs';
import {build,buildConfig} from './build.mjs';
import {createHash} from 'node:crypto';
export async function schemaDigest(statistics,easyref){
 const hash=createHash('sha256').update(statistics==='enabled'?'usage':'no-usage');
 hash.update(easyref==='enabled'?'calendar-approved':'calendar-off');
 for(const folder of ['migrations','release']){
  const root=new URL('../../supabase/'+folder+'/',import.meta.url);
  for(const file of (await readdir(root,{recursive:true})).sort()){
    if(!/\.(sql|psql|txt)$/.test(file))continue;
    hash.update(folder+'/'+file+'\0').update(await readFile(new URL(file,root))).update('\0');
  }
 }
 for(const file of ['library.mjs','preflight.mjs','access-check.sql','worker-release.mjs','build.mjs','installation.mjs','register-installation.mjs','release.mjs'])hash.update(await readFile(new URL(file,import.meta.url)));
 for(const file of ['.github/workflows/refpro181.yml','worker/backfill181.mjs','worker/report181.mjs','worker/portal190.mjs','worker/package-lock.json','assets/crew181.js','assets/data17.js','assets/catalog17-data.js','assets/clubs17-data.js','assets/clubs17.js','assets/fees17.js','assets/history-match17.js','assets/schedule17.js','functions/api/refpro/[[path]].js','worker/notify181.mjs','worker/notify181.toml','worker/index.mjs','worker/legacy-schedule.mjs','worker/history-archive.mjs','worker/deb-sources17.json','assets/schedule-data17.js','assets/address17.js','assets/arenas17.js','worker/browser-quota.mjs','worker/approval-mail.mjs','worker/beta-invite-mail.mjs','worker/contact18.mjs','worker/club-logos.mjs','.github/refpro-test/package-lock.json'])
   hash.update(await readFile(new URL('../../'+file,import.meta.url)));
 return hash.digest('hex');
}
const check=b=>{if(!b)throw Error('Freigabeprüfung fehlgeschlagen')};
export function authorize(env,digest){
  check(env.GITHUB_REPOSITORY==='Reindl91/referee-pro' && env.GITHUB_REF==='refs/heads/main' &&
    env.GITHUB_EVENT_NAME==='workflow_dispatch' && env.GITHUB_ACTOR?.toLowerCase()==='reindl91' &&
    env.GITHUB_TRIGGERING_ACTOR?.toLowerCase()==='reindl91' &&
    /^[0-9a-f]{40}$/.test(env.GITHUB_SHA) && env.APPROVED_SHA===env.GITHUB_SHA &&
    /^[a-f0-9]{64}$/.test(digest) && env.APPROVED_DIGEST===digest && env.PAGES_TOKEN &&
    /^[a-f0-9]{64}$/.test(env.SCHEMA_DIGEST));
}
export function deploymentUrl(url){
 check(typeof url==='string' && /^https:\/\/[a-z0-9-]+\.ref-pro-7k9\.pages\.dev\/?$/.test(url));
 return url;
}
export function project(data){
 // A Git-connected Pages project must not deploy the repository root on a main push.
 check(data.subdomain==='ref-pro-7k9.pages.dev' && data.source?.type==='github' &&
   data.source.config?.repo_name==='referee-pro' && data.source.config?.owner?.toLowerCase()==='reindl91' &&
   data.source.config.production_deployments_enabled===false);
  const target=data.canonical_deployment, services=data.deployment_configs?.production?.services;
  check(data.name==='ref-pro'&&data.production_branch==='main'&&data.domains.includes('ref-pro.de')&&
    services?.REFPRO_API?.service==='refpro-api'&&!services.REFPRO_API_TEST&&
    (!services.REFPRO_API.environment||services.REFPRO_API.environment==='production')&&
    target?.latest_stage?.status==='success'&&target.environment==='production'&&/^[0-9a-f-]{36}$/.test(target.id));
  return target;
}
// Operator process only, before a main push. Leave Git preview settings and secrets untouched.
export async function holdGitDeployment(api,expected){
  const before=await api('');
  const source=before.source?.config;
  check(typeof source?.production_deployments_enabled==='boolean');
  const held=structuredClone(before);
  held.source.config.production_deployments_enabled=false;
  check(project(held).id===expected);
  const old=await api('/deployments/'+expected);
  check(old.uses_functions===true&&old.services?.REFPRO_API?.service==='refpro-api'&&!old.services.REFPRO_API_TEST&&
    old.aliases?.includes('https://ref-pro.de'));
  deploymentUrl(old.url);
  if(!source.production_deployments_enabled)return;
  // No automatic second PATCH on an indeterminate response.
  await api('','PATCH',{source:{type:'github',config:{production_deployments_enabled:false}}});
  const after=await api('');
  check(project(after).id===expected);
  for(const field of ['preview_deployment_setting','preview_branch_includes','preview_branch_excludes','production_branch'])
    check(JSON.stringify(source[field])===JSON.stringify(after.source.config[field]));
  check(JSON.stringify(after.deployment_configs.production.services)===JSON.stringify(before.deployment_configs.production.services));
}
export async function publish(env,site,{api,deploy,verify,pause,precheck,restoreWorker,request=fetch}){
  authorize(env,site.digest);
  await assertInstalled(env,site.digest,request);
  const old=project(await api(''));
  check(old.deployment_trigger?.metadata?.commit_hash!==env.GITHUB_SHA);
  // This immutable Pages deployment remains the restore point. No data is migrated by this job.
  const previous=await api('/deployments/'+old.id);
  check(previous.uses_functions===true && previous.services?.REFPRO_API?.service==='refpro-api' &&
    previous.aliases?.includes('https://ref-pro.de') && !previous.services?.REFPRO_API_TEST);
  check(project(await api('')).id===old.id);
  await precheck(deploymentUrl(previous.url));
  check(project(await api('')).id===old.id);
  // A stale installation after the Worker precheck must not reach Pages.
  try {await assertInstalled(env,site.digest,request)}
  catch(e){if(restoreWorker)await restoreWorker();throw e}
  const ok=await deploy();
  // Never replay a timed-out create. Only undo our own new active version, never another operator's.
  for(let i=0;i<12;i++){
    const latest=project(await api(''));
    if(latest.id===old.id){await pause();continue}
    check(latest.deployment_trigger?.metadata?.commit_hash===env.GITHUB_SHA);
    const detail=await api('/deployments/'+latest.id);
    const safe=ok && detail.uses_functions && detail.services?.REFPRO_API?.service==='refpro-api' &&
      !detail.services?.REFPRO_API_TEST && detail.aliases?.includes('https://ref-pro.de');
    if(safe){
      for(let n=0;n<5;n++){
        try{if(await verify(deploymentUrl(latest.url),site.version))return}catch{}
        await pause();
      }
    }
    check(project(await api('')).id===latest.id);
    await api('/deployments/'+old.id+'/rollback','POST');
    for(let j=0;j<12;j++){
      if(project(await api('')).id===old.id){
        if(restoreWorker)await restoreWorker();
        throw Error('Vorversion wieder aktiv');
      }
      await pause();
    }
    throw Error('Rückfallstatus manuell prüfen');
  }
  throw Error('Status unklar. Nicht wiederholen.');
}
export async function assertResults(url,request=fetch,calendar=false){
 const res=await request(new URL('/api/refpro/results-ready',url),{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
 check(res.ok);
 const status=await res.json();
 check(status.ready===true && (status.calendar===true)===calendar);
}
export async function assertHead(env,request=fetch){
 check(env.MAIN_READ_TOKEN && env.GITHUB_REPOSITORY==='Reindl91/referee-pro');
 const r=await request('https://api.github.com/repos/Reindl91/referee-pro/git/ref/heads/main',
  {redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+env.MAIN_READ_TOKEN}});
 check(r.ok && (await r.json()).object?.sha===env.GITHUB_SHA);
}
export async function verifySite(url,env,site,version,calendar,request=fetch){
    if(url!=='https://ref-pro.de')deploymentUrl(url);
    const verify=(ok,stage)=>{if(!ok)throw Error('Liveprüfung: '+stage)};
    const read=async p=>{
      const target=new URL(p,url);
      if(!p.startsWith('/api/'))target.searchParams.set('v',version+'-'+env.GITHUB_SHA.slice(0,12));
      let r;
      try{r=await request(target,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)})}
      catch{throw Error('Liveprüfung: Abruf '+p)}
      if(!r.ok)throw Error('Liveprüfung: HTTP '+r.status+' '+p);
      return r;
    };
    const result=await (await read('/api/refpro/results-ready')).json();
    verify(result.ready===true && (result.calendar===true)===calendar,'Ergebnisdienst');
    const conf=await (await read('/assets/config17.js')).text();
    const flags=JSON.parse(conf.slice(conf.indexOf('{'),conf.lastIndexOf('}')+1));
    verify(flags.officialOnline===true && flags.linkLookup181===true && flags.releaseSite===true && flags.easyRefOnline===calendar &&
      flags.supabase==='https://ricpnsfulcepzcseylnm.supabase.co' && flags.publishableKey===env.REFPRO_PUBLISHABLE &&
      flags.api==='/api/refpro/' && flags.clubLogos===true && flags.ruleDownloads===false && flags.externalModel===false &&
      (flags.usage181===true)===(env.STATISTICS==='enabled'),'App-Konfiguration');
    for(const file of ['assets/config17.js','assets/official17.js','assets/crew181.js','assets/home181.js','assets/game-link17.js',
        'assets/admin17.js','assets/schedule17.js','assets/history-match17.js',
        'assets/release18.css','assets/profile18.js','assets/clubs17.js','assets/features17.js','assets/reports17.js',
        'assets/auth17.js','assets/beta-admin17.js','assets/library17.js','assets/statistics18.js','assets/easyref17.js','assets/app17.js',
        'assets/setup17.js','assets/fees17.js','assets/assignments17.js','assets/time19.js','assets/import-core17.js',
        'assets/import-workbook17.js','assets/import17.js','sw.js','version.json']){
      const bytes=Buffer.from(await (await read('/'+file)).arrayBuffer());
      verify(createHash('sha256').update(bytes).digest('hex')===site.sums[file],'Dateistand '+file);
    }
    const deployed=await (await read('/version.json')).json();
    const index=Buffer.from(await (await read('/')).arrayBuffer());
    verify(createHash('sha256').update(index).digest('hex')===site.sums['index.html'],'Dateistand index.html');
    const admin=Buffer.from(await (await read('/admin/')).arrayBuffer());
    verify(createHash('sha256').update(admin).digest('hex')===site.sums['admin/index.html'],'Dateistand admin/index.html');
    return deployed.version===version && deployed.commit===env.GITHUB_SHA &&
      index.includes(version);
}
// Emit fixed stage names only, never provider errors, credentials or response bodies.
async function main(env){
 console.log('Prüfe Konfiguration und Produktionspaket.');
 env={...env,REFPRO_PUBLISHABLE:await buildConfig(env)};
 const root=await mkdtemp(join(tmpdir(),'release-'));
 const site=await build(join(root,'candidate'),{commit:env.GITHUB_SHA,publishable:env.REFPRO_PUBLISHABLE,statistics:env.STATISTICS==='enabled',easyref:env.REFPRO_EASYREF==='enabled'});
 env={...env,SCHEMA_DIGEST:await schemaDigest(env.STATISTICS,env.REFPRO_EASYREF)};
 console.log('Prüfe Build und Freigabe.');
 authorize(env,site.digest);
 console.log('Prüfe Produktionsinstallation und Rückfallstand.');
 const account=(await readFile(new URL('../../.github/refpro-test/deploy.mjs',import.meta.url),'utf8')).match(/const account = '([a-f0-9]{32})'/)?.[1];
 check(account);
 // A release without the active clock, source access and at least one successful
 // result response must fail before changing the Pages version.
 const calendar=env.REFPRO_EASYREF==='enabled';
 const cli=fileURLToPath(new URL('../../.github/refpro-test/node_modules/wrangler/bin/wrangler.js',import.meta.url));
 let worker;
 await publish(env,site,{
  restoreWorker:()=>worker.restore(),
  async precheck(url){
    deploymentUrl(url);
    console.log('Prüfe und aktiviere Worker.');
    worker=await workerRelease(account,env,root,()=>assertHead(env),()=>assertInstalled(env,site.digest));
    // During propagation the previous version can still return a healthy response.
    // Wait for this deployment's own clock before publishing the web shell.
    if(worker.previous!==worker.id)throw Error('Zeitgeber eingerichtet. Ergebnisnachweis ausstehend. Pages unverändert.');
    // The first real clock tick can take over an hour. Do not spend runner minutes waiting.
    try{await assertResults(url,fetch,calendar)}
    catch{throw Error('Zeitgeber eingerichtet. Ergebnisnachweis ausstehend. Pages unverändert.')}
  },
  async api(path,method='GET'){
   const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+account+'/pages/projects/ref-pro'+path,
    {method,redirect:'error',signal:AbortSignal.timeout(12000),headers:{Authorization:'Bearer '+env.PAGES_TOKEN}});
   check(response.ok);const body=await response.json();check(body.success);return body.result;
  },
  deploy:async()=>{await worker.check();return spawnSync(process.execPath,[cli,'pages','deploy','.','--project-name','ref-pro','--branch','main',
    '--commit-hash',env.GITHUB_SHA,'--commit-message','RefPro '+site.version],{
    cwd:site.pages,stdio:'ignore',timeout:120000,env:{PATH:env.PATH,HOME:root,CI:'true',WRANGLER_SEND_METRICS:'false',
    CLOUDFLARE_API_TOKEN:env.PAGES_TOKEN,CLOUDFLARE_ACCOUNT_ID:account}}).status===0},
  async verify(url,version){
    deploymentUrl(url);
    for(const address of [url,'https://ref-pro.de']){
      const target=address===url?'Bereitstellung':'Live-Domain';
      try{
        if(await verifySite(address,env,site,version,calendar))continue;
        console.warn(target+' – Version oder App-Startseite weicht ab.');
      }catch(error){
        const detail=error instanceof Error && error.message.startsWith('Liveprüfung: ')?error.message:'Antwortformat oder Verarbeitung';
        console.warn(target+' – '+detail);
      }
      return false;
    }
    await worker.check();
    await assertInstalled(env,site.digest);
    return true;
  },pause:()=>new Promise(r=>setTimeout(r,5000))
 });
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
 await main(process.env).catch(e=>{console.error(['Installationsnachweis fehlt oder ist nicht aktuell.','Zeitgeber eingerichtet. Ergebnisnachweis ausstehend. Pages unverändert.','Worker- oder Zeitplanstatus prüfen','Vorversion wieder aktiv','Rückfallstatus manuell prüfen','Status unklar. Nicht wiederholen.'].includes(e.message)?e.message:'Stopp. Pages-Status prüfen.');process.exitCode=1});
