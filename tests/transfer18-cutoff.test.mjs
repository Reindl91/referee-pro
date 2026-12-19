import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as pgp from 'openpgp';
import {fixture,id} from './transfer18-fixture.mjs';
import {sha,live,beta} from '../scripts/transfer18/prepare.mjs';
import {exportCutoff} from '../scripts/transfer18/cutoff.mjs';
import {capture} from '../scripts/transfer18/cutoff-host.mjs';
import {unpack} from '../scripts/transfer18/archive.mjs';
import {execFileSync} from 'node:child_process';
test('Both new frozen exports decrypt with the intended key and match the private receiver',async()=>{
  const keys=await pgp.generateKey({type:'rsa',rsaBits:3072,userIDs:[{name:'Isolated export'}],format:'object'});
  const operator=keys.publicKey.armor(),operatorDigest=sha(operator);
  const {input,pins}=fixture(),current=[],tar=[];
  for(const [i,project] of [live,beta].entries()){
    const snapshot=JSON.parse(input.current[i]);
    snapshot.catalog={functions:[1],columns:[1]};
    const rows=snapshot.tables['storage.objects'];
    rows.forEach((o,j)=>{o.id=id(100+j)});
    if(i)for(const k of Object.keys(snapshot.tables['rp17_private.workspaces'][0].snapshot.files))
      if(k.includes(':0-'))delete snapshot.tables['rp17_private.workspaces'][0].snapshot.files[k];
    const expectedInventory=sha(rows.slice().sort((a,b)=>a.name<b.name?-1:1)
      .map(o=>[o.id,o.name,o.metadata.size,o.owner_id].join('|')).join('\n'));
    const readSnapshot=()=>Buffer.from(JSON.stringify(snapshot));
    const readObject=name=>Buffer.from(input.archives[i].get(name));
    const opts={project,operator,operatorDigest,pgp,readSnapshot,readObject,expectedInventory,stillFrozen:async()=>true};
    const result=await exportCutoff(opts);
    const open=async x=>{
      assert.equal(sha(x.encrypted),x.digest);
      const message=await pgp.readMessage({binaryMessage:x.encrypted});
      const {data}=await pgp.decrypt({message,decryptionKeys:keys.privateKey,format:'binary'});
      assert.equal(sha(data),x.clearDigest);
      return Buffer.from(data);
    };
    current.push(await open(result.database));
    tar.push(await open(result.storage));
    assert.deepEqual(current[i],readSnapshot());
    assert.equal(execFileSync('tar',['-tf','-'],{input:tar[i]}).toString().trim().split('\n').length,rows.length+1);
    await assert.rejects(exportCutoff({...opts,operatorDigest:sha('different')}));
    await assert.rejects(exportCutoff({...opts,stillFrozen:async()=>false}));
    await assert.rejects(exportCutoff({...opts,readObject:()=>Buffer.from('bad')}));
    let count=0;
    await assert.rejects(exportCutoff({...opts,readSnapshot:()=>count++?Buffer.from('changed'):readSnapshot()}));
    await assert.rejects(capture({...opts,env:{SUPABASE_URL:'https://other.invalid'}}));
  }
  const recovered=unpack({current,reviewed:input.reviewed,tar,stage:input.stage},{...pins,current:current.map(sha),tar:tar.map(sha)});
  for(const [i,files] of input.archives.entries())for(const [path,data] of files)
    assert.deepEqual(recovered.archives[i].get(path),data);
});

test('Export route stays closed without independent freeze, exact project and ephemeral proof',async()=>{
  const {cutoffEndpoint}=await import('../scripts/transfer18/cutoff-edge.mjs');
  const ephemeral='1'.repeat(64);
  const config={action:'encrypted-export-only',windowId:sha('window'),project:live,proofDigest:sha(ephemeral),
    sourceFrozen:true,targetFrozen:true,workersStopped:true,rollbackPinned:true,start:50,end:120000};
  const env={SUPABASE_URL:'https://'+live+'.supabase.co',SUPABASE_DB_URL:'postgres://postgres:example@db.'+live+
    '.supabase.co:5432/postgres',SUPABASE_SERVICE_ROLE_KEY:'fixture'};
  let opened=0;
  const open=()=>{opened++;throw Error('Closed')};
  const req=(body=ephemeral,url='https://example.invalid/',auth='Bearer fixture')=>new Request(url,{
    method:'POST',body,headers:{'content-length':String(body.length),authorization:auth}});
  for(const [field,value] of [['sourceFrozen',false],['targetFrozen',false],['workersStopped',false],
    ['project',beta],['rollbackPinned',false],['windowId',''],['end',150000],['end',52],['action','transfer']]){
    const f=cutoffEndpoint({env,config:{...config,[field]:value},clock:()=>100,open});
    assert.equal((await f(req())).status,403);
  }
  const f=cutoffEndpoint({env,config,clock:()=>100,open});
  for(const r of [req('0'.repeat(64)),req(ephemeral,'https://example.invalid/?extra'),req(ephemeral,undefined,'')]){
    assert.equal((await f(r)).status,403);
  }
  assert.equal(opened,0);
  assert.equal((await f(req())).status,403);
  assert.equal((await f(req())).status,403);
  assert.equal(opened,1);
});
