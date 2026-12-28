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

test('only production templates include the public operator address',async()=>{
  const {buildMailTemplates}=await import('../supabase/mail/templates.mjs');
  const content=url=>Object.entries(buildMailTemplates(url)).filter(([name])=>name.endsWith('_content')).map(([,html])=>html);
  assert.ok(content('https://ref-pro.de/').every(html=>html.includes('mailto:kontakt@ref-pro.de')));
  assert.ok(content('https://test.example.invalid/').every(html=>!html.includes('kontakt@ref-pro.de')));
});

test('production uses the guarded invitation RPC and separate account notifications without enabling operations',async()=>{
  const {accountMailConfigured,sendAccountMail,operationsKey,productionProject}=await import('../worker/approval-mail.mjs');
  const {inviteByEmail,invitationMailConfigured}=await import('../worker/beta-invite-mail.mjs');
  const id='00000000-0000-4000-8000-000000000075', token='a'.repeat(64), recipient='fixture@example.invalid';
  const env={SUPABASE_URL:productionProject,RP18_MAIL_APPROVED:'true',RP18_OPERATIONS_APPROVED:'false',
    RESEND_INVITE_API_KEY:'re_fixture',RESEND_INVITE_FROM:'mail@example.invalid',
    SUPABASE_PUBLISHABLE_KEY:'fixture',SUPABASE_PRODUCTION_STORAGE_KEY:'sb_secret_fixture'};
  const before=global.fetch, mail=[], completed=[];
  let rpc,limit=0;
  global.fetch=async (url,options)=>{
    const payload=JSON.parse(options.body);
    if(url.endsWith('/rp19_invite')){
      assert.equal(options.headers.Authorization,'Bearer active-admin-fixture');
      rpc=payload;
      return Response.json(token);
    }
    if(url.endsWith('/rp19_account_mail_claim')){
      assert.equal(options.headers.apikey,'sb_secret_fixture');
      assert.equal(options.headers.Authorization,undefined);
      return Response.json([
        {id,kind:'registered',attempt:1,email:null},
        {id,kind:'activated',attempt:1,email:recipient}
      ]);
    }
    if(url.endsWith('/rp19_account_mail_finish')){
      completed.push(payload);
      return Response.json(true);
    }
    assert.equal(url,'https://api.resend.com/emails');
    mail.push({...payload,idempotency:options.headers['Idempotency-Key']});
    return Response.json({id:'resend-fixture'});
  };
  try{
    assert.equal(operationsKey(env),undefined);
    assert.equal(invitationMailConfigured({...env,RP18_MAIL_APPROVED:'false'}),false);
    assert.equal(accountMailConfigured({...env,SUPABASE_BETA_STORAGE_KEY:'other'}),false);
    const request=new Request('https://example.invalid/api/refpro/beta/invite-mail',{
      method:'POST',headers:{Authorization:'Bearer active-admin-fixture'},
      body:JSON.stringify({email:recipient,firstName:'Test Name'})
    });
    const issued=await inviteByEmail(request,env,{jsonBody:r=>r.json(),requireValue:(ok,_code,message)=>assert.ok(ok,message),
      boundedBody:body=>new Response(body).arrayBuffer(),reserve:async()=>{limit++;}});
    assert.deepEqual(issued,{token,accepted:true});
    assert.deepEqual(rpc,{p_email:recipient,p_name:'Test Name'});
    await sendAccountMail({...env,RP18_MAIL_APPROVED:'false'},async()=>assert.fail('Mail disabled'));
    await sendAccountMail(env,async()=>{limit++;return limit<3;});
    assert.equal(mail[0].to[0],recipient);
    assert.match(mail[0].text,new RegExp('https://ref-pro.de/#invite='+token));
    assert.equal(mail[0].html,undefined);
    assert.deepEqual(mail[1].to,['kontakt@ref-pro.de']);
    assert.ok(!mail[1].text.includes(recipient));
    assert.deepEqual(completed.map(row=>[row.p_kind,row.p_outcome]),[['registered','accepted'],['activated','deferred']]);
    await sendAccountMail(env,async()=>true);
    assert.deepEqual(mail.at(-1).to,[recipient]);
    assert.match(mail.at(-1).subject,/freigeschaltet/);
    assert.equal(mail[1].idempotency,mail[2].idempotency);
    assert.notEqual(mail[1].idempotency,mail[3].idempotency);
  }finally{global.fetch=before}
});


test('account mail diagnostic exposes only boolean readiness and identifies each missing prerequisite',async()=>{
  const {accountMailConfiguration,accountMailConfigured,productionProject}=await import('../worker/approval-mail.mjs');
  const env={SUPABASE_URL:productionProject,RP18_MAIL_APPROVED:'true',
    SUPABASE_PRODUCTION_STORAGE_KEY:'sb_secret_fixture',RESEND_INVITE_API_KEY:'re_fixture',RESEND_INVITE_FROM:'mail@example.invalid'};
  assert.equal(accountMailConfigured(env),true);
  assert.ok(Object.values(accountMailConfiguration(env)).every(v=>v===true));
  const failures={
    productionProject:{SUPABASE_URL:'https://test.example.invalid'},
    isolatedFromBeta:{SUPABASE_BETA_STORAGE_KEY:'fixture'},
    productionKey:{SUPABASE_PRODUCTION_STORAGE_KEY:' '},
    mailApproved:{RP18_MAIL_APPROVED:'false'},
    resendKeyFormat:{RESEND_INVITE_API_KEY:'wrong'},
    senderFormat:{RESEND_INVITE_FROM:'not an email'}
  };
  for(const [name,override] of Object.entries(failures)){
    const config=accountMailConfiguration({...env,...override});
    assert.deepEqual(Object.keys(config).filter(k=>!config[k]),[name]);
    assert.ok(Object.values(config).every(v=>typeof v==='boolean'));
    assert.equal(accountMailConfigured({...env,...override}),false);
  }
});
