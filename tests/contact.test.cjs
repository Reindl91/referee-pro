const test=require('node:test');
const assert=require('node:assert/strict');
const budget=require('./worker-fixture.cjs');
const origin='https://ref-pro.de';
const email='contact@example.invalid', message='Test für die Antwort';
const sample={RESEND_INVITE_API_KEY:'re_fixture',RESEND_INVITE_FROM:'probe@ref-pro.de',
  RP17_APPROVAL_MAIL_TO:'operator@example.invalid',RP18_CONTACT_TO:'kontakt@ref-pro.de',RP18_MAIL_APPROVED:'true',RP18_CONTACT_APPROVED:'true'};

test('contact is same-origin only, anonymous, bounded and delivered to a fixed address',async t=>{
  const {default:worker,Budget}=await import('../worker/index.mjs');
  const {productionProject}=await import('../worker/approval-mail.mjs');
  const env={...sample,SUPABASE_URL:productionProject};
  env.BUDGET=budget(Budget,env);
  const post=async(data={email,message},override={},extra={})=>worker.fetch(new Request(origin+'/api/refpro/contact',{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1',...override},
    body:JSON.stringify(data)}),{...env,...extra});
  const sent=[];
  t.mock.method(global,'fetch',async(url,init)=>{
    assert.equal(url,'https://api.resend.com/emails');
    sent.push(JSON.parse(init.body));return Response.json({id:'simulated'});
  });
  for (const data of [{email:email+'\r\nbcc: bad@example.invalid',message},{email,message,to:email},
    {email,message:'abc'},{email,message:'a'.repeat(1501)},null])assert.equal((await post(data)).status,400);
  assert.equal((await post({email,message:'a'.repeat(9000)})).status,413);
  assert.equal((await post(undefined,{Origin:'https://other.invalid'})).status,403);
  assert.equal((await post(undefined,{}, {RP18_CONTACT_APPROVED:'false'})).status,503);
  assert.equal((await post(undefined,{}, {SUPABASE_URL:'https://test.invalid'})).status,503);
  for(const to of [undefined,'','support@example.invalid',sample.RP17_APPROVAL_MAIL_TO.toUpperCase(),'private@outlook.de','private@Hotmail.com','private@live.com'])
    assert.equal((await post(undefined,{}, {RP18_CONTACT_TO:to})).status,503);
  assert.equal(sent.length,0);
  const codes=await Promise.all(Array.from({length:5},async()=> (await post()).status));
  assert.deepEqual(codes.sort(),[200,200,200,429,429]);
  assert.equal(sent.length,3);
  assert.deepEqual(sent[0].to,[sample.RP18_CONTACT_TO]);
  assert.ok(!JSON.stringify(sent).includes(sample.RP17_APPROVAL_MAIL_TO));
  assert.equal(sent[0].reply_to,email);
  assert.ok(sent.every(mail=> !('cc' in mail || 'bcc' in mail) && mail.to.length===1 && mail.to[0]==='kontakt@ref-pro.de'));
  assert.ok(!sent[0].html && !sent[0].text.includes('192.0.2.1'));
  const network=await post(undefined,{'CF-Connecting-IP':'192.0.2.2'},{CONTACT_DAILY_LIMIT:'3'});
  assert.equal(network.status,429);
  global.fetch.mock.mockImplementation(async()=>Response.json({error:'private'},{status:400}));
  const failed=await post(undefined,{'CF-Connecting-IP':'192.0.2.3'});
  assert.equal(failed.status,502);
  assert.doesNotMatch(await failed.text(),/private/);
});

test('operator mail probe requires explicit approval and never uses an account flow',async t=>{
  const {probe}=await import('../scripts/refpro-mail-probe.mjs');
  const mock=t.mock.method(global,'fetch',async()=>Response.json({}));
  await probe(sample);
  await assert.rejects(probe(sample,true));
  assert.equal(mock.mock.callCount(),0);
  await probe({...sample,RP18_MAIL_PROBE:'operator-approved'},true);
  const [url,init]=mock.mock.calls[0].arguments;
  assert.equal(url,'https://api.resend.com/emails');
  assert.deepEqual(JSON.parse(init.body).to,[sample.RP17_APPROVAL_MAIL_TO]);
  assert.doesNotMatch(JSON.parse(init.body).text,/https?:|@/);
});

test('the mail probe accepts a bound HTTP placeholder only on the fixed Resend endpoint',async t=>{
  const {probe}=await import('../scripts/refpro-mail-probe.mjs');
  const {operatorEnvelope}=await import('../worker/contact18.mjs');
  const env={...sample,RP18_MAIL_PROBE:'operator-approved',RESEND_INVITE_API_KEY:'__test_codex_secret_placeholder__'};
  assert.equal(operatorEnvelope(env),null);
  const mock=t.mock.method(global,'fetch',async()=>Response.json({}));
  await assert.rejects(probe({...env,RESEND_INVITE_API_KEY:'__fake__'},true));
  await assert.rejects(probe({...env,RESEND_INVITE_FROM:'probe@elsewhere.invalid'},true));
  await probe(env,true);
  assert.equal(mock.mock.callCount(),1);
  const [url,opts]=mock.mock.calls[0].arguments;
  assert.equal(url,'https://api.resend.com/emails');
  assert.equal(opts.redirect,'error');
  assert.ok(!opts.body.includes('codex_secret'));
});

test('production approval notifications ignore a stale private destination',async t=>{
  const {productionProject,sendApprovalMail}=await import('../worker/approval-mail.mjs');
  const recipient='private@outlook.invalid';
  const env={...sample,SUPABASE_URL:productionProject,RP17_APPROVAL_MAIL_TO:recipient,
    RP18_OPERATIONS_APPROVED:'true',SUPABASE_PRODUCTION_STORAGE_KEY:'fixture'};
  const mock=t.mock.method(global,'fetch',async()=>Response.json({}));
  await sendApprovalMail(env,async path=>path.endsWith('claim')?[{
    id:'00000000-0000-4000-8000-000000000001',attempt:1,email,registered_at:'2026-12-17T00:00:00Z'}]:[],async()=>true);
  assert.equal(mock.mock.callCount(),1);
  const body=mock.mock.calls[0].arguments[1].body;
  assert.deepEqual(JSON.parse(body).to,['kontakt@ref-pro.de']);
  assert.ok(!body.includes(recipient) && !body.includes(email));
});
