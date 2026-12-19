// Dedicated inbound endpoint. Never log the request, recipient, provider response or exception.
const address='kontakt@ref-pro.de',max=256*1024, enc=new TextEncoder();
const bytes=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
const empty=status=>new Response(null,{status});
export async function eventKey(request,secret,now=Date.now()){
  const h=name=>request.headers.get(name)||'';
  const id=h('svix-id'),ts=h('svix-timestamp');
  if(!/^msg_[a-z0-9_-]{1,128}$/i.test(id)||!/^\d{10}$/.test(ts)||Math.abs(now/1000-Number(ts))>300||
    !secret?.startsWith('whsec_')||Number(h('content-length'))>max)return;
  const reader=request.body?.getReader();
  if(!reader)return;
  const buf=new Uint8Array(max);
  let length=0;
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    if(length+value.length>max){await reader.cancel();return}
    buf.set(value,length);length+=value.length;
  }
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,length));
  const key=await crypto.subtle.importKey('raw',bytes(secret.slice(6)),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  let valid=false;
  for(const item of h('svix-signature').split(' ').slice(0,5)){
    if(/^v1,[\w+/]{43}=$/.test(item) && await crypto.subtle.verify('HMAC',key,bytes(item.slice(3)),enc.encode(id+'.'+ts+'.'+raw)))valid=true;
  }
  if(!valid)return;
  const {data,type,created_at}=JSON.parse(raw);
  const age=now-Date.parse(created_at);
  if(type!=='email.received'||!Array.isArray(data?.to)||!data.to.some(x=>String(x).trim().toLowerCase()===address)||
     !/^[a-f0-9-]{36}$/i.test(data.email_id||'')||!(age>=-300000&&age<=24*3600000))return null;
  const digest=await crypto.subtle.digest('SHA-256',enc.encode('refpro-inbound-v1:'+data.email_id.toLowerCase()));
  return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
}
export default {
  async fetch(req,env){
    if(req.method!=='POST'||new URL(req.url).pathname!=='/inbound')return empty(404);
    let key;
    try{key=await eventKey(req,env.INBOUND_SIGNING_SECRET)}catch{return empty(401)}
    if(!key)return empty(key===null?204:401);
    try{
      const stub=env.NOTICES.get(env.NOTICES.idFromName('refpro-inbound'));
      return await stub.fetch('https://internal/'+key,{method:'POST'});
    }catch{return empty(503)}
  }
};
export class Notices {
  constructor(ctx,env){this.ctx=ctx;this.env=env}
  async alarm(){
    const store=this.ctx.storage;
    const items=await store.list();
    for(const [k,expiry] of items)if(k.startsWith('sent:')&&expiry<Date.now())await store.delete(k);
    if(await store.getAlarm()===null&&items.size>1)await store.setAlarm(Date.now()+3600000);
  }
  async fetch(req){
    return this.ctx.blockConcurrencyWhile(async()=>{
      try{
        const id=new URL(req.url).pathname.slice(1),store=this.ctx.storage,env=this.env;
        const link=env.RESEND_INBOX_URL,recipient=env.OUTLOOK_NOTICE_TO;
        if(!/^[0-9a-f]{64}$/.test(id)||!/^https:\/\/resend\.com\/(?:emails|receiving|inbound)(?:\/[a-z0-9_-]+)*\/?$/i.test(link)||
          !/^[a-z0-9._+-]+@(?:outlook|hotmail|live|msn)\.(?:com|de)$/i.test(recipient)||!env.RESEND_SEND_ONLY_KEY)return empty(503);
        if(await store.get('sent:'+id))return empty(204);
        const day=new Date().toISOString().slice(0,10),month=day.slice(0,7);
        const budget=await store.get('budget')||{};
        const daily=budget.day===day?budget.daily:0,monthly=budget.month===month?budget.monthly:0;
        if(daily>=25||monthly>=500)return empty(429);
        // Reserve before network I/O, even for an uncertain response. Never retry with another key.
        await store.put('budget',{day,month,daily:daily+1,monthly:monthly+1});
        if(await store.getAlarm()===null)await store.setAlarm(Date.now()+3600000);
        const result=await fetch('https://api.resend.com/emails',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
          headers:{Authorization:'Bearer '+env.RESEND_SEND_ONLY_KEY,'Content-Type':'application/json','Idempotency-Key':'inbound-'+id},
          body:JSON.stringify({from:'hinweis@ref-pro.de',to:[recipient],subject:'RefPro · Neue Nachricht im Kontaktpostfach',
            text:'Eine neue Nachricht liegt im RefPro-Postfach vor.\n\nPostfach öffnen: '+link+'\n\nBitte nur im Postfach antworten.',
            reply_to:'hinweis@ref-pro.de'})});
        if(!result.ok)return empty(503);
        await store.put('sent:'+id,Date.now()+26*3600000);
        return empty(204);
      }catch{return empty(503)}
    });
  }
}
