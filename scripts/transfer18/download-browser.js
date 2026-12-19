'use strict';
if(location.protocol!=='file:' || window!==window.top || !crypto.subtle)throw Error('Local only');
const by=id=>document.getElementById(id);
const bytes=s=>new TextEncoder().encode(s);
const hex=b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('');
const sum=async b=>hex(await crypto.subtle.digest('SHA-256',b));
const refs=['ricpnsfulcepzcseylnm','ltvfbktnretrccmqotbv'];
const start=by('run');
start.onclick=async()=>{
  start.disabled=true;
  const state=by('state');
  try{
    const f=by('proof').files[0];
    if(!f || f.size>5500 || !f.name.endsWith('.json'))throw Error();
    const ticket=JSON.parse(await f.text());
    if(ticket.version!==1 || !ticket.signature?.startsWith('-----BEGIN PGP SIGNATURE-----'))throw Error();
    const key=await crypto.subtle.importKey('raw',bytes(ticket.signature),{name:'HMAC',hash:'SHA-256'},false,['sign']);
    by('proof').value='';
    const urls=refs.map(x=>'https://'+x+'.supabase.co/functions/v1/rp18-final-download');
    const req=async(url,options={})=>{
      const r=await fetch(url,{...options,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(100000)});
      if(!r.ok)throw Error();return r;
    };
    state.textContent='Wartungsfenster wird geprüft …';
    const ids=await Promise.all(urls.map(async url=>(await req(url)).text()));
    if(!/^[a-f0-9]{64}$/.test(ids[0]) || ids[0]!==ids[1])throw Error();
    state.textContent='Beide Projekte sichern und verschlüsseln ihre Daten. Bitte offen lassen.';
    const results=await Promise.allSettled(urls.map(async(url,i)=>{
      const proof=hex(await crypto.subtle.sign('HMAC',key,bytes('RefPro-018-export-v1:'+refs[i]+':'+ids[i])));
      const r=await req(url,{method:'POST',body:proof});
      const n=Number(r.headers.get('x-rp-size'));
      const all=new Uint8Array(await r.arrayBuffer());
      if(!(Number.isSafeInteger(n) && n>0 && n<all.length && all.length<24000000))throw Error();
      const parts=[all.subarray(0,n),all.subarray(n)];
      for(const [j,part] of parts.entries()){
        const digest=await sum(part);
        if(digest!==r.headers.get(j===0?'x-rp-db':'x-rp-files'))throw Error();
        const a=document.createElement('a');
        a.download='RefPro-018-'+(i?'Beta':'Produktion')+'-'+(j?'Dateien.tar':'Datenbank.json')+'.pgp';
        a.href=URL.createObjectURL(new Blob([part],{type:'application/octet-stream'}));
        a.textContent=a.download;
        const code=document.createElement('code');code.textContent=digest;
        by('files').append(a,code);
      }
    }));
    if(results.some(r=>r.status!=='fulfilled'))throw Error();
    state.textContent='Vier Prüfsummen stimmen. Speichere alle vier Dateien einzeln und lasse dieses Fenster geöffnet.';
  }catch{state.textContent='Unvollständig. Vorhandene Dateien speichern. Fenster offen lassen und nur den Status im Chat melden.'}
};
start.disabled=false;
