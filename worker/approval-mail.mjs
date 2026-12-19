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
      try {
        const response = await fetch('https://api.resend.com/emails',{
          method:'POST',redirect:'manual',signal:AbortSignal.timeout(10_000),
          headers:{Authorization:'Bearer '+env.RESEND_INVITE_API_KEY,'Content-Type':'application/json',
            'Idempotency-Key':'refpro-approval/'+row.id},
          body:JSON.stringify({from:'RefPro <'+env.RESEND_INVITE_FROM+'>',to:[approvalRecipient(env)],
            subject:heading,text:values.join('\n\n')})
        });
        outcome = response.ok ? 'accepted' :
          [408,409,429].includes(response.status) || response.status >= 500 ? 'retry' : 'failed';
        await response.body?.cancel().catch(()=>{});
      } catch { outcome = 'retry'; }
    }
    await call('/rest/v1/rpc/rp17_approval_mail_finish',{
      admin:true,body:{p_id:row.id,p_attempt:row.attempt,p_outcome:outcome}
    });
  }
}
