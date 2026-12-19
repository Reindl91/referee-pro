import test from 'node:test';
import assert from 'node:assert/strict';
import * as pgp from 'openpgp';
import vm from 'node:vm';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {fixture} from './transfer18-fixture.mjs';
import {prepare,sha} from '../scripts/transfer18/prepare.mjs';
import {lockedReceiver} from '../scripts/transfer18/pair-edge.mjs';

test('Local operator binding checks the exact stage and only produces a non-authorizing receipt',async()=>{
 const base=await mkdtemp(join(tmpdir(),'rp18-start-'));
 try{
  for(const name of ['delivery','web','generalprobe','live'])await mkdir(join(base,name));
  const passphrase=randomUUID();
  const keys=await pgp.generateKey({type:'rsa',rsaBits:3072,passphrase,userIDs:[{name:'Isolated test'}]});
  const operator=Buffer.from(keys.publicKey),publicKey=await pgp.readKey({armoredKey:keys.publicKey});
  const {input,pins}=fixture();
  const stage=JSON.parse(input.stage);
  stage.protected={pin:pins.protected,files:9,bytes:27};
  input.stage=Buffer.from(JSON.stringify(stage));pins.stage=sha(input.stage);
  const write=(name,body)=>writeFile(join(base,name),body);
  await write('recipient.asc',operator);
  await write('web/seal.cjs',"'"+sha(operator)+"'");
  await write('generalprobe/selection.json','fixture');
  await write('live/compare.json','proof');
  await write('live/retention-ref.json',JSON.stringify({inventory:stage.protected}));
  for(const [i,suffix] of ['Staging.json','production-database.json','beta-database.json'].entries()){
    const data=[input.stage,...input.reviewed][i];
    const bytes=await pgp.encrypt({message:await pgp.createMessage({binary:data}),encryptionKeys:publicKey,format:'binary'});
    const name='RefPro-Bereit-1712-'+suffix+'.pgp';
    await write('delivery/'+name,bytes);
    await write(name+'.json',JSON.stringify({sha256:sha(bytes),bytes:bytes.length,plainSHA256:sha(data)}));
  }
  execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/transfer18/build-launch.mjs',import.meta.url)),base,base]);
  const html=await readFile(join(base,'RefPro-018-Start.html'),'utf8');
  const config=JSON.parse(await readFile(join(base,'private-config.json')));
  const tags=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(tags.length,2);
  for(const [,js] of tags)assert.ok(html.includes("'sha256-"+createHash('sha256').update(js).digest('base64')+"'"));
  assert.ok(html.includes("connect-src 'none'") && !html.includes(passphrase) && !html.includes(keys.privateKey));
  const window={};window.top=window;
  const nodes={key:{files:[new Blob([keys.privateKey])]},pw:{value:passphrase},state:{},pair:{},send:{}};
  let saved;
  const ctx=vm.createContext({window,location:{protocol:'file:'},crypto,openpgp:pgp,
    Uint8Array,TextEncoder,TextDecoder,atob,btoa,Blob,URL:{createObjectURL:x=>{saved=x}},setTimeout:()=>{},
    document:{getElementById:id=>nodes[id],body:{append(){}},createElement:()=>({click(){},remove(){}})}});
  vm.runInContext(tags[1][1],ctx);
  await nodes.pair.onclick();
  assert.ok(saved,nodes.state.textContent);assert.equal(nodes.pw.value,'');
  const raw=await saved.text(),ticket=JSON.parse(raw);
  assert.deepEqual(Object.keys(ticket).sort(),['commitment','signature','version']);
  assert.ok(!raw.includes(pins.blocked) && !raw.includes('PRIVATE KEY'));
  const check=lockedReceiver(config,pgp);
  const post=body=>new Request('https://example.invalid/',{method:'POST',body,
    headers:{authorization:'Bearer test','content-length':String(body.length),'content-type':'application/json'}});
  assert.equal((await check(post(raw))).status,200);
  assert.equal((await check(post(JSON.stringify({...ticket,approved:true})))).status,403);
  const bad={...ticket,commitment:sha('stale')};
  assert.equal((await check(post(JSON.stringify(bad)))).status,403);
  const {accounts,blocked,...other}=pins;
  const bound={...other,scope:config.scope,commitment:ticket.commitment};
  const plan=prepare(input,bound);
  assert.equal(plan.reservations.find(x=>x.hold).id,blocked);
  assert.throws(()=>prepare(input,{...bound,scope:sha('changed')}));
 }finally{await rm(base,{recursive:true,force:true})}
});
