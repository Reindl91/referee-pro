import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import * as pgp from 'openpgp';
import {fixture} from './transfer18-fixture.mjs';
import {receiver} from '../scripts/transfer18/handover.mjs';
import {scripts} from '../scripts/transfer18/bundle.mjs';
import {live,sha,transferBatch} from '../scripts/transfer18/prepare.mjs';
import {fileURLToPath} from 'node:url';

test('Private offline build handles four new encrypted files in any order with a synthetic DOM',async()=>{
  const base=await mkdtemp(join(tmpdir(),'rp18-fixture-'));
  try{
    await mkdir(join(base,'delivery'));await mkdir(join(base,'web'));
    const passphrase=randomUUID();
    const keys=await pgp.generateKey({type:'ecc',curve:'curve25519Legacy',passphrase,userIDs:[{name:'Isolated test'}]});
    const operator=Buffer.from(keys.publicKey),publicKey=await pgp.readKey({armoredKey:keys.publicKey});
    const {input,pins}=fixture(),tar=[Buffer.from('fixture tar 1'),Buffer.from('fixture tar 2')];
    const encrypt=async b=>pgp.encrypt({message:await pgp.createMessage({binary:b}),encryptionKeys:publicKey,format:'binary'});
    await writeFile(join(base,'recipient.asc'),operator);
    await writeFile(join(base,'web/seal.cjs'),"'"+sha(operator)+"'");
    for(const [i,suffix] of ['Staging.json','production-database.json','beta-database.json'].entries()){
      const data=[input.stage,...input.reviewed][i],bytes=await encrypt(data);
      const name='RefPro-Bereit-1712-'+suffix+'.pgp';
      await writeFile(join(base,'delivery',name),bytes);
      await writeFile(join(base,name+'.json'),JSON.stringify({sha256:sha(bytes),bytes:bytes.length,plainSHA256:sha(data)}));
    }
    const scriptDigest=sha(JSON.stringify(await scripts()));
    const gate={target:live,action:'transfer-only',batch:transferBatch(pins),scripts:scriptDigest,
      start:Date.now()-1000,end:Date.now()+60000,sourceFrozen:true,targetFrozen:true,workersStopped:true,
      approved:true,restoreVerified:true,rollbackPinned:true};
    const box=await receiver({pins,pgp,scriptDigest,operator,operatorDigest:sha(operator),readVerifiedGate:async()=>gate});
    execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/transfer18/build-offline.mjs',import.meta.url)),base,base]);
    const html=await readFile(join(base,'RefPro-018-Uebergabe.html'),'utf8');
    assert.ok(!html.includes(keys.privateKey) && !html.includes(passphrase) && html.includes("connect-src 'none'"));
    const nodes={request:{files:[new Blob([box.challenge])]},key:{files:[new Blob([keys.privateKey])]},
      fresh:{files:await Promise.all([...tar,...input.current].map(async b=>new Blob([await encrypt(b)])))},
      pw:{value:passphrase},digest:{value:box.digest},state:{},run:{}};
    let packet;
    const window={};window.top=window;
    const context=vm.createContext({window,location:{protocol:'file:'},crypto,openpgp:pgp,
      Uint8Array,TextEncoder,TextDecoder,atob,btoa,Blob,URL:{createObjectURL:x=>{packet=x}},setTimeout:()=>{},
      document:{getElementById:id=>nodes[id],body:{append(){}},createElement:()=>({click(){},remove(){}})}});
    const tags=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.equal(tags.length,2);
    for(const [,js] of tags)assert.ok(html.includes("'sha256-"+createHash('sha256').update(js).digest('base64')+"'"));
    new vm.Script(tags[0][1]);
    vm.runInContext(tags[1][1],context);
    await nodes.run.onclick();
    assert.equal(nodes.pw.value,'');
    assert.ok(packet);
    const opened=await box.open(new Uint8Array(await packet.arrayBuffer()));
    assert.deepEqual(opened,{stage:input.stage,reviewed:input.reviewed,current:input.current,tar});
  }finally{await rm(base,{recursive:true,force:true})}
});
