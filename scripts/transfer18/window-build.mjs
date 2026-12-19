// Private build after both exports. Never accept parameters from the browser.
// The maintenance controller owns the verified window and immutable stop evidence.
import {ensure,live,beta,sha,transferBatch} from './prepare.mjs';
import {authorized} from './host.mjs';
import {verifyPairing} from './pairing.mjs';
import {scripts} from './bundle.mjs';
const hash=/^[a-f0-9]{64}$/;
export async function windowSource({config,proof,pgp,frozen,receipts,copyDigest,provider,now=Date.now()}){
  const {scope,operator,expires,...release}=config;
  ensure(scope===sha(JSON.stringify(release)) && config.operatorDigest===sha(operator) &&
    config.live===live && config.beta===beta && config.scripts===sha(JSON.stringify(await scripts())) &&
    hash.test(copyDigest) && frozen.publication==='approved-0.18.0' && frozen.copyDigest===copyDigest);
  const commitment=await verifyPairing(proof,config,pgp);
  ensure(provider.rollbackMatched===true && provider.pendingSchedules?.length===2 &&
    provider.pendingSchedules.every(n=>n===0) &&
    ['compatibility','browser','budget','project','isolation','storage','resend','operator','optionalOff']
      .every(k=>provider[k]===true));
  ensure(frozen.end>now+90000 && receipts.length===2 && frozen.start<=now &&
    hash.test(frozen.windowId) && frozen.start<=frozen.checkedAt && frozen.checkedAt<=now &&
    now-frozen.checkedAt<60000);
  const current=[],tar=[];
  for(const [i,r] of receipts.entries()){
    ensure(r.project===[live,beta][i] && r.windowId===frozen.windowId && r.operatorDigest===config.operatorDigest &&
      frozen.start<=r.captured && r.captured<=frozen.checkedAt && r.restoreVerified===true);
    for(const [item,out] of [[r.database,current],[r.storage,tar]]){
      ensure(hash.test(item.clearDigest) && hash.test(item.digest));
      if(item.encrypted instanceof Uint8Array)ensure(item.encrypted.length>0 && sha(item.encrypted)===item.digest);
      else ensure(frozen.projectReceipts?.[i]===sha(JSON.stringify(r)) && Number.isSafeInteger(item.bytes) && item.bytes>0);
      out.push(item.clearDigest);
    }
  }
  ensure(new Set([...current,...tar]).size===4);
  const batch=transferBatch({stage:config.hashes[0],current,tar,decision:config.decision,
    approvalRecord:config.approvalRecord,protected:config.protected,commitment,scope,choices:81,betaFinance:17});
  const gate={target:live,action:'transfer-only',batch,scripts:config.scripts,copyDigest,
    publication:frozen.publication,start:frozen.start,end:frozen.end,sourceFrozen:frozen.sourceFrozen,
    targetFrozen:frozen.targetFrozen,workersStopped:frozen.workersStopped,approved:frozen.approved,
    restoreVerified:frozen.restoreVerified,rollbackPinned:frozen.rollbackPinned};
  ensure(authorized(gate,batch,config.scripts,now));
  const exports={config,proof,current,tar};
  return Object.entries(exports).map(([k,v])=>'export const '+k+'=Object.freeze('+JSON.stringify(v)+');').join('\n')+
    '\nconst gate=Object.freeze('+JSON.stringify(gate)+');\n'+
    'export async function readVerifiedGate(){const now=Date.now();return gate.start<=now && now<gate.end?gate:null}\n';
}
