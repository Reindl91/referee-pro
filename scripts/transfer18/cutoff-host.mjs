// The deployment supplies a fixed snapshot SELECT and the actual window.
// Never read a project, SQL, approval or recipient from an HTTP request.
import {Buffer} from 'node:buffer';
import {live,beta,ensure} from './prepare.mjs';
import {exportCutoff} from './cutoff.mjs';

export async function capture({env,project,open,send=fetch,snapshotSQL,freezeSQL,windowId,stillFrozen,recordReceipt=false,...trusted}){
  ensure([live,beta].includes(project) && env.SUPABASE_URL==='https://'+project+'.supabase.co' &&
    env.SUPABASE_SERVICE_ROLE_KEY && await stillFrozen()===true);
  const uri=new URL(env.SUPABASE_DB_URL),host='db.'+project+'.supabase.co';
  ensure(['postgresql:','postgres:'].includes(uri.protocol) && uri.hostname===host &&
    uri.port==='5432' && uri.username==='postgres' && uri.pathname==='/postgres' && uri.password);
  const sql=open({host,port:5432,database:'postgres',username:'postgres',password:decodeURIComponent(uri.password),
    ssl:{rejectUnauthorized:true,servername:host},max:1,prepare:false,
    connect_timeout:8,idle_timeout:4,fetch_types:false,onnotice:()=>{}});
  try{
    const readSnapshot=()=>sql.begin('read only',async q=>{
      await q`set local statement_timeout='15s'`;
      await q`set local timezone='UTC'`;
      const [check]=await q`select current_setting('transaction_read_only')='on'
        and exists(select from pg_stat_ssl where pid=pg_backend_pid() and ssl and version in ('TLSv1.2','TLSv1.3')) as ok`;
      ensure(check?.ok===true);
      const [guard]=await q.unsafe(freezeSQL,[windowId]);
      ensure(guard?.ok===true);
      const result=await q.unsafe(snapshotSQL);
      ensure(result.length===1 && typeof result[0].doc==='string');
      return Buffer.from(result[0].doc);
    });
    const readObject=async(name,meta)=>{
      ensure(/^[0-9a-f-]{36}\/v17\/[0-9a-f]{64}$/.test(name) && meta.size>0 && meta.size<=32*1024*1024);
      const key=env.SUPABASE_SERVICE_ROLE_KEY;
      const r=await send(env.SUPABASE_URL+'/storage/v1/object/authenticated/rp-documents/'+name,{
        method:'GET',headers:{apikey:key,authorization:'Bearer '+key},redirect:'error',
        signal:AbortSignal.timeout(10000)});
      ensure(r.status===200);
      const tag=meta.eTag||meta.etag;
      if(tag)ensure((r.headers.get('etag')||'').replaceAll('"','')===tag.replaceAll('"',''));
      return new Uint8Array(await r.arrayBuffer());
    };
    const result=await exportCutoff({...trusted,project,stillFrozen,readSnapshot,readObject});
    if(recordReceipt){
      const fingerprint=x=>({digest:x.digest,clearDigest:x.clearDigest,bytes:x.encrypted.length});
      const receipt={project,windowId,operatorDigest:trusted.operatorDigest,captured:Date.now(),
        restoreVerified:true,database:fingerprint(result.database),storage:fingerprint(result.storage)};
      await sql.begin(async q=>{
        const [guard]=await q.unsafe(freezeSQL,[windowId]);
        ensure(guard?.ok===true && await stillFrozen());
        await q`insert into rp18_stop.receipt(fingerprint) values(${q.json(receipt)})`;
      });
    }
    return result;
  }finally{await sql.end({timeout:1}).catch(()=>{})}
}
