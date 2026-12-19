import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../scripts/access18/beta-db-preflight.mjs',import.meta.url),'utf8');
// No runtime or external dependencies. Substitute synthetic connections only.
const code=source.replace("import postgres from 'npm:postgres@3.4.8';",'').split('Deno.serve(')[0];
const ref='ltvfbktnretrccmqotbv',proof='b'.repeat(64);
async function load(deadline) {
  const pinned=code.replace("const proofDigest='';","const proofDigest='"+createHash('sha256').update(proof).digest('hex')+"';")
    .replace('const deadline=0;', 'const deadline='+deadline+';');
  return (await import('data:text/javascript;base64,'+Buffer.from(pinned).toString('base64'))).check;
}
const check=await load(Date.now()+90000);
const host='db.'+ref+'.supabase.co';
const base={SUPABASE_URL:'https://'+ref+'.supabase.co',
  SUPABASE_DB_URL:'postgresql://postgres:example@'+host+':5432/postgres?sslmode=disable'};
const valid={readonly:true,pg17:true,tls:true,beta_layer:true,allowed:true};
async function run({env={},method='POST',auth=proof,bearer=true,handler=check,row=valid,fail=false}={}) {
  const calls=[];
  const request=new Request('https://test.invalid/check',{method,body:method==='POST'?auth:undefined,headers:{'content-length':String(auth.length),...(bearer?{authorization:'Bearer fixture'}:{})}});
  const r=await handler(request,key=>({...base,...env})[key],opts=>{
    calls.push(opts);
    return {begin:async(mode,f)=>{
      calls.push(mode);
      if(fail)throw Error('do not expose '+proof);
      return f(async (parts,...values)=>{calls.push([parts.join(''),values]);return [row]});
    },end:async()=>calls.push('closed')};
  });
  return {status:r.status,result:await r.json(),calls};
}
test('Only authorized beta requests can connect, with fixed project and port',async()=>{
  for(const options of [{method:'GET'},{auth:'other'},{auth:'c'.repeat(64)},
    {bearer:false},{handler:await load(0)},{handler:await load(Date.now()+300000)},{env:{SUPABASE_URL:'https://other.invalid'}},
    ...[host+'.invalid:5432',host+':6543','db.other.supabase.co:5432','127.0.0.1:5432']
      .map(h=>({env:{SUPABASE_DB_URL:'postgres://postgres:example@'+h+'/postgres'}}))]){
    const r=await run(options);
    assert.ok([403,409].includes(r.status));assert.equal(r.calls.length,0);
  }
});
test('Read-only TLS test emits a fixed status and never fetches table contents',async()=>{
  const {result,calls}=await run();
  assert.deepEqual(result,{result:'beta_read_ok_direct'});
  assert.deepEqual(calls[0].ssl,{rejectUnauthorized:true,servername:host});
  assert.equal(calls[1],'read only');assert.equal(calls.at(-1),'closed');
  assert.match(calls[3][0],/pg_catalog\.pg_stat_ssl/);
  assert.doesNotMatch(calls[3][0],/\b(?:from|join)\s+(?:auth|storage|rp17_private)\./i);
  assert.deepEqual(calls[3][1],[]);
  for(const k of Object.keys(valid)){
    const r=await run({row:{...valid,[k]:false}});
    assert.deepEqual(r.result,{result:'requirements_unmet'});
  }
  const r=await run({fail:true});
  assert.deepEqual(r.result,{result:'connection_unconfirmed'});assert.equal(r.calls.at(-1),'closed');
});
test('Explicitly distinguish shared pool modes and reject another project',async()=>{
  for(const port of [5432,6543]){
    const url='postgres://postgres.'+ref+':example@aws-0-eu-central-1.pooler.supabase.com:'+port+'/postgres';
    const r=await run({env:{SUPABASE_DB_URL:url}});
    assert.equal(r.result.result,port===5432?'beta_read_ok_session':'beta_read_ok_transaction');
    const bad=await run({env:{SUPABASE_DB_URL:url.replace(ref,'other')}});
    assert.equal(bad.calls.length,0);
  }
});
