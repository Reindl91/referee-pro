// Dedicated endpoint. No third-party relay, no client-chosen query, host or recipient.
// Only hashes (never archive contents) go into the private write-stop receipt.
import {capture} from './cutoff-host.mjs';
import {ensure,live,beta,sha} from './prepare.mjs';
import {timingSafeEqual} from 'node:crypto';
import {Buffer} from 'node:buffer';

export function downloadEndpoint({config:c,env,pgp,open,clock=Date.now}){
  let spent=false;
  const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff',
    'access-control-allow-origin':'null','access-control-expose-headers':'x-rp-size, x-rp-db, x-rp-files'};
  const closed=()=>new Response(null,{status:403,headers});
  const ready=async()=>!(![live,beta].includes(c.project) ||
    env.SUPABASE_URL!=='https://'+c.project+'.supabase.co' ||
    c.action!=='encrypted-export-only' || !/^[a-f0-9]{64}$/.test(c.windowId) ||
    !(c.start<=clock() && clock()<c.end && c.end-c.start<=600000) ||
    ![c.sourceFrozen,c.targetFrozen,c.workersStopped,c.rollbackPinned].every(x=>x===true));
  return async request=>{
    try{
      ensure(!spent && await ready() && !new URL(request.url).search && request.headers.get('origin')==='null');
      if(request.method==='GET')return new Response(c.windowId,{headers});
      ensure(request.method==='POST' && request.headers.get('content-length')==='64' &&
        request.headers.get('content-type')?.startsWith('text/plain'));
      const proof=await request.text();
      ensure(!spent && /^[a-f0-9]{64}$/.test(proof) &&
        timingSafeEqual(Buffer.from(sha(proof)),Buffer.from(c.proofDigest)));
      spent=true;
      const {database,storage}=await capture({project:c.project,operator:c.operator,operatorDigest:c.operatorDigest,
        snapshotSQL:c.sql,freezeSQL:c.freezeSQL,windowId:c.windowId,expectedInventory:c.inventory,
        pgp,open,stillFrozen:ready,env,recordReceipt:true});
      ensure(await ready());
      return new Response(new Blob([database.encrypted,storage.encrypted]),{headers:{...headers,
        'content-type':'application/octet-stream','x-rp-size':String(database.encrypted.length),
        'x-rp-db':database.digest,'x-rp-files':storage.digest}});
    }catch{return closed()}
  };
}
