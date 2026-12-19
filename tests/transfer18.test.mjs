import test from 'node:test';
import assert from 'node:assert/strict';
import {prepare,sha,beta,live} from '../scripts/transfer18/prepare.mjs';
import {provider} from '../scripts/transfer18/provider.mjs';
import {transfer} from '../scripts/transfer18/run.mjs';

import {id,encode,fixture} from './transfer18-fixture.mjs';
test('Preserve the primary identity and map every original, receipt and blocked file',()=>{
  const {input,pins}=fixture();
  const plan=prepare(input,pins);
  assert.equal(plan.objects.length,15);
  assert.deepEqual(plan.objects.filter(x=>!x.existing).map(x=>x.owner),[id(0),id(0),id(3)]);
  assert.deepEqual(plan.credentials.map(c=>c.id),pins.accounts);
  assert.equal(plan.reservations[2].hold,true);
  assert.doesNotMatch(JSON.stringify(plan.projection),/password|encrypted_password/);
  for(const override of [{blocked:id(2)},{stage:sha('other')},{choices:80},{betaFinance:16},{protected:sha('other')}]){
    assert.throws(()=>prepare(input,{...pins,...override}));
  }
  input.archives[1].values().next().value[0]++;
  assert.throws(()=>prepare(input,pins));
});
test('Even a newly hashed final snapshot cannot silently replace a reviewed workspace',()=>{
  const {input,pins}=fixture();
  const changed=JSON.parse(input.current[0]);
  changed.tables['rp17_private.workspaces'][0].revision++;
  input.current[0]=encode(changed); pins.current[0]=sha(input.current[0]);
  assert.throws(()=>prepare(input,pins));
});
test('No write with a staging package alone or an unsafe Storage policy set',async()=>{
  const {input,pins}=fixture();
  let called=false;
  const host={publish:()=>{called=true},env:{SUPABASE_URL:'https://'+live+'.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fixture',SUPABASE_ANON_KEY:'test'},
    send:()=>{called=true},sql:{begin(){called=true}},storageSafe:async()=>false,
    approvedAndFrozen:async()=>false,restoreAndFallbackConfirmed:async()=>true};
  for(const ok of [false,true]){
    host.approvedAndFrozen=async()=>ok;
    assert.equal((await transfer(input,pins,host)).result,'stop_keep_frozen_reconcile');
    assert.equal(called,false);
  }
});
test('Fixed production routes, no broad upload, redirects, replacement or secret-bearing errors',async()=>{
  const {input,pins}=fixture();
  const plan=prepare(input,pins),f=plan.objects.at(-1),calls=[];
  const env={SUPABASE_URL:'https://'+live+'.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fixture',SUPABASE_ANON_KEY:'test'};
  const pending=plan.objects.filter(f=>!f.existing);
  const api=provider(env,async(url,o)=>{calls.push({url,o});return o.method==='GET'?new Response(f.bytes):
    Response.json({Id:id(123),Key:'rp-documents/'+f.path})});
  assert.throws(()=>provider({...env,SUPABASE_URL:'https://'+beta+'.supabase.co'}));
  const open=(check=async()=>true)=>api.uploads(pending,id(0),id(3),check);
  assert.throws(()=>api.uploads(pending,id(0),id(2),async()=>true));
  assert.throws(()=>api.uploads([pending[0],pending[0],f],id(0),id(3),async()=>true));
  for(const change of [{existing:true},{owner:id(1)},{path:'wrong'},{bytes:Buffer.from('damaged')}])
    await assert.rejects(open()({...f,...change}));
  await assert.rejects(open(async()=>false)(f));
  const now=Date.now,expired=open();
  try{Date.now=()=>now()+61000;await assert.rejects(expired(f))}finally{Date.now=now}
  assert.equal(calls.length,0);
  const upload=open();
  assert.equal(await upload(f),id(123));
  await assert.rejects(upload(f));
  await api.verify(f);
  assert.equal(calls[0].o.headers['x-upsert'],'false');
  assert.equal(calls[0].o.headers.apikey,'fixture');
  assert.equal(calls[0].o.headers.authorization,'Bearer fixture');
  await assert.rejects(provider(env,async()=>new Response(new Uint8Array(f.size))).verify(f));
  assert.ok(calls.every(c=>c.url.startsWith(env.SUPABASE_URL+'/storage/v1/object/rp-documents/')&&c.o.redirect==='error'));
  await assert.rejects(provider(env,async()=>{throw Error('sensitive')}).verify(f),/^Error: Provider operation not confirmed/);
});

