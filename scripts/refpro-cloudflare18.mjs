// Fixed GET-only endpoints. Never print provider responses, IDs, headers or bindings.
import {rollbackTargets} from './refpro-cutover18.mjs';
import {operatorAddress,productionProject} from '../worker/approval-mail.mjs';
import {readFile} from 'node:fs/promises';
const source=new URL('../.github/refpro-test/deploy.mjs',import.meta.url);
export async function inspectProvider({check,token,publishable,send=fetch}){
  const account=(await readFile(source,'utf8')).match(/const account = '([a-f0-9]{32})'/)?.[1];
  if(!account || !token || !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(publishable))throw Error('Missing binding');
  const get=async path=>{
    const r=await send('https://api.cloudflare.com/client/v4/accounts/'+account+path,
      {method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(15000)});
    if(!r.ok)throw Error('Cloudflare GET unavailable ('+r.status+')');
    const data=await r.json();
    if(data?.success!==true || !data.result)throw Error('Incomplete Cloudflare metadata');
    return data.result;
  };
  const [project,history,worker,liveJobs,betaJobs]=await Promise.all([
    '/pages/projects/ref-pro','/workers/scripts/refpro-api/deployments','/workers/scripts/refpro-api/settings',
    '/workers/scripts/refpro-api/schedules','/workers/scripts/refpro-api-test/schedules'].map(get));
  const deploy=project.canonical_deployment;
  const binding=project.deployment_configs?.production?.services?.REFPRO_API;
  if(project.name!=='ref-pro'||project.production_branch!=='main'||!project.domains?.includes('ref-pro.de')||
    binding?.service!=='refpro-api'||(binding.environment && binding.environment!=='production')||
    project.deployment_configs.production.services.REFPRO_API_TEST)throw Error('Unexpected production route');
  const rollback=rollbackTargets(check,[deploy],[history.deployments?.[0]]);
  const bindings=worker.bindings;
  const has=(name,type,text)=>bindings.filter(b=>b.name===name && b.type===type &&
    (text===undefined || b.text===text)).length===1;
  const plain=(name,value)=>has(name,'plain_text',value);
  const schedules=[liveJobs,betaJobs].map(x=>Array.isArray(x)?x:x.schedules);
  if(!schedules.every(Array.isArray))throw Error('Missing Worker schedule inventory');
  const status={
    rollbackMatched:true,
    pendingSchedules:schedules.map(x=>x.length),
    compatibility:Boolean(worker.compatibility_date && worker.compatibility_flags?.includes('nodejs_compat')),
    browser:has('BROWSER','browser'),budget:has('BUDGET','durable_object_namespace') &&
      bindings.some(b=>b.name==='BUDGET' && b.class_name==='Budget' && (!b.script_name || b.script_name==='refpro-api')),
    project:plain('SUPABASE_URL',productionProject) && plain('SUPABASE_PUBLISHABLE_KEY',publishable),
    isolation:!bindings.some(b=>b.name==='SUPABASE_BETA_STORAGE_KEY'),
    storage:has('SUPABASE_PRODUCTION_STORAGE_KEY','secret_text'),
    resend:has('RESEND_INVITE_API_KEY','secret_text') && has('RESEND_INVITE_FROM','secret_text'),
    operator:plain('RP18_CONTACT_TO',operatorAddress),
    operations:plain('RP18_OPERATIONS_APPROVED','true'),
    mail:plain('RP18_CONTACT_APPROVED','true') && plain('RP18_MAIL_APPROVED','true'),
    optionalOff:['RP18_DEB_APPROVED','RP18_LOGOS_APPROVED','RP18_EASYREF_APPROVED'].every(k=>!bindings.some(b=>b.name===k && (b.type!=='plain_text'||b.text!=='false')))
  };
  return {status,rollback,schedules};
}
