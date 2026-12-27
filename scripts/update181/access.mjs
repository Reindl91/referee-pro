// Fixed targets only. Auth headers are never sent to either public site.
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildConfig} from './build.mjs';
import {validate} from './worker-release.mjs';
import {project,deploymentUrl,assertHead} from './release.mjs';

const must=x=>{if(!x)throw Error('access')};
const publicSite='https://ref-pro.de';
async function get(request,url,token){
 const r=await request(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000),
   headers:token?{Authorization:'Bearer '+token}:{}});
 if(!r.ok)throw Object.assign(new Error('access'),{http:r.status});
 return r;
}
export async function access(env,request=fetch,progress=()=>{}){
 must(env.GITHUB_REPOSITORY==='Reindl91/referee-pro' && env.GITHUB_REF==='refs/heads/main' &&
  ['push','workflow_dispatch'].includes(env.GITHUB_EVENT_NAME) &&
  env.GITHUB_ACTOR?.toLowerCase()==='reindl91' && env.GITHUB_TRIGGERING_ACTOR?.toLowerCase()==='reindl91' &&
  /^[a-f0-9]{40}$/.test(env.GITHUB_SHA) && env.PAGES_TOKEN && env.WORKER_TOKEN && env.PAGES_TOKEN!==env.WORKER_TOKEN);
 await assertHead(env,request);
 const account=(await readFile(new URL('../../.github/refpro-test/deploy.mjs',import.meta.url),'utf8')).match(/const account = '([a-f0-9]{32})'/)?.[1];
 must(account);
 const api=async(path,key)=>{
   const body=await (await get(request,'https://api.cloudflare.com/client/v4/accounts/'+account+path,key)).json();
   must(body.success===true);return body.result;
 };
 progress('Pages');
 const p='/pages/projects/ref-pro';
 const pages=await api(p,env.PAGES_TOKEN);
 progress('Pages-Konfiguration');
 const old=project(pages);
 progress('Pages-Bereitstellung');
 const detail=await api(p+'/deployments/'+old.id,env.PAGES_TOKEN);
 must(detail.uses_functions===true && detail.aliases?.includes(publicSite) &&
    detail.services?.REFPRO_API?.service==='refpro-api' && !detail.services?.REFPRO_API_TEST);
 const origin=deploymentUrl(detail.url);
 progress('App-Konfiguration');
 const key=await buildConfig(env,request);
 progress('Worker');
 const w='/workers/scripts/refpro-api';
 const worker=path=>api(w+path,env.WORKER_TOKEN);
 const active=(await worker('/deployments')).deployments[0].versions;
 must(active.length===1 && active[0].percentage===100 && /^[0-9a-f-]{36}$/.test(active[0].version_id));
 const id=active[0].version_id;
 must((await worker('/versions?per_page=1')).items[0].id===id);
 const v=await worker('/versions/'+id);
 validate(v.resources,{...env,REFPRO_PUBLISHABLE:key},false);
 must(v.resources.script_runtime?.compatibility_flags?.includes('nodejs_compat'));
 const schedule=await worker('/schedules');
 must(Array.isArray(schedule.schedules??schedule));
 progress('Versionsabgleich');
 const versions=await Promise.all([origin,publicSite].map(async host=>{
   const data=await (await get(request,new URL('/version.json',host).href)).json();
   must(/^\d+\.\d+\.\d+$/.test(data.version));
   return [data.version,data.commit].join('/');
 }));
 must(versions[0]===versions[1]);
 return key;
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 let phase='GitHub';
 try{
  await access(process.env,fetch,x=>{phase=x});
  console.log('Lesezugriffe und Versionsabgleich erfolgreich. Keine Änderungen durchgeführt.');
 }catch(error){
  // Never attach response text, request details, or authorization values.
  const status=Number.isInteger(error?.http)&&error.http>=400&&error.http<=599?' HTTP '+error.http:'';
  console.error('Vorprüfung gestoppt – '+phase+status);process.exitCode=1}
}