test('Production host rejects a beta origin, stale window, altered scripts and unapproved calls',async()=>{
  const {authorized,connectionOptions,execute}=await import('../scripts/transfer18/host.mjs');
  const {scripts}=await import('../scripts/transfer18/bundle.mjs');
  const bundle=await scripts(),digest=sha(JSON.stringify(bundle));
  assert.match(bundle.schema,/create table rp17_private.preserved_documents_018/i);
  assert.doesNotMatch(bundle.schema,/^\s*(commit|rollback|begin)\s*;|create table rp17_private.workspaces/im);
  const gate={target:live,action:'transfer-only',batch:sha('fixture'),scripts:digest,start:10,end:100,
    sourceFrozen:true,targetFrozen:true,workersStopped:true,approved:true,restoreVerified:true,rollbackPinned:true};
  assert.ok(authorized(gate,gate.batch,digest,11));
  assert.ok(!authorized(gate,gate.batch,digest,100));
  assert.ok(!authorized(gate,gate.batch,sha('changed'),11));
  for(const field of ['sourceFrozen','targetFrozen','workersStopped','approved','restoreVerified','rollbackPinned'])
    assert.ok(!authorized({...gate,[field]:false},gate.batch,digest,11));
  const env={SUPABASE_URL:'https://'+live+'.supabase.co',SUPABASE_DB_URL:'postgres://postgres:example@db.'+live+'.supabase.co:5432/postgres?sslmode=disable'};
  assert.equal(connectionOptions(env).ssl.rejectUnauthorized,true);
  assert.throws(()=>connectionOptions({...env,SUPABASE_DB_URL:env.SUPABASE_DB_URL.replace(live,beta)}));
  const {input,pins}=fixture();let calls=0;
  const r=await execute(input,{env,pins,scripts:bundle,readVerifiedGate:async()=>null,open:()=>calls++,send:()=>calls++});
  assert.equal(r.result,'stop_keep_frozen_reconcile');
  assert.equal(calls,0);
});

test('Import the private TAR format in RAM with exact archive, owner and content checks',async()=>{
  const {execFileSync}=await import('node:child_process');
  const {archive}=await import('../scripts/transfer18/archive.mjs');
  const bytes=Buffer.from('test document'),hash=sha(bytes),name=id(3)+'/v17/'+hash;
  const obj={id:id(6),bucket_id:'rp-documents',name,owner_id:id(3),owner:id(3),metadata:{size:bytes.length}};
  const manifest={project:beta,bucket:'rp-documents',objects:[{...obj,archiveMember:'objects/00001',size:bytes.length,sha256:hash}]};
  const tar=execFileSync('python3',['-B','-c',`import sys,tarfile,io
with tarfile.open(fileobj=sys.stdout.buffer,mode='w|') as t:
 for name,data in [('objects/00001',b'test document'),('manifest.json',sys.stdin.buffer.read())]:
  entry=tarfile.TarInfo(name)
  entry.size=len(data)
  t.addfile(entry,io.BytesIO(data))`],{input:encode(manifest)});
  const pin=sha(tar);
  assert.deepEqual(archive(tar,beta,pin,[obj]).get(name),bytes);
  assert.throws(()=>archive(tar,live,pin,[obj]));
  assert.throws(()=>archive(tar,beta,pin,[{...obj,owner:id(2)}]));
  tar[512]++;
  assert.throws(()=>archive(tar,beta,pin,[obj]));
  assert.throws(()=>archive(tar,beta,sha(tar),[obj]));
});

