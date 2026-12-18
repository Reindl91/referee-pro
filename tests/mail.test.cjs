const test = require('node:test');
const assert = require('node:assert/strict');

test('all Auth subjects and templates render the approved RefPro design and no operational configuration', async () => {
  const {buildMailTemplates} = await import('../supabase/mail/templates.mjs');
  const site = 'https://test-refpro.example.invalid/';
  const templates = buildMailTemplates(site);
  const bodies = Object.entries(templates).filter(([field]) => field.startsWith('mailer_templates_'));
  assert.equal(bodies.length, 13);
  assert.equal(Object.keys(templates).length, 26);
  assert.equal(bodies.filter(([, html]) => html.includes('{{ .TokenHash }}')).length, 5);
  for (const [field, html] of bodies) {
    assert.match(templates[field.replace('mailer_templates_', 'mailer_subjects_').replace(/_content$/, '')], /\| RefPro$/);
    assert.ok(html.includes(`src="${site}icon-192.png?v=official-1"`));
    assert.ok(html.includes('Liebe Grüße,<br>Floppo'));
    assert.ok(html.includes('lang="de"'));
    assert.doesNotMatch(html, /🏒|supabase\.co|<script/);
    if (html.includes('{{ .TokenHash }}')) assert.ok(html.includes(`${site}index.html#token_hash={{ .TokenHash }}&amp;type=`));
  }
  assert.ok(templates.mailer_templates_reauthentication_content.includes('{{ .Token }}'));
  assert.throws(() => buildMailTemplates('https://user:password@test-refpro.example.invalid'), /without a path or credentials/);
  assert.throws(() => buildMailTemplates('http://test-refpro.example.invalid'), /HTTPS/);
});

test('181: signed inbox events only, deduplicated and without original metadata',async()=>{
 const {receive,notify}=await import('../worker/inbox181.mjs');
 const {createHmac}=require('node:crypto'), sent=[], prior=global.fetch;
 const cache=new Map(),storage={get:k=>cache.get(k),put:(k,v)=>cache.set(k,v),transaction:f=>f(storage)};
 const env={RP181_SIGNING_SECRET:'whsec_'+btoa('fixture'),RP181_INBOX:'true',RP181_SEND_KEY:'fixture',
  RP181_MAIL_LIMIT:'2',RP181_CONFIRMED_OUTLOOK:'fixture@example.invalid',BUDGET:{idFromName:s=>s,get:()=>({fetch:(_,o)=>notify(storage,env,o.body)})}};
 const body=JSON.stringify({type:'email.received',data:{to:['kontakt@ref-pro.de'],from:'private@example.invalid',subject:'private',email_id:crypto.randomUUID()}});
 const ts=Math.floor(Date.now()/1000), sig=createHmac('sha256','fixture').update('id.'+ts+'.'+body).digest('base64');
 const run=signature=>receive(new Request('https://example.invalid',{method:'POST',body,headers:{'svix-id':'id','svix-timestamp':ts,'svix-signature':'v1,'+signature}}),env);
 try {
   global.fetch=async(_,o)=>{sent.push(o.body);return Response.json({});};
   assert.equal((await run('bad')).status,401);
   assert.equal((await run(sig)).status,204);
   assert.equal((await run(sig)).status,204);
   assert.equal(sent.length,1);
   assert.ok(!sent[0].includes('private'));
 }finally{global.fetch=prior;}
});
