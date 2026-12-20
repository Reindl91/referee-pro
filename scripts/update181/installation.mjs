import {createHash,randomBytes} from 'node:crypto';
const hash=value=>createHash('sha256').update(value).digest('hex');
const endpoint='https://ricpnsfulcepzcseylnm.supabase.co/rest/v1/rpc/refpro_install_check';

// Authenticity comes from the pinned production HTTPS endpoint and the independently
// installed database record. The public challenge provides freshness, not a signature.
export async function assertInstalled(env,digest,request=fetch){
  const key=env.REFPRO_PUBLISHABLE,contract=env.SCHEMA_DIGEST;
  try{
    if(!/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key) || !/^[0-9a-f]{64}$/.test(contract) ||
       !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA) || !/^[a-f0-9]{64}$/.test(digest))throw Error();
    const challenge=hash([env.GITHUB_SHA,digest,randomBytes(32).toString('hex')].join('/'));
    const res=await request(endpoint,{method:'POST',redirect:'error',cache:'no-store',
      signal:AbortSignal.timeout(10000),headers:{apikey:key,Accept:'application/json','Content-Type':'application/json','Cache-Control':'no-store'},
      body:JSON.stringify({p_contract:contract,p_challenge:challenge})});
    if(res.status!==200 || res.redirected || !/^application\/json(?:;|$)/i.test(res.headers.get('content-type')||'') ||
       await res.json()!==hash('refpro-install-v1/'+contract+'/'+challenge))throw Error();
  }catch{throw Error('Installationsnachweis fehlt oder ist nicht aktuell.')}
}