test('ES256 grants are provider-bound, batch-bound and consumed once',async()=>{
  const {verifiedGrants}=await import('../scripts/transfer18/grants.mjs');
  const {syntheticIssuer}=await import('./transfer18-grants.mjs');
  const {input,pins}=fixture(),plan=prepare(input,pins);
  const paths=plan.objects.filter(f=>!f.existing).map(f=>f.path),batch=plan.projection.batch;
  const issuer=await syntheticIssuer(),other=await syntheticIssuer();
  const invalid=[other.issueThree,async r=>Array(3).fill((await issuer.issueThree(r))[0]),
    ...[{iss:'other'},{role:'authenticated'},{rp18_batch:sha('old')},{sub:id(3)},{exp:1},
      {exp:Math.floor(Date.now()/1000)+3600},{scope:'other'}].map(c=>r=>issuer.issueThree(r,c))];
  for(const issueThree of invalid){
    const g=verifiedGrants({batch,send:issuer.send,issueThree});
    await assert.rejects(g.approvedFor(paths));
  }
  const ok=verifiedGrants({batch,...issuer});
  assert.equal(await ok.approvedFor(paths),true);
  for(const path of paths){
    const request={rp18_path:path,sub:path.split('/')[0],role:'rp18_import',seconds:60};
    assert.equal(typeof ok.issue(request),'string');
    assert.throws(()=>ok.issue(request));
  }
});

test('Restore binds ownerless objects to their original ID, user, path, batch and size only',async()=>{
  const {documentOwner}=await import('../scripts/transfer18/ownership.mjs');
  const {input,pins}=fixture(),plan=prepare(input,pins);
  const {batch}=plan.projection, incoming=plan.objects.filter(x=>!x.existing);
  const receipts=incoming.map((f,i)=>({batch,user_id:f.owner,object_id:id(i+120),bytes:f.size,hash:f.sha256}));
  const tables={'rp17_private.transfer_018':plan.reservations.map(r=>({...r,batch})),
    'rp17_private.imported_documents_018':receipts,'auth.users':plan.projection.rows,
    'rp17_private.workspaces':plan.projection.rows.map(x=>({user_id:x.id}))};
  for(const [i,f] of incoming.entries()){
    const obj={id:receipts[i].object_id,name:f.path,owner:null,owner_id:null,bucket_id:'rp-documents',metadata:{size:f.size}};
    assert.equal(documentOwner(live,obj,tables),f.owner);
    assert.throws(()=>documentOwner(beta,obj,tables));
    assert.throws(()=>documentOwner(live,obj,{}));
    for(const change of [{owner_id:id(1)},{owner:f.owner},{id:id(8)},{metadata:{size:99}},
      {name:id(1)+'/v17/'+f.sha256},{bucket_id:'other'}])
      assert.throws(()=>documentOwner(live,{...obj,...change},tables));
    for(const change of [{batch:sha('old')},{user_id:id(2)},{hash:sha('wrong')},{bytes:99}]){
      const bad=structuredClone(tables);Object.assign(bad['rp17_private.imported_documents_018'][i],change);
      assert.throws(()=>documentOwner(live,obj,bad));
    }
    assert.throws(()=>documentOwner(live,obj,{...tables,'rp17_private.preserved_documents_018':[{object_id:obj.id}]}));
  }
});

test('Server import observes the target MIME allowlist and account quota before reservation',()=>{
  for(const opts of [{mime:'text/html'},{limit:0}]){
    const {input,pins}=fixture(opts);
    assert.throws(()=>prepare(input,pins));
  }
});
test('a healthy Beta admin heartbeat and provider migration do not mask other changes',()=>{
  const {input,pins}=fixture();
  const data=JSON.parse(input.current[1]);
  const admin=data.tables['rp17_private.beta_users'][0];
  admin.last_active='2026-12-17T11:00:00Z';
  data.tables['storage.migrations']=[{id:84}];
  const check=()=>{
    input.current[1]=encode(data);pins.current[1]=sha(input.current[1]);
    return prepare(input,pins);
  };
  assert.equal(check().reservations.filter(x=>x.hold).length,1);
  admin.sync_state='conflict';assert.throws(check);
  admin.sync_state='ok';admin.permissions={coaching:false};assert.throws(check);
  admin.permissions={};data.tables['auth.users'][0].encrypted_password='changed';assert.throws(check);
});
