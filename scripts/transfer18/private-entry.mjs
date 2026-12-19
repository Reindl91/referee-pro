// Private server runtime only. No raw-data or HTTP entry point.
import {publication} from './publication.mjs';
import {execute} from './host.mjs';
import {receiver} from './handover.mjs';
import {unpack} from './archive.mjs';
import {sha} from './prepare.mjs';
const copy=Object.freeze(__REFPRO_TEXTS__);
const scripts=Object.freeze(__REFPRO_SQL__);
export const scriptDigest=sha(JSON.stringify(scripts));
export async function start(bindings) {
  const box=await receiver({...bindings,scriptDigest});
  return {challenge:box.challenge,digest:box.digest,async receive(packet){
    let approved;
    try{
      approved=await box.open(packet);
      const input=unpack(approved,bindings.pins);
      // A separate, server-side authorization pins the actual public text.
      const gate=await bindings.readVerifiedGate();
      if(gate?.publication!=='approved-0.18.0')throw Error('Publication closed');
      const publish=publication(input.current[1],copy,gate.copyDigest);
      return await execute(input,{...bindings,scripts,publish,copyDigest:gate.copyDigest});
    }catch{
      return {result:'stop_keep_frozen_reconcile'};
    }finally{
      if(approved)for(const bytes of [approved.stage,...approved.reviewed,...approved.current,...approved.tar])bytes.fill(0);
    }
  }};
}
