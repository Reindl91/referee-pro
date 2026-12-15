const testProject = 'https://ltvfbktnretrccmqotbv.supabase.co';
const admin = 'https://test-refpro-0-17-isolated.ref-pro-7k9.pages.dev/admin/';
const email = value => typeof value === 'string' && value.length <= 254 &&
  /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]+$/u.test(value);
const accountId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const heading = 'RefPro – Neuer Benutzer wartet auf Freigabe';
const registered = new Intl.DateTimeFormat('de-DE',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Berlin'});

export function approvalMailConfigured(env) {
  return env.SUPABASE_URL === testProject && typeof env.SUPABASE_BETA_STORAGE_KEY === 'string' &&
    /^re_[A-Za-z0-9_-]+$/.test(env.RESEND_INVITE_API_KEY ?? '') &&
    email(env.RESEND_INVITE_FROM) && email(env.RP17_APPROVAL_MAIL_TO);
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
        row.display_name && 'Name: '+row.display_name,'E-Mail-Adresse: '+row.email,
        row.association && 'Verband: '+row.association, Number.isFinite(timestamp) && 'Registriert am: '+registered.format(timestamp),
        'Zur Benutzerverwaltung: '+admin,'Diese Nachricht wurde automatisch von RefPro erstellt.'].filter(Boolean);
      try {
        const response = await fetch('https://api.resend.com/emails',{
          method:'POST',redirect:'manual',signal:AbortSignal.timeout(10_000),
          headers:{Authorization:'Bearer '+env.RESEND_INVITE_API_KEY,'Content-Type':'application/json',
            'Idempotency-Key':'refpro-approval/'+row.id},
          body:JSON.stringify({from:'RefPro <'+env.RESEND_INVITE_FROM+'>',to:[env.RP17_APPROVAL_MAIL_TO],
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
