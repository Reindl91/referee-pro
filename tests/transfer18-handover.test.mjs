import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fixture} from './transfer18-fixture.mjs';
import {receiver} from '../scripts/transfer18/handover.mjs';
import {sealReviewed} from '../scripts/transfer18/seal-browser.mjs';
import {live,sha,transferBatch} from '../scripts/transfer18/prepare.mjs';
// Private preparation environment supplies OpenPGP.js separately from the website.
const pgp=createRequire(import.meta.url)('openpgp');
test('Only the pinned operator may send reviewed archives to one live, approved receiver',async()=>{
  const {input,pins}=fixture();
  const keys=async()=>pgp.generateKey({type:'ecc',curve:'curve25519Legacy',userIDs:[{name:'Isolated test'}],format:'object'});
  const {privateKey,publicKey}=await keys();
  const operator=Buffer.from(publicKey.armor()),scriptDigest=sha('test');
  const tar=[Buffer.from('fixture tar 1'),Buffer.from('fixture tar 2')];
  const archives=await Promise.all([input.stage,...input.reviewed,...tar,...input.current].map(async b=>pgp.encrypt({
    message:await pgp.createMessage({binary:b}),encryptionKeys:publicKey,format:'binary'})));
  const gate={target:live,action:'transfer-only',batch:transferBatch(pins),scripts:scriptDigest,
    start:Date.now()-1000,end:Date.now()+60000,sourceFrozen:true,targetFrozen:true,workersStopped:true,
    approved:true,restoreVerified:true,rollbackPinned:true};
  const bindings={pins,pgp,scriptDigest,operator,operatorDigest:sha(operator),readVerifiedGate:async()=>gate};
  const box=await receiver(bindings);
  const local={pgp,scriptDigest,stageHash:pins.stage,archives,privateKey,challenge:box.challenge,digest:box.digest};
  await assert.rejects(sealReviewed({...local,digest:sha('untrusted')}));
  await assert.rejects(sealReviewed({...local,archives:archives.slice().reverse()}));
  await assert.rejects(sealReviewed({...local,archives:[...archives.slice(0,6),archives[5]]}));
  const packet=await sealReviewed(local);
  assert.equal(Buffer.from(packet).includes(input.stage),false);
  assert.deepEqual(await box.open(packet),{stage:input.stage,reviewed:input.reviewed,current:input.current,tar});
  await assert.rejects(box.open(packet));
  const fresh=await receiver(bindings);
  await assert.rejects(fresh.open(packet));
  const corrupt=await receiver(bindings);
  const bad=await sealReviewed({...local,...corrupt});
  bad[bad.length-1]^=1;
  await assert.rejects(corrupt.open(bad));
  const foreign=await receiver({...bindings,operator:Buffer.from((await keys()).publicKey.armor()),
    get operatorDigest(){return sha(this.operator)}});
  await assert.rejects(foreign.open(await sealReviewed({...local,...foreign})));
  const disabled=await receiver(bindings),last=await sealReviewed({...local,...disabled});
  gate.sourceFrozen=false;
  await assert.rejects(disabled.open(last));
});
