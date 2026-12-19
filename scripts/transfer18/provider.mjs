// Server-only adapter. No automatic entry point. The caller must enforce a separate,
// approved execution window. Neither the staging file nor a client flag is authority.
import {live,ensure,sha} from './prepare.mjs';
const origin='https://'+live+'.supabase.co';
const request=async (url,options,send)=>{
  try {
    const response=await send(origin+url,{...options,redirect:'error',signal:AbortSignal.timeout(15000)});
    ensure(response.ok);
    return response;
  } catch {throw Error('Provider operation not confirmed. Stop and reconcile.')}
};
export function provider(env,send=fetch) {
  ensure(env.SUPABASE_URL===origin && env.SUPABASE_SERVICE_ROLE_KEY && env.SUPABASE_ANON_KEY);
  const admin={apikey:env.SUPABASE_SERVICE_ROLE_KEY,authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY};
  const path=f=>{
    ensure(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(f.owner) &&
      /^[a-f0-9]{64}$/.test(f.sha256) && f.path===f.owner+'/v17/'+f.sha256);
    return '/storage/v1/object/rp-documents/'+f.path;
  };
  return {
    async reserve({id,email,password_hash,email_confirm}){
      ensure(email_confirm===true);
      const r=await request('/auth/v1/admin/users',{method:'POST',
        headers:{...admin,'content-type':'application/json'},
        body:JSON.stringify({id,email,password_hash,email_confirm})},send);
      const u=await r.json().catch(()=>null);
      ensure(u?.id===id && u.email===email && u.email_confirmed_at);
    },
    async verify(f){
      const r=await request(path(f),{method:'GET',headers:admin},send);
      const bytes=new Uint8Array(await r.arrayBuffer());
      ensure(bytes.length===f.size && sha(bytes)===f.sha256);
    },
    // Private application capability. The service key itself bypasses RLS, so
    // constrain destination, bytes, identity, lifetime and each individual use.
    uploads(files,administrator,held,check){
      ensure(files.length===3 && held!==administrator &&
        files.filter(f=>f.owner===administrator).length===2 &&
        files.filter(f=>f.owner===held).length===1 && typeof check==='function');
      const pending=new Map();
      for(const f of files){
        ensure(f.existing===false && !pending.has(f.path) && f.size>0 &&
          f.bytes.length===f.size && sha(f.bytes)===f.sha256);
        pending.set(f.path,{url:path(f),hash:f.sha256,size:f.size,owner:f.owner,mime:f.mime});
      }
      const until=Date.now()+60000;
      return async f=>{
        const item=pending.get(f.path);
        ensure(item && item.owner===f.owner && item.url===path(f) && f.existing===false);
        pending.delete(f.path);
        const body=Uint8Array.from(f.bytes);
        ensure(body.length===item.size && sha(body)===item.hash && await check()===true && Date.now()<until);
        const r=await request(item.url,{method:'POST',headers:{...admin,'x-upsert':'false',
          'content-type':item.mime||'application/octet-stream'},body},send);
        const result=await r.json().catch(()=>null);
        ensure(result?.Key==='rp-documents/'+f.path &&
          /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(result.Id));
        return result.Id;
      };
    }
  };
}
