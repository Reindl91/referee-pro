// This endpoint deliberately creates the invite using the active administrator's
// JWT and the admission RPC. It never accepts a caller-supplied link or sender.
import {productionProject} from './approval-mail.mjs';
const testProject = 'https://ltvfbktnretrccmqotbv.supabase.co';
const testSite = 'https://test-refpro-0-17-isolated.ref-pro-7k9.pages.dev/';
const emailPattern = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]+$/u;
const cleanEmail = value => typeof value==='string' && value.length<=254 && emailPattern.test(value.trim());
const escapeHtml = value => value.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
export function invitationMailConfigured(env) {
  const allowed = env.SUPABASE_URL===testProject ||
    (env.SUPABASE_URL===productionProject && env.RP18_MAIL_APPROVED==='true');
  return allowed && typeof env.RESEND_INVITE_API_KEY==='string' &&
    /^re_[A-Za-z0-9_-]+$/.test(env.RESEND_INVITE_API_KEY) &&
    cleanEmail(env.RESEND_INVITE_FROM);
}
export async function inviteByEmail(request,env,{jsonBody,requireValue,boundedBody,reserve}) {
  requireValue(invitationMailConfigured(env),503,'Der Einladungsversand ist noch nicht eingerichtet. Einladungslinks können weiterhin manuell erstellt werden.');
  const input = (await jsonBody(request)) ?? {};
  requireValue(cleanEmail(input.email),422,'Bitte gib eine gültige E-Mail-Adresse ein.');
  const production = env.SUPABASE_URL===productionProject;
  const firstName = typeof input.firstName==='string' ? input.firstName.trim() : '';
  requireValue(firstName.length<=(production?100:60) && (!production || firstName.length>0) &&
    !/[\x00-\x1f\x7f]/.test(firstName),422,'Bitte gib einen gültigen Namen ein.');
  const email = input.email.trim().toLowerCase();
  await reserve();
  const rpc = production?'rp19_invite':'rp17_beta_invite';
  const upstream = await fetch(env.SUPABASE_URL+'/rest/v1/rpc/'+rpc,{
    method:'POST',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10_000),
    headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,Authorization:request.headers.get('Authorization'),
      'Content-Type':'application/json',Accept:'application/json'},
    body:JSON.stringify(production?{p_email:email,p_name:firstName}:{p_email:email})
  });
  if (!upstream.ok) {
    await upstream.body?.cancel().catch(()=>{});
    requireValue(false,upstream.status===401||upstream.status===403?403:409,
      'Die Einladung konnte nicht erstellt werden. Prüfe die Registrierung, Platzbelegung und offenen Einladungen.');
  }
  const token=JSON.parse(new TextDecoder().decode(await boundedBody(upstream.body,4096)));
  requireValue(typeof token==='string' && /^[a-f0-9]{64}$/.test(token),503,'Die Einladung konnte nicht bestätigt werden. Prüfe die offenen Einladungen.');
  const link=new URL(production?'https://ref-pro.de/':testSite);
  link.hash=new URLSearchParams({invite:token});
  const greeting=firstName?'Servus '+firstName+',':'Servus,';
  const lines=[
    greeting,
    production?'du bist persönlich zu RefPro eingeladen.':'du bist persönlich zum geschlossenen Beta-Test von RefPro eingeladen.',
    'Mit RefPro verwaltest du Spieleinteilungen, Abrechnungen, Dokumente und Statistiken.',
    'Registriere dich mit deiner eingeladenen E-Mail-Adresse und bestätige anschließend deine E-Mail. Dein Konto wird nach Prüfung durch einen Administrator freigeschaltet.',
    'Öffne RefPro auf dem iPhone in Safari. Über Teilen → Zum Home-Bildschirm kannst du die App hinzufügen.',
    'Der persönliche Link ist sieben Tage gültig und nur für dich bestimmt. RefPro bleibt dauerhaft kostenlos.',
    'Speichere nur persönlich erhaltene Coachingberichte, für die du berechtigt bist. Beachte die Vertraulichkeitsvorgaben. Feedback und vertrauliche Supportanfragen gehören in die App: Profil → Konto und Datenschutz → Datenschutz und Hilfe.',
    'Viele Grüße, dein RefPro-Team'
  ];
  const payload={
    from:'RefPro <'+env.RESEND_INVITE_FROM.trim()+'>',to:[email],
    subject:production?'RefPro – Deine persönliche Einladung':'RefPro – Deine persönliche Einladung zum Beta-Test',
    text:lines.slice(0,3).join('\n\n')+'\n\n'+link.href+'\n\n'+lines.slice(3).join('\n\n'),
    ...(!production?{html:'<!doctype html><html lang="de"><body style="font-family:Arial,sans-serif;background:#f3f5f8;padding:24px;color:#17233b"><main style="max-width:560px;margin:auto;background:white;padding:28px;border-radius:12px"><h1 style="color:#234875">RefPro</h1><h2>Deine persönliche Beta-Einladung</h2>'+lines.slice(0,3).map(line=>'<p>'+escapeHtml(line)+'</p>').join('')+'<p><a style="display:inline-block;background:#234875;color:white;text-decoration:none;padding:14px 20px;border-radius:6px" href="'+escapeHtml(link.href)+'">Jetzt registrieren</a></p>'+lines.slice(3).map(line=>'<p>'+escapeHtml(line)+'</p>').join('')+'</main></body></html>'}:{})
  };
  const idempotency=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),b=>b.toString(16).padStart(2,'0')).join('');
  // A failure after the invite is committed must leave the manual link usable.
  // Never log provider response content, recipients, tokens or secrets.
  let accepted=false;
  try {
    const sent=await fetch('https://api.resend.com/emails',{
      method:'POST',redirect:'manual',signal:AbortSignal.timeout(12_000),
      headers:{Authorization:'Bearer '+env.RESEND_INVITE_API_KEY,'Content-Type':'application/json',
        'Idempotency-Key':'refpro-beta-invite/'+idempotency},
      body:JSON.stringify(payload)
    });
    if(sent.ok) {
      const result=JSON.parse(new TextDecoder().decode(await boundedBody(sent.body,4096)));
      accepted=typeof result.id==='string' && result.id.length>0;
    } else await sent.body?.cancel().catch(()=>{});
  } catch {}
  return {token,accepted};
}
