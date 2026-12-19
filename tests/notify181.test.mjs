import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHmac} from 'node:crypto';
import worker,{Notices} from '../worker/notify181.mjs';
test('signed incoming mail only, no forwarding, bounded retry and deduplication',async t=>{
  const key=randomBytes(32);
  const env={INBOUND_SIGNING_SECRET:'whsec_'+key.toString('base64'),RESEND_SEND_ONLY_KEY:'test',OUTLOOK_NOTICE_TO:'fixture@outlook.de',RESEND_INBOX_URL:'https://resend.com/emails/receiving'};
  const store=new Map();Object.assign(store,{put:store.set,getAlarm:()=>null,setAlarm:()=>{}});
  const object=new Notices({storage:store,blockConcurrencyWhile:run=>run()},env);
  env.NOTICES={idFromName:x=>x,get:()=>({fetch:url=>object.fetch(new Request(url))})};
  const sent=[];
  t.mock.method(globalThis,'fetch',async(url,opts)=>{sent.push(opts);return new Response(null,{status:sent.length===1?503:200})});
  const id=crypto.randomUUID();
  async function emit(to='kontakt@ref-pro.de',type='email.received',offset=0,tamper=false){
    const timestamp=Math.floor(Date.now()/1000)+offset;
    const body=JSON.stringify({type,created_at:new Date(),data:{email_id:id,to:[to],subject:'private-data',from:'private-data',attachments:['private-data']}});
    const signature=createHmac('sha256',key).update('msg_test.'+timestamp+'.'+body).digest('base64');
    return (await worker.fetch(new Request('https://example.invalid/inbound',{method:'POST',body:body+(tamper?' ':''),
      headers:{'svix-id':'msg_test','svix-timestamp':String(timestamp),'svix-signature':'v1,'+signature}}),env)).status;
  }
  assert.equal(await emit(undefined,undefined,0,true),401);
  assert.equal(await emit(undefined,undefined,-3600),401);
  assert.equal(await emit('other@example.invalid'),204);
  assert.equal(await emit(undefined,'email.sent'),204);
  assert.equal(sent.length,0);
  assert.equal(await emit(),503);assert.equal(await emit(),204);assert.equal(await emit(),204);
  assert.equal(sent.length,2);
  assert.equal(sent[0].headers['Idempotency-Key'],sent[1].headers['Idempotency-Key']);
  assert.ok(!JSON.stringify(sent).includes(id));assert.ok(!JSON.stringify(sent).includes('private-data'));
});
test('SMTP targets never derive from a request and quota exhaustion fails closed',async t=>{
 const sent=t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected')});
 const today=new Date().toISOString().slice(0,10);
 const store=new Map([['budget',{daily:25,day:today}]]);
 const env={RESEND_SEND_ONLY_KEY:'test',RESEND_INBOX_URL:'https://resend.com/emails/receiving',OUTLOOK_NOTICE_TO:'kontakt@ref-pro.de'};
 const api=new Notices({storage:store,blockConcurrencyWhile:fn=>fn()},env);
 const req=new Request('https://internal/'+'a'.repeat(64));
 assert.equal((await api.fetch(req)).status,503);
 env.OUTLOOK_NOTICE_TO='fixture@outlook.de';
 assert.equal((await api.fetch(req)).status,429);
 assert.equal(sent.mock.callCount(),0);
});

test('inbound messages stay isolated, require a signature, and never reach the app worker',async()=>{
 const {onRequest}=await import('../functions/api/refpro/[[path]].js');
 let delivered=0;
 const env={REFPRO_API_TEST:{fetch(){assert.fail('wrong worker')}},REFPRO_NOTICE:{
   async fetch(req){
     assert.equal(req.url,'https://notice.internal/inbound');
     assert.equal(req.headers.has('cookie'),false);
     assert.equal(req.headers.has('authorization'),false);
     assert.equal(req.headers.get('svix-signature'),'test');
     assert.equal(await req.text(),'{"signed":  true}\n');
     delivered++;return new Response(null,{status:204});
   }
 }};
 const url='https://ref-pro.de/api/refpro/inbound';
 const req=(u=url,headers={})=>new Request(u,{method:'POST',headers:{authorization:'Bearer test',cookie:'test',
   'svix-id':'msg_1','svix-signature':'test','svix-timestamp':'1234567890',...headers},body:'{"signed":  true}\n'});
 for(const u of [url+'?debug',url.replace('ref-pro.de','other.invalid')])
   assert.equal((await onRequest({request:req(u),env})).status,404);
 assert.equal((await onRequest({request:req(),env:{REFPRO_API_TEST:env.REFPRO_API_TEST}})).status,404);
 assert.equal((await onRequest({request:req(url,{'svix-id':''}),env})).status,401);
 assert.equal((await onRequest({request:req(),env})).status,204);
 assert.equal(delivered,1);
});
