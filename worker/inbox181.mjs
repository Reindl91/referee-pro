const reply=status=>new Response(null,{status});
export async function receive(request,env) {
  if(request.method!=='POST'||env.RP181_INBOX!=='true'||!env.RP181_SIGNING_SECRET||!env.BUDGET)return reply(404);
  const ts=request.headers.get('svix-timestamp'),id=request.headers.get('svix-id');
  if(!id||!/^\d{10}$/.test(ts)||Math.abs(Date.now()/1000-Number(ts))>300)return reply(401);
  if(!request.body || Number(request.headers.get('content-length'))>131072)return reply(413);
  const reader=request.body.getReader(),bytes=new Uint8Array(131072);
  let length=0;
  while(true){
    const {value,done}=await reader.read();
    if(done)break;
    if(length+value.length>bytes.length){await reader.cancel();return reply(413);}
    bytes.set(value,length);length+=value.length;
  }
  const raw=new TextDecoder().decode(bytes.subarray(0,length));
  const decode=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
  let event;
  try {
    const key=await crypto.subtle.importKey('raw',decode(env.RP181_SIGNING_SECRET.replace(/^whsec_/,'')),{name:'HMAC',hash:'SHA-256'},false,['verify']);
    let ok=false;
    for(const sig of (request.headers.get('svix-signature')||'').split(' ').slice(0,5)){
      if(sig.startsWith('v1,') && await crypto.subtle.verify('HMAC',key,decode(sig.slice(3)),new TextEncoder().encode(id+'.'+ts+'.'+raw)))ok=true;
    }
    if(!ok)return reply(401);
    event=JSON.parse(raw);
  }catch{return reply(401);}
  if(event.type!=='email.received'||!Array.isArray(event.data?.to)||!event.data.to.some(s=>String(s).toLowerCase()==='kontakt@ref-pro.de'))return reply(204);
  const uid=event.data.email_id;
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(uid))return reply(400);
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(uid));
  const token=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  return env.BUDGET.get(env.BUDGET.idFromName('inbox181')).fetch('https://budget.invalid/mail-notice',{method:'POST',body:token});
}

export async function notify(storage,env,token) {
  const to=env.RP181_CONFIRMED_OUTLOOK,limit=Number(env.RP181_MAIL_LIMIT);
  if(!/^[^\s@<>;,]+@[^\s@<>;,]+\.[a-z]+$/i.test(to||'')||/@ref-pro\.de$/i.test(to)||
    !env.RP181_SEND_KEY||!Number.isInteger(limit)||limit<1||limit>50||!/^[a-f0-9]{64}$/.test(token))return reply(503);
  const day=new Date().toISOString().slice(0,10);
  const result=await storage.transaction(async tx=>{
    const state=await tx.get('mail')||{};
    const seen=Object.fromEntries(Object.entries(state.seen||{}).filter(([,at])=>at>Date.now()-14*86400000));
    if(seen[token])return 204;
    const count=state.day===day?state.count:0;
    if(count>=limit)return 429;
    await tx.put('mail',{day,count:count+1,seen});
    return 0;
  });
  if(result)return reply(result);
  const sent=await fetch('https://api.resend.com/emails',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{Authorization:'Bearer '+env.RP181_SEND_KEY,'Content-Type':'application/json','Idempotency-Key':'refpro-'+token},
    body:JSON.stringify({from:'kontakt@ref-pro.de',to:[to],subject:'Neue Nachricht im RefPro-Postfach',
      text:'Eine neue Nachricht ist eingegangen. Zum Postfach https://resend.com/emails/receiving'})});
  if(!sent.ok)return reply(503);
  await storage.transaction(async tx=>{
    const state=await tx.get('mail');state.seen[token]=Date.now();await tx.put('mail',state);
  });
  return reply(204);
}
