// Only called by the protected release job after approval, never by builds or pull requests.
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
const requireOk=value=>{if(!value)throw Error('Worker-Freigabe gestoppt')};
export const cron='17 * * * *';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const valid=id=>typeof id==='string' && /^[a-f0-9-]{36}$/.test(id);
const switches=['RP181_BACKFILL','DEB_ACCESS_ENABLED','RP18_DEB_APPROVED','RP181_RESULTS_APPROVED'];
const secrets=['RESEND_INVITE_API_KEY','RESEND_INVITE_FROM','SUPABASE_PRODUCTION_STORAGE_KEY','DEB_UPSTREAM_TOKEN','HEIGIT_API_KEY'];

export function validate(resources,env,active){
 const b=new Map(resources.bindings.map(v=>[v.name,v]));
 requireOk(b.size===resources.bindings.length && !b.has('DEB_FEED_URL') && !b.has('SUPABASE_BETA_STORAGE_KEY'));
 const text=name=>b.get(name)?.type==='plain_text'?b.get(name).text:undefined;
 requireOk(text('SUPABASE_URL')==='https://ricpnsfulcepzcseylnm.supabase.co' &&
   env.REFPRO_PUBLISHABLE && text('SUPABASE_PUBLISHABLE_KEY')===env.REFPRO_PUBLISHABLE &&
   text('DEB_UPSTREAM')?.replace(/\/$/,'')==='https://referee-pro-deb.reindlflorian2.workers.dev' &&
   text('DEB_SCHEDULE_SOURCES')==='default' && Number(text('DEB_QUEUE_DAILY_LIMIT'))>0 &&
   Number(text('DEB_DAILY_LIMIT'))>0 && Number(text('DEB_QUEUE_INTERVAL_MINUTES'))>0 &&
   text('RP18_OPERATIONS_APPROVED')==='false' && text('RP18_CONTACT_TO')==='kontakt@ref-pro.de' &&
   ['RP18_MAIL_APPROVED','RP18_CONTACT_APPROVED','ENABLE_CLUB_LOGOS','RP18_LOGOS_APPROVED'].every(k=>text(k)==='true'));
 requireOk(secrets.every(k=>b.get(k)?.type==='secret_text') &&
   b.get('BROWSER')?.type==='browser' && b.get('REFPRO_VERSION')?.type==='version_metadata' &&
   b.get('BUDGET')?.type==='durable_object_namespace' && b.get('BUDGET').class_name==='Budget' && b.get('BUDGET').namespace_id);
 requireOk(switches.concat('RP18_EASYREF_APPROVED').every(k=>!b.has(k)||['true','false'].includes(text(k))));
 if(active)requireOk(switches.every(k=>text(k)==='true') &&
   (text('RP18_EASYREF_APPROVED')==='true')===(env.REFPRO_EASYREF==='enabled'));
 else requireOk(text('RP18_EASYREF_APPROVED')!=='true'||env.REFPRO_EASYREF==='enabled');
}
function preserve(resources,enabled){
 const {compatibility_date,compatibility_flags}=resources.script_runtime;
 return JSON.stringify([compatibility_date,compatibility_flags??[],resources.bindings.filter(b=>!enabled.includes(b.name))
   .map(b=>[b.name,b.type,b.text,b.class_name,b.namespace_id]).sort(([a],[b])=>a.localeCompare(b))]);
}
export async function provision({api,env,code,checkHead,checkInstallation}){
 requireOk(env.APPROVED_SHA===env.GITHUB_SHA && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA) && code.length>0);
 const message='RefPro 0.19.0 '+env.GITHUB_SHA+' '+digest(code);
 const current=async()=>{
   const v=(await api('/deployments')).deployments[0].versions;
   requireOk(v.length===1 && v[0].percentage===100 && valid(v[0].version_id));
   return v[0].version_id;
 };
 const latest=async()=> (await api('/versions?per_page=1')).items[0].id;
 const readSchedules=async()=>{
   const data=await api('/schedules'), list=(data.schedules??data).map(v=>v.cron);
   requireOk(list.every(v=>typeof v==='string' && v.length>0) && new Set(list).size===list.length);
   return list.sort();
 };
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const setSchedules=async list=>api('/schedules','PUT',list.map(cron=>({cron})));
 const activate=id=>api('/deployments','POST',{strategy:'percentage',versions:[{version_id:id,percentage:100}]});
 const previous=await current(), before=await readSchedules();
 requireOk(await latest()===previous);
 const old=await api('/versions/'+previous);
 const reuse=old.annotations?.['workers/message']===message;
 validate(old.resources,env,reuse);
 requireOk(old.resources.script_runtime.compatibility_flags?.includes("nodejs_compat"));
 const expected=[...new Set([...before,cron])].sort();
 const enabled=env.REFPRO_EASYREF==='enabled'?[...switches,'RP18_EASYREF_APPROVED']:switches;
 let id=previous;
 if(!reuse){
   const bindings=old.resources.bindings.filter(b=>!enabled.includes(b.name)).map(b=>{
     if(b.type==='secret_text')return {name:b.name,type:'inherit'};
     if(b.type==='durable_object_namespace'){
       requireOk(b.name==='BUDGET');
       return {name:b.name,type:b.type,class_name:b.class_name};
     }
     requireOk(['plain_text','browser','version_metadata'].includes(b.type));
     return b;
   });
   for(const name of enabled)bindings.push({name,type:'plain_text',text:'true'});
   const {compatibility_date,compatibility_flags}=old.resources.script_runtime;
   const body=new FormData();
   body.set('metadata',JSON.stringify({main_module:'index.mjs',bindings,compatibility_date,compatibility_flags,
      annotations:{'workers/message':message}}));
   body.set('index.mjs',new Blob([code],{type:'application/javascript+module'}),'index.mjs');
   await checkHead();
   requireOk(await latest()===previous && await current()===previous);
   id=(await api('/versions','POST',body)).id;
   requireOk(valid(id)&&id!==previous);
   const next=await api('/versions/'+id);
   validate(next.resources,env,true);
   requireOk(next.annotations?.['workers/message']===message && preserve(old.resources,enabled)===preserve(next.resources,enabled));
 }
 // Never overwrite concurrent changes or replay an indeterminate write.
 const check=async()=>{
   await checkHead();
   requireOk(await current()===id && await latest()===id && same(await readSchedules(),expected));
 };
 try{
   await checkHead();
   requireOk(await current()===previous && await latest()===id && same(before,await readSchedules()));
   if(!reuse){
     await checkInstallation();
     await checkHead();
     requireOk(await current()===previous && await latest()===id && same(before,await readSchedules()));
     await activate(id);
   }
   requireOk(await current()===id && same(before,await readSchedules()));
   if(!before.includes(cron))await setSchedules(expected);
   await check();
 }catch{
   if(!reuse && await current()===id && await latest()===id){
     const now=await readSchedules();
     if(!before.includes(cron) && same(now,expected))await setSchedules(before);
     if(await current()===id && same(await readSchedules(),before))await activate(previous);
     requireOk(await current()===previous);
   }
   throw Error('Worker- oder Zeitplanstatus prüfen');
 }
 // Only restore the worker activated by this run, after Pages is back on its old version.
 const restore=async()=>{
   if(reuse)return;
   await check();
   if(!before.includes(cron))await setSchedules(before);
   requireOk(await current()===id && await latest()===id && same(await readSchedules(),before));
   await activate(previous);
   requireOk(await current()===previous && same(await readSchedules(),before));
 };
 return {id,previous,check,restore};
}

export async function workerRelease(account,env,root,checkHead,checkInstallation){
 requireOk(env.WORKER_TOKEN && /^[a-f0-9]{32}$/.test(account));
 const cli=fileURLToPath(new URL('../../.github/refpro-test/node_modules/esbuild/bin/esbuild',import.meta.url));
 const script=fileURLToPath(new URL('../../worker/index.mjs',import.meta.url));
 const file=root+'/api.mjs';
 requireOk(spawnSync(cli,[script,'--bundle','--external:node:*','--platform=browser','--format=esm','--outfile='+file],
   {stdio:'ignore',timeout:30000,env:{PATH:env.PATH,HOME:root}}).status===0);
 const code=await readFile(file);
 const api=async(path,method='GET',data)=>{
   const form=data instanceof FormData;
   const r=await fetch('https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/scripts/refpro-api'+path,
     {method,redirect:'error',signal:AbortSignal.timeout(30000),headers:{Authorization:'Bearer '+env.WORKER_TOKEN,
       ...data&&!form?{'content-type':'application/json'}:{}},body:form?data:JSON.stringify(data)});
   requireOk(r.ok);const value=await r.json();requireOk(value.success);return value.result;
 };
 return provision({api,env,code,checkHead,checkInstallation});
}
