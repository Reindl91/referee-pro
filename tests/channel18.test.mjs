import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {acceptSocket} from '../scripts/transfer18/channel.mjs';
import {sha,live} from '../scripts/transfer18/prepare.mjs';
const proof={signature:'mock-signature'};
function fake(){
  let clock=Date.now(),calls=0,imports=0,closed=false;
  const messages=[];
  const socket={send:s=>messages.push(s),close(){closed=true}};
  const challenge=Buffer.from(JSON.stringify({project:live,end:clock+200000}));
  acceptSocket({socket,proof,now:()=>clock,start:async()=>{
    calls++;return {challenge,digest:sha(challenge),receive:async data=>{
      assert.equal(data.length,70000);imports++;
      return {result:'import_verified_keep_site_closed'};
    }};
  }});
  socket.onopen();
  const post=data=>socket.onmessage({data});
  const auth=()=>post(createHmac('sha256',proof.signature).update('RefPro-018-channel-v1:'+messages[0]).digest('hex'));
  return {post,auth,messages,state:()=>({closed,calls,imports}),expire:()=>clock+=81000};
}
test('channel does not release a challenge on missing proof and never consumes partial, late or oversized packets',async()=>{
  for(const mode of ['proof','late','oversize','partial']){
    const x=fake();
    if(mode==='proof')await x.post('0'.repeat(64));
    else{
      await x.auth();
      if(mode==='late')x.expire();
      await x.post(mode==='oversize'?'33554432':'70000');
      if(mode==='partial'){await x.post(new ArrayBuffer(23));await x.post('ignore')}
    }
    assert.deepEqual(x.state(),{closed:true,calls:mode==='proof'?0:1,imports:0});
  }
});
test('channel accepts only one bounded packet and returns only the outcome',async()=>{
  const x=fake();await x.auth();
  const {header,digest}=JSON.parse(x.messages[1]);
  assert.equal(sha(header),digest);
  await x.post('70000');
  await x.post(new ArrayBuffer(65536));
  await x.post(new ArrayBuffer(4464));
  await x.post('70000');
  assert.deepEqual(x.state(),{closed:true,calls:1,imports:1});
  assert.equal(x.messages.at(-1),'verified');
});
test('private HTML connects only to the project, uses the proof locally and sends only bounded encrypted bytes',async()=>{
  const {execFileSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url');
  const {readFile,mkdtemp,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {createHash}=await import('node:crypto');
  const {runInNewContext}=await import('node:vm');
  const dir=await mkdtemp(tmpdir()+'/refpro-channel-');
  try{
    execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/transfer18/build-channel.mjs',import.meta.url)),dir]);
    const html=await readFile(dir+'/RefPro-018-Kanal.html','utf8');
    const js=html.match(/<script>([\s\S]*?)<\/script>/)[1];
    assert.ok(html.includes("'sha256-"+createHash('sha256').update(js).digest('base64')+"'"));
    assert.doesNotMatch(html,/type=password|accept=".asc"/);
    const nodes={proof:{files:[]},packet:{files:[]},left:{},hash:{},download:{click(){}},connect:{},send:{},status:{}};
    const window={};window.top=window;
    let client;
    const sent=[];
    class WebSocket{
      constructor(url){assert.equal(url,'wss://'+live+'.supabase.co/functions/v1/rp18-live-channel');client=this;this.readyState=1}
      send(data){sent.push(data)}
      close(){this.readyState=3}
    }
    runInNewContext(js,{window,WebSocket,location:{protocol:'file:'},crypto,performance,
      Uint8Array,TextEncoder,Blob,URL:{createObjectURL:()=>''},setInterval:()=>{},
      document:{getElementById:id=>nodes[id]}});
    await nodes.connect.onclick();
    assert.equal(client,undefined);
    const signature='-----BEGIN PGP SIGNATURE-----synthetic';
    nodes.proof.files=[new File([JSON.stringify({version:1,signature})],'RefPro-Startnachweis.json')];
    await nodes.connect.onclick();
    const nonce='a'.repeat(64);
    await client.onmessage({data:nonce});
    assert.deepEqual(sent,[createHmac('sha256',signature).update('RefPro-018-channel-v1:'+nonce).digest('hex')]);
    const header=JSON.stringify({project:live});
    await client.onmessage({data:JSON.stringify({header,digest:sha(header),remaining:79000})});
    assert.equal(nodes.hash.textContent,sha(header));
    nodes.packet.files=[new File(['fixture'],'wrong.asc')];
    await nodes.send.onclick();
    assert.equal(sent.length,1);
    nodes.packet.files=[new File([new Uint8Array(70000)],'RefPro-018-Uebergabe.bin')];
    await nodes.send.onclick();
    assert.equal(sent[1],'70000');
    assert.deepEqual(sent.slice(2).map(x=>x.length),[65536,4464]);
    await client.onmessage({data:'verified'});
    assert.match(nodes.status.textContent,/Übernahme geprüft/);
  }finally{await rm(dir,{recursive:true})}
});
test('private window refuses stale checks, changed ciphertext, missing operator route or continuing timers',async()=>{
  const {windowSource}=await import('../scripts/transfer18/window-build.mjs');
  const {scripts}=await import('../scripts/transfer18/bundle.mjs');
  const {beta}=await import('../scripts/transfer18/prepare.mjs');
  const operator='test',operatorDigest=sha(operator);
  const release={live,beta,operatorDigest,hashes:[sha('stage')],decision:sha('decision'),protected:sha('inventory'),
    approvalRecord:sha('approval'),scripts:sha(JSON.stringify(await scripts()))};
  const config={...release,scope:sha(JSON.stringify(release)),operator};
  const now=Date.now(),copyDigest=sha('copy'),windowId=sha('window');
  const frozen={copyDigest,windowId,publication:'approved-0.18.0',start:now-120000,end:now+600000,checkedAt:now-1000,
    sourceFrozen:true,targetFrozen:true,workersStopped:true,approved:true,restoreVerified:true,rollbackPinned:true};
  const provider={pendingSchedules:[0,0],rollbackMatched:true,compatibility:true,browser:true,budget:true,project:true,
    isolation:true,storage:true,resend:true,operator:true,optionalOff:true};
  const item=s=>({encrypted:Buffer.from(s),digest:sha(s),clearDigest:sha('plain'+s)});
  const receipts=[live,beta].map(project=>({project,windowId,operatorDigest,captured:now-90000,restoreVerified:true,
    database:item('db'+project),storage:item('tar'+project)}));
  const pgp={readSignature:()=>true,readKey:()=>({isPrivate:()=>false}),createMessage:()=>true,
    verify:()=>({signatures:[{verified:true}]})};
  const opts={config,proof:{version:1,commitment:sha('fixture'),signature:'fixture'},pgp,frozen,receipts,copyDigest,provider,now};
  const source=await windowSource(opts);
  assert.ok(!source.includes('db'+live));
  const mod=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  assert.equal((await mod.readVerifiedGate()).copyDigest,copyDigest);
  for(const delta of [{checkedAt:now-61000},{sourceFrozen:false},{rollbackPinned:false},{end:now+85000},{approved:false}])
    await assert.rejects(windowSource({...opts,frozen:{...frozen,...delta}}));
  for(const delta of [{operator:false},{pendingSchedules:[0,1]}])
    await assert.rejects(windowSource({...opts,provider:{...provider,...delta}}));
  receipts[0].storage.encrypted[0]++;
  await assert.rejects(windowSource(opts));
});
