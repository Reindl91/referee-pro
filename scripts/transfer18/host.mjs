// Bundle these static SQL strings before deployment. No project data or credentials in the bundle.
import {ensure,live,sha,transferBatch} from './prepare.mjs';
import {transfer} from './run.mjs';

export function connectionOptions(env){
  ensure(env.SUPABASE_URL==='https://'+live+'.supabase.co');
  const uri=new URL(env.SUPABASE_DB_URL),host='db.'+live+'.supabase.co';
  ensure(['postgresql:','postgres:'].includes(uri.protocol) && uri.hostname===host &&
    uri.port==='5432' && uri.username==='postgres' && uri.pathname==='/postgres' && uri.password);
  return {host,port:5432,database:'postgres',username:'postgres',password:decodeURIComponent(uri.password),
    ssl:{rejectUnauthorized:true,servername:host},max:1,prepare:false,
    connect_timeout:8,idle_timeout:4,fetch_types:false,onnotice:()=>{}};
}
export function authorized(gate,batch,digest,now=Date.now()){
  return gate?.target===live && gate.action==='transfer-only' && gate.batch===batch &&
    /^[a-f0-9]{64}$/.test(batch) && gate.scripts===digest && /^[a-f0-9]{64}$/.test(digest) &&
    Number.isSafeInteger(gate.start) && Number.isSafeInteger(gate.end) &&
    gate.start<=now && now<gate.end && gate.end-gate.start<=900000 &&
    gate.sourceFrozen===true && gate.targetFrozen===true && gate.workersStopped===true &&
    gate.approved===true && gate.restoreVerified===true && gate.rollbackPinned===true;
}

// Only the private server operator may provide the deployment bindings.
// Do not expose this entry as an HTTP handler. No keys or database rows in results.
export async function execute(input,{env,pins,readVerifiedGate,open,scripts,publish,copyDigest,send=fetch}){
  let sql;
  const stopped={result:'stop_keep_frozen_reconcile'};
  try{
    const digest=sha(JSON.stringify(scripts));
    const batch=transferBatch(pins);
    const approved=async id=>{
      const gate=await readVerifiedGate();
      return id===batch && authorized(gate,id,digest) && typeof publish==='function' &&
        gate.publication==='approved-0.18.0' && /^[a-f0-9]{64}$/.test(copyDigest) && gate.copyDigest===copyDigest;
    };
    ensure(await approved(batch));
    const flags=async()=>{
      const r=await send(env.SUPABASE_URL+'/auth/v1/settings',{headers:{apikey:env.SUPABASE_ANON_KEY},
        redirect:'error',signal:AbortSignal.timeout(8000)});
      ensure(r.ok);
      const auth=await r.json();
      return auth.disable_signup===true && auth.mailer_autoconfirm===false && auth.external?.email===true;
    };
    const options=connectionOptions(env);
    ensure(await flags());
    sql=open(options);
    const host={sql,env,send,scripts,publish,async storageSafe(){
        return sql.begin('read only',async q=>{
          await q`set local search_path=public`;
          const [row]=await q.unsafe(scripts.access);
          return row?.ok===true;
        });
      },
      approvedAndFrozen:approved,restoreAndFallbackConfirmed:async id=>await approved(id) && await flags(),
      async installFollowupSchemaAndPreservation(pin){
        ensure(pin===pins.protected && await approved(batch) && await flags());
        await sql.begin(async q=>{
          await q`set local lock_timeout='5s'`;
          await q`select set_config('refpro.preservation_sha256',${pin},true)`;
          await q.unsafe(scripts.schema);
        });
      }
    };
    return await transfer(input,pins,host);
  }catch{return stopped}
  finally{if(sql)await sql.end({timeout:1}).catch(()=>{});}
}
