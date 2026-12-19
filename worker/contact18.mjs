import {productionProject,operatorAddress} from './approval-mail.mjs';

const origin = 'https://ref-pro.de';
const email = value => typeof value === 'string' && value.length <= 254 &&
  /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(value);
const encode = value => new TextEncoder().encode(value);

function envelopeFor(env,to,allowHttpProxy=false) {
  const key=env.RESEND_INVITE_API_KEY;
  const proxy=allowHttpProxy && typeof key==='string' && !key.includes('.') && /^__[!-~]*codex_secret_[!-~]+__$/.test(key);
  if (!email(to) || !email(env.RESEND_INVITE_FROM) ||
      !(proxy || /^re_[a-zA-Z0-9_-]+$/.test(env.RESEND_INVITE_API_KEY ?? ''))) return null;
  return {from:'RefPro <'+env.RESEND_INVITE_FROM+'>',to:[to]};
}

export function operatorEnvelope(env,{allowHttpProxy=false}={}) {
  return envelopeFor(env,env.RP17_APPROVAL_MAIL_TO,allowHttpProxy);
}

// A system alert destination is never a fallback for personal correspondence.
function contactEnvelope(env) {
  if (env.RP18_CONTACT_TO !== operatorAddress) return null;
  return envelopeFor(env,operatorAddress);
}

export async function contact(request,env,{requireValue,boundedBody,budget,response,dailyLimit}) {
  const fail = 'Kontaktformular derzeit nicht verfügbar. Bitte nutze die E-Mail-Adresse.';
  const url = new URL(request.url);
  requireValue(request.method==='POST',405,'Nur POST erlaubt.');
  requireValue(url.origin===origin && !url.search && request.headers.get('Origin')===origin &&
    ['same-origin',null].includes(request.headers.get('Sec-Fetch-Site')),403,'Bitte das Formular in RefPro öffnen.');
  const envelope=contactEnvelope(env);
  requireValue(env.SUPABASE_URL===productionProject && env.RP18_MAIL_APPROVED==='true' &&
    env.RP18_CONTACT_APPROVED==='true' && envelope,503,fail);
  const ip=request.headers.get('CF-Connecting-IP');
  requireValue(ip && /^[0-9a-f:.]{2,45}$/i.test(ip),503,fail);
  requireValue(/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type')||''),415,'JSON erforderlich.');
  const invalid='Bitte prüfe deine E-Mail-Adresse und Nachricht.';
  const raw=await boundedBody(request.body,8192);
  let data;
  try {data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));}
  catch {requireValue(false,400,invalid);}
  const message=typeof data?.message==='string' ? data.message.trim() : '';
  requireValue(email(data?.email) && message.length>=5 && message.length<=1500 &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(message) &&
    Object.keys(data).every(k=>['message','email'].includes(k)),400,invalid);
  // Only a daily keyed digest and counters go to the existing budget object.
  const key=await crypto.subtle.importKey('raw',encode(env.RESEND_INVITE_API_KEY),
    {name:'HMAC',hash:'SHA-256'},false,['sign']);
  const day=new Date().toISOString().slice(0,10);
  const digest=await crypto.subtle.sign('HMAC',key,encode('refpro-contact/'+day+'/'+ip));
  const uid=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  const allowed=await budget(env,'reserve',{name:'contact',uid,limit:dailyLimit(env,'contact')});
  requireValue(allowed.ok,429,'Tageslimit erreicht. Bitte nutze die E-Mail-Adresse.');
  const sent=await fetch('https://api.resend.com/emails',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{Authorization:'Bearer '+env.RESEND_INVITE_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({...envelope,reply_to:data.email,subject:'RefPro · Neue Kontaktanfrage',
      text:'Ungeprüfte Nachricht aus dem öffentlichen Kontaktformular.\nAntwortadresse: '+data.email+'\n\n'+message})
  });
  await sent.body?.cancel().catch(()=>{});
  requireValue(sent.ok,502,fail);
  return response({accepted:true});
}
