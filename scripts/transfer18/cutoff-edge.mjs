// Deploy only during an independently confirmed write stop. Gateway JWT is
// mandatory in addition to the one-run proof. Response contains ciphertext only.
import {sha,ensure,live,beta} from './prepare.mjs';
import {capture} from './cutoff-host.mjs';
import {timingSafeEqual} from 'node:crypto';
import {Buffer} from 'node:buffer';

export function cutoffEndpoint({config,env,pgp,open,clock=Date.now}){
  let spent=false;
  const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff'};
  const closed=()=>new Response(null,{status:403,headers});
  const ready=async()=>{
    const now=clock();
    return [live,beta].includes(config.project) &&
      env.SUPABASE_URL==='https://'+config.project+'.supabase.co' &&
      config.start<=now && now<config.end && config.end-config.start<=120000 &&
      config.sourceFrozen===true && config.targetFrozen===true &&
      config.workersStopped===true && config.rollbackPinned===true &&
      config.action==='encrypted-export-only' && /^[a-f0-9]{64}$/.test(config.windowId) && config.proofDigest?.length===64;
  };
  return async request=>{
    try{
      if(spent || request.method!=='POST' || new URL(request.url).search ||
         !request.headers.get('authorization')?.startsWith('Bearer ') ||
         request.headers.get('content-length')!=='64' || !(await ready()))return closed();
      const challenge=await request.text();
      if(spent || !/^[a-f0-9]{64}$/.test(challenge) ||
         !timingSafeEqual(Buffer.from(sha(challenge)),Buffer.from(config.proofDigest)))return closed();
      spent=true;
      const {database,storage}=await capture({project:config.project,operator:config.operator,
        operatorDigest:config.operatorDigest,snapshotSQL:config.sql,windowId:config.windowId,freezeSQL:config.freezeSQL,expectedInventory:config.inventory,
        pgp,open,stillFrozen:ready,env});
      const [db,tar]=[database,storage].map(x=>x.encrypted);
      ensure(db.length>0 && tar.length>0);
      return new Response(new Blob([db,tar]),{headers:{...headers,'content-type':'application/octet-stream',
        'x-rp-database-size':String(db.length),'x-rp-database-sha256':database.digest,
        'x-rp-storage-sha256':storage.digest,'x-rp-database-plain-sha256':database.clearDigest,
        'x-rp-storage-plain-sha256':storage.clearDigest}});
    }catch{return closed()}
  };
}
