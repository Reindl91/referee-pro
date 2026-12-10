import {randomBytes} from 'node:crypto';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

const upstream = 'referee-pro-deb';
const clone = 'referee-pro-deb-test';
const test = 'refpro-api-test';
const host = 'referee-pro-deb-test.reindlflorian2.workers.dev';
const sourceVersion = 'ce219ea7-6010-42fd-9ae6-b0c70bf75732';
const expectedBindings = 'BROWSER:browser,REFEREE_API_TOKEN:secret_text';
const bindingNames = bindings => bindings.map(b => b.name + ':' + b.type).sort().join(',');

export async function provisionIsolatedDeb({account,token}) {
  const {GITHUB_REF:ref,GITHUB_REPOSITORY:repo}=process.env;
  if (account!=='592509232ed4ce691b426ea1194d67bf' || ref!=='refs/heads/test/refpro-0.17-isolated' || repo!=='Reindl91/referee-pro' || !token) throw Error('DEB test setup is restricted to the isolated environment.');
  const base='https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/scripts/';
  const safe=new Set();
  function require(condition,message) {if(!condition){safe.add(message);throw Error(message);}}
  async function request(name,suffix='',method='GET',body) {
    require([upstream,clone,test].includes(name) && (name!==upstream || method==='GET'),'Unexpected operation target.');
    const res=await fetch(base+name+suffix,{method,headers:{Authorization:'Bearer '+token,...(body && !(body instanceof FormData)?{'Content-Type':'application/json'}:{})},body:body instanceof FormData?body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(30000)});
    return res;
  }
  async function parsed(res,label) {
    require(res.ok,label+' failed: HTTP '+res.status);
    const data=await res.json();
    require(data.success===true,label+' was rejected.');
    return data.result;
  }
  async function api(name,suffix,method='GET',body) {return parsed(await request(name,suffix,method,body),method+' '+name+suffix);}
  async function active(name) {
    const d=await api(name,'/deployments');
    const versions=d?.deployments?.[0]?.versions;
    require(versions?.length===1 && versions[0].percentage===100,'Expected exactly one active source version.');
    return versions[0].version_id;
  }
  async function probe(key) {
    const res=await fetch('https://'+host+'/__refpro_auth_probe_not_a_route__',{headers:key?{Authorization:'Bearer '+key}:{},redirect:'error',signal:AbortSignal.timeout(15000)});
    await res.body?.cancel().catch(()=>{});
    return res.status;
  }
  try {
    const testSettings=await api(test,'/settings');
    const bindings=testSettings.bindings||[];
    require(bindings.some(b=>b.name==='SUPABASE_URL' && b.text==='https://ltvfbktnretrccmqotbv.supabase.co'),'Unexpected test Supabase configuration.');
    require(bindings.some(b=>b.name==='DEB_UPSTREAM' && b.text==='https://'+host),'Unexpected test upstream URL.');
    const cloneResponse=await request(clone,'/settings');
    const hasTestKey=bindings.some(b=>b.name==='DEB_UPSTREAM_TOKEN' && b.type==='secret_text');
    if(cloneResponse.ok) {
      const current=await parsed(cloneResponse,'Read existing test-only DEB worker');
      require(bindingNames(current.bindings||[])===expectedBindings && hasTestKey,'Existing test DEB worker or key needs manual review; no overwrite.');
      const sub=await api(clone,'/subdomain');
      require(sub.enabled===true && sub.previews_enabled===false,'Unexpected existing DEB test route.');
      require(await probe()===401,'Existing test worker did not reject unauthenticated request.');
      console.log('Isolated DEB worker and test secret already exist; preserved.');
      return;
    }
    await cloneResponse.body?.cancel().catch(()=>{});
    require(cloneResponse.status===404 && !hasTestKey,'Cannot establish that the isolated DEB worker and test secret are new; no overwrite.');
    require(await active(upstream)===sourceVersion,'Source DEB worker version changed; no edits made.');
    const latest=await api(upstream,'/versions');
    require(latest?.items?.[0]?.id===sourceVersion,'Source latest version differs from active; no edits made.');
    const sourceSettings=await api(upstream,'/settings');
    require(bindingNames(sourceSettings.bindings||[])===expectedBindings,'Unexpected source bindings; no edits made.');
    require(sourceSettings.compatibility_date==='2026-12-08' && !(sourceSettings.compatibility_flags||[]).length,'Unexpected source compatibility settings.');
    const res=await request(upstream,'/content/v2');
    require(res.ok,'Read source code failed: HTTP '+res.status);
    const type=res.headers.get('content-type')||'';
    const modules=[];
    if(type.includes('multipart/form-data')){
      for(const [name,value] of await res.formData()){
        if(/\.(m?js|ts)$/.test(name)) modules.push([name,typeof value==='string'?value:await value.text()]);
        else require(name==='metadata','Unexpected source module; no edits made.');
      }
    } else if(/javascript|text\/plain|octet-stream/.test(type)) modules.push(['index.mjs',await res.text()]);
    require(modules.length===1,'Expected a single bundled JavaScript module.');
    const [filename,source]=modules[0];
    require(/^[a-zA-Z0-9_./-]+\.(m?js|ts)$/.test(filename) && !filename.includes('..'),'Unexpected source module name.');
    require(/export\s+default/.test(source) && (source.match(/\bREFEREE_API_TOKEN\b/g)||[]).length===2 && /!\s*env\.REFEREE_API_TOKEN\s*\|\|/.test(source) && /["']Bearer ["']\s*\+\s*env\.REFEREE_API_TOKEN/.test(source) && /\b401\b/.test(source),'Source authorization guard not recognized; no edits made.');
    const temp=await mkdtemp(join(tmpdir(),'refpro-deb-test-'));
    try {
      const file=join(temp,'worker.mjs');
      await writeFile(file,source,{mode:0o600});
      require(spawnSync(process.execPath,['--check',file],{stdio:'ignore'}).status===0,'Source JavaScript syntax check failed.');
    } finally {await rm(temp,{recursive:true,force:true});}
    require(await active(upstream)===sourceVersion && (await api(upstream,'/versions'))?.items?.[0]?.id===sourceVersion,'Concurrent source update; no edits made.');
    const key=randomBytes(32).toString('hex');
    const form=new FormData();
    form.append('metadata',JSON.stringify({main_module:filename,compatibility_date:sourceSettings.compatibility_date,compatibility_flags:sourceSettings.compatibility_flags||[],bindings:[{name:'BROWSER',type:'browser'},{name:'REFEREE_API_TOKEN',type:'secret_text',text:key}]}));
    form.append(filename,new Blob([source],{type:'application/javascript+module'}),filename);
    await api(clone,'','PUT',form);
    console.log('Created isolated DEB worker with new private key; original worker was read only.');
    const actual=await api(clone,'/settings');
    require(bindingNames(actual.bindings||[])===expectedBindings,'New test worker binding check failed.');
    await api(clone,'/subdomain','POST',{enabled:true,previews_enabled:false});
    // A non-existent route should be rejected before scraping; verify no key or wrong key gets 401.
    let rejected,wrong,valid;
    for(let i=0;i<3;i++){
      try {rejected=await probe();wrong=await probe('invalid-refpro-test-key');valid=await probe(key);}catch{}
      if(rejected===401 && wrong===401 && valid===404)break;
      if(i<2)await new Promise(resolve=>setTimeout(resolve,3000));
    }
    require(rejected===401 && wrong===401 && valid===404,'New test worker authentication probe failed (statuses '+[rejected,wrong,valid].join('/')+'); no test API secret installed.');
    await api(test,'/secrets','PUT',{name:'DEB_UPSTREAM_TOKEN',type:'secret_text',text:key});
    const after=await api(test,'/settings');
    require((after.bindings||[]).some(b=>b.name==='DEB_UPSTREAM_TOKEN' && b.type==='secret_text'),'Test API secret verification failed.');
    require(await active(upstream)===sourceVersion,'Source changed concurrently; no source writes were made.');
    console.log('Isolated DEB worker authentication verified and test API secret installed. Production upstream unchanged.');
  } catch(error) {
    throw Error(safe.has(error.message)?error.message:'DEB test setup stopped on unexpected response; no credential values were logged.');
  }
}
