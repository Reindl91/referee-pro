// Single operator mailbox only. No account actions, tracking links or production DB access.
import {operatorEnvelope} from '../worker/contact18.mjs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export async function probe(env, send=false) {
  if (!send) return 'Trockenlauf · eine Textmail an das Betreiberpostfach, kein Versand.';
  // The HTTP proxy substitutes the restricted placeholder only on the allowed origin.
  const envelope=operatorEnvelope(env,{allowHttpProxy:true});
  if (!envelope || env.RP18_MAIL_PROBE!=='operator-approved' ||
      !env.RESEND_INVITE_FROM.toLowerCase().endsWith('@ref-pro.de'))
    throw Error('Freigabe oder Betreiberkonfiguration fehlt.');
  const result=await fetch('https://api.resend.com/emails',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{Authorization:'Bearer '+env.RESEND_INVITE_API_KEY,'Content-Type':'application/json',
      'Idempotency-Key':'refpro-preflight-'+new Date().toISOString().slice(0,10)},
    body:JSON.stringify({...envelope,subject:'RefPro · Zustellprobe 0.18.0',
      text:'Interne Zustellprobe an den Betreiber. Keine Anmeldung oder Freischaltung erforderlich.'})
  });
  await result.body?.cancel().catch(()=>{});
  if (!result.ok) throw Error('Versand nicht bestätigt.');
  return 'Zur Zustellung angenommen. Posteingang, SPF, DKIM und DMARC prüfen.';
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try { console.log(await probe(process.env,process.argv.length===3 && process.argv[2]==='--send')); }
  catch {console.error('Zustellprobe nicht bestätigt. Kein automatischer Neuversand.');process.exitCode=1;}
}
