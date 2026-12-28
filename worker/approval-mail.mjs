const testProject = 'https://ltvfbktnretrccmqotbv.supabase.co';
export const productionProject = 'https://ricpnsfulcepzcseylnm.supabase.co';
export const operatorAddress = 'kontakt@ref-pro.de';
const approvalRecipient = env => env.SUPABASE_URL === productionProject ? operatorAddress : env.RP17_APPROVAL_MAIL_TO;
export function operationsKey(env) {
  if (env.SUPABASE_URL === testProject && !env.SUPABASE_PRODUCTION_STORAGE_KEY) return env.SUPABASE_BETA_STORAGE_KEY;
  if (env.SUPABASE_URL === productionProject && !env.SUPABASE_BETA_STORAGE_KEY && env.RP18_OPERATIONS_APPROVED === 'true')
    return env.SUPABASE_PRODUCTION_STORAGE_KEY;
}
const admin = 'https://test-refpro-0-17-isolated.ref-pro-7k9.pages.dev/admin/';
const email = value => typeof value === 'string' && value.length <= 254 &&
  /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]+$/u.test(value);
const accountId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const heading = 'RefPro – Neuer Benutzer wartet auf Freigabe';
const registered = new Intl.DateTimeFormat('de-DE',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Berlin'});

export function approvalMailConfigured(env) {
  return Boolean(operationsKey(env)) &&
    (env.SUPABASE_URL === testProject || env.RP18_MAIL_APPROVED === 'true') &&
    /^re_[A-Za-z0-9_-]+$/.test(env.RESEND_INVITE_API_KEY ?? '') &&
    email(env.RESEND_INVITE_FROM) && email(approvalRecipient(env));
}

export function accountMailConfiguration(env) {
  // Boolean diagnostics only: never return or log secrets, email addresses or tokens.
  return {
    productionProject:env.SUPABASE_URL===productionProject,
    isolatedFromBeta:!env.SUPABASE_BETA_STORAGE_KEY,
    productionKey:typeof env.SUPABASE_PRODUCTION_STORAGE_KEY==='string' && Boolean(env.SUPABASE_PRODUCTION_STORAGE_KEY.trim()),
    mailApproved:env.RP18_MAIL_APPROVED==='true',
    resendKeyFormat:/^re_[A-Za-z0-9_-]+$/.test(env.RESEND_INVITE_API_KEY ?? ''),
    senderFormat:email(env.RESEND_INVITE_FROM)
  };
}

export function accountMailConfigured(env) {
  return Object.values(accountMailConfiguration(env)).every(Boolean);
}

async function deliver(env,recipient,subject,text,idempotencyKey) {
  try {
    const response = await fetch('https://api.resend.com/emails',{
      method:'POST',redirect:'manual',signal:AbortSignal.timeout(10_000),
      headers:{Authorization:'Bearer '+env.RESEND_INVITE_API_KEY,'Content-Type':'application/json',
        'Idempotency-Key':idempotencyKey},
      body:JSON.stringify({from:'RefPro <'+env.RESEND_INVITE_FROM+'>',to:[recipient],subject,text})
    });
    await response.body?.cancel().catch(()=>{});
    return response.ok ? 'accepted' :
      [408,409,429].includes(response.status) || response.status>=500 ? 'retry' : 'failed';
  } catch { return 'retry'; }
}

export async function sendApprovalMail(env, call, reserve) {
  if (!approvalMailConfigured(env)) return;
  const rows = await call('/rest/v1/rpc/rp17_approval_mail_claim',{admin:true,body:{}});
  for (const row of Array.isArray(rows) ? rows.slice(0,3) : []) {
    if (!accountId.test(row.id) || !Number.isInteger(row.attempt)) continue;
    let outcome = 'failed';
    if (email(row.email) && !await reserve()) outcome = 'deferred';
    else if (email(row.email)) {
      const timestamp = Date.parse(row.registered_at);
      const values = ['Hallo,','ein neuer Benutzer hat seine E-Mail-Adresse bestätigt und wartet auf Freigabe.',
        env.SUPABASE_URL === testProject && 'E-Mail-Adresse: '+row.email,
        Number.isFinite(timestamp) && 'Registriert am: '+registered.format(timestamp),
        'Zur Benutzerverwaltung: '+(env.SUPABASE_URL === productionProject ? 'https://ref-pro.de/admin/' : admin),'Diese Nachricht wurde automatisch von RefPro erstellt.'].filter(Boolean);
      outcome=await deliver(env,approvalRecipient(env),heading,values.join('\n\n'),'refpro-approval/'+row.id);
    }
    await call('/rest/v1/rpc/rp17_approval_mail_finish',{
      admin:true,body:{p_id:row.id,p_attempt:row.attempt,p_outcome:outcome}
    });
  }
}

export async function sendAccountMail(env,reserve) {
  if (!accountMailConfigured(env)) return;
  const key=env.SUPABASE_PRODUCTION_STORAGE_KEY.trim();
  const rpc=async(name,body)=>{
    const headers={apikey:key,'Content-Type':'application/json'};
    if(!key.startsWith('sb_secret_'))headers.Authorization='Bearer '+key;
    const response=await fetch(productionProject+'/rest/v1/rpc/'+name,{
      method:'POST',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10_000),
      headers,body:JSON.stringify(body)
    });
    if(!response.ok){
      await response.body?.cancel().catch(()=>{});
      throw Error('Account mail queue unavailable (HTTP '+response.status+')');
    }
    return response.json();
  };
  const rows=await rpc('rp19_account_mail_claim',{});
  for(const row of Array.isArray(rows)?rows.slice(0,3):[]){
    if(!accountId.test(row.id) || !Number.isInteger(row.attempt) || !['registered','activated'].includes(row.kind))continue;
    const activation=row.kind==='activated';
    const to=activation?row.email:operatorAddress;
    const note=activation?
      'Dein RefPro-Konto wurde freigeschaltet. Du kannst dich jetzt mit deiner E-Mail-Adresse anmelden.\n\nhttps://ref-pro.de/' :
      'Ein neues Konto hat seine E-Mail-Adresse bestätigt. Den aktuellen Status findest du in der Benutzerverwaltung.\n\nhttps://ref-pro.de/admin/';
    let outcome='failed';
    if(email(to)){
      outcome=await reserve()?await deliver(env,to,activation?'RefPro – Dein Konto ist freigeschaltet':'RefPro – Neue bestätigte Registrierung',
        note,'refpro-account/'+row.kind+'/'+row.id):'deferred';
    }
    await rpc('rp19_account_mail_finish',{p_id:row.id,p_kind:row.kind,p_attempt:row.attempt,p_outcome:outcome});
  }
}
