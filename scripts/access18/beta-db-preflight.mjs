// Standalone temporary Supabase Edge Function. Beta only. Keep verify_jwt=true.
// No request input enters a connection, query, log or response.
import postgres from 'npm:postgres@3.4.8';
import {createHash,timingSafeEqual} from 'node:crypto';

const beta='ltvfbktnretrccmqotbv';
const reply=(status,result)=>Response.json({result},{status,headers:{'cache-control':'no-store'}});
const encode=value=>new TextEncoder().encode(value);
// A deployment may pin a SHA-256 digest for at most two minutes.
// The high-entropy proof stays in the launcher process. No service key required.
const proofDigest='';
const deadline=0;
async function authorized(request) {
  const remaining=deadline-Date.now();
  if (remaining<=0 || remaining>120000 || !/^[0-9a-f]{64}$/.test(proofDigest) ||
      request.method!=='POST' || new URL(request.url).search ||
      !request.headers.get('authorization')?.startsWith('Bearer ') ||
      request.headers.get('content-length')!=='64') return false;
  const proof=await request.text();
  if(!/^[a-f0-9]{64}$/.test(proof))return false;
  const actual=createHash('sha256').update(proof).digest('hex');
  return timingSafeEqual(encode(actual),encode(proofDigest)) && Date.now()<deadline;
}

export async function check(request,get,open) {
  if (get('SUPABASE_URL')!=='https://'+beta+'.supabase.co' || !(await authorized(request)))
    return reply(403,'denied');
  let client;
  try {
    const uri=new URL(get('SUPABASE_DB_URL'));
    const direct=uri.hostname==='db.'+beta+'.supabase.co' && uri.username==='postgres' && uri.port==='5432';
    const pooled=/^aws-[0-9]+-eu-central-1\.pooler\.supabase\.com$/.test(uri.hostname)
      && uri.username==='postgres.'+beta && ['5432','6543'].includes(uri.port);
    if(!['postgresql:','postgres:'].includes(uri.protocol) || uri.pathname!=='/postgres' ||
       !uri.password || (!direct && !pooled)) return reply(409,'route_unconfirmed');
    const route=direct?'direct':uri.port==='5432'?'session':'transaction';
    // Ignore all URL options. No implicit SSL downgrade or user-provided SQL.
    client=open({host:uri.hostname,port:Number(uri.port),database:'postgres',
      username:uri.username,password:decodeURIComponent(uri.password),
      ssl:{rejectUnauthorized:true,servername:uri.hostname},max:1,prepare:false,
      connect_timeout:8,idle_timeout:2,fetch_types:false,onnotice:()=>{}});
    const ok=await client.begin('read only',async sql=>{
      await sql`set local statement_timeout='5s'`;
      const [row]=await sql`select
        current_setting('transaction_read_only') = 'on' as readonly,
        current_setting('server_version_num')::integer / 10000 = 17 as pg17,
        exists(select 1 from pg_catalog.pg_stat_ssl where pid=pg_backend_pid()
          and ssl and version in ('TLSv1.2','TLSv1.3')) as tls,
        to_regclass('rp17_private.beta_settings') is not null as beta_layer,
        has_table_privilege(current_user,'auth.users','SELECT')
          and has_table_privilege(current_user,'storage.objects','SELECT')
          and has_table_privilege(current_user,'rp17_private.workspaces','SELECT') as allowed`;
      return ['readonly','pg17','tls','beta_layer','allowed'].every(k=>row?.[k]===true);
    });
    return ok ? reply(200,'beta_read_ok_'+route) : reply(409,'requirements_unmet');
  } catch (error) {
    const code=error?.code;
    if (['CERT_HAS_EXPIRED','ERR_TLS_CERT_ALTNAME_INVALID','UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'UNABLE_TO_GET_ISSUER_CERT_LOCALLY','SELF_SIGNED_CERT_IN_CHAIN'].includes(code))
      return reply(503,'tls_unconfirmed');
    if (['CONNECT_TIMEOUT','ECONNREFUSED','ENOTFOUND'].includes(code))return reply(503,'route_unavailable');
    if (['28P01','42501'].includes(code))return reply(503,'permissions_unconfirmed');
    return reply(503,'connection_unconfirmed');
  } finally {
    if(client) await client.end({timeout:1}).catch(()=>{});
  }
}

Deno.serve({onError:()=>reply(503,'unavailable')},
  request=>check(request,name=>Deno.env.get(name),postgres));
