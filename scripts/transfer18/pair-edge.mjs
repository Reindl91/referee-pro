// Inactive by construction. The only reachable operation is signature
// verification. No service credentials, outbound HTTP, DB or upload route.
import {verifyPairing} from './pairing.mjs';
export function lockedReceiver(config,pgp){
  const reply=(status,result)=>Response.json({result},{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
  return async request=>{
    try{
      if(request.method!=='POST' || new URL(request.url).search ||
         !request.headers.get('authorization')?.startsWith('Bearer ') ||
         !/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||'') ||
         !/^[1-9][0-9]{0,3}$/.test(request.headers.get('content-length')||'') ||
         Date.now()>=config.expires)return reply(403,'closed');
      const raw=await request.text();
      if(raw.length>5500)return reply(403,'closed');
      await verifyPairing(JSON.parse(raw),config,pgp);
      return reply(200,'paired_write_locked');
    }catch{return reply(403,'closed')}
  };
}
