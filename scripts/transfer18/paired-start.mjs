// Fixed server binding. No externally supplied callbacks, gates or SQL.
import {ensure,sha,live,beta} from './prepare.mjs';
import {verifyPairing} from './pairing.mjs';
import {start,scriptDigest} from './private-entry.mjs';
export {scriptDigest};
export {acceptSocket} from './channel.mjs';
export async function pairedStart({config,proof,pgp,open,env,readVerifiedGate,current,tar}){
  const {scope,operator,expires,...release}=config;
  ensure(scope===sha(JSON.stringify(release)) && typeof readVerifiedGate==='function');
  ensure(config.live===live && config.beta===beta && config.scripts===scriptDigest &&
    config.operatorDigest===sha(config.operator) && config.hashes.length===3 &&
    current.length===2 && tar.length===2 &&
    [...current,...tar].every(h=>/^[0-9a-f]{64}$/.test(h)));
  const commitment=await verifyPairing(proof,config,pgp);
  const pins={stage:config.hashes[0],current,tar,decision:config.decision,
    approvalRecord:config.approvalRecord,protected:config.protected,
    scope:config.scope,commitment,choices:81,betaFinance:17};
  return start({pins,pgp,open,env,readVerifiedGate,operatorDigest:config.operatorDigest,
    operator:new TextEncoder().encode(config.operator)});
}
