'use strict';
if(location.protocol!=='file:' || window!==window.top || !crypto.subtle)throw Error('Local only');
const by=id=>document.getElementById(id);
const statusLine=s=>by('status').textContent=s;
const hex=b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('');
const bytes=s=>new TextEncoder().encode(s);
const connect=by('connect'),send=by('send');
let ws,deadline,done=false,sent=false;
const stop=()=>{
  send.disabled=connect.disabled=true;
  if(!done)statusLine(sent?'Ergebnis offen. Nicht wiederholen. Status im Projekt prüfen lassen.':'Verbindung beendet. Keine Übergabe bestätigt.');
  ws?.close();
};
connect.onclick=async()=>{
  connect.disabled=true;
  try{
    const f=by('proof').files[0];
    if(!f || f.size>5500 || !f.name.endsWith('.json'))throw Error();
    const ticket=JSON.parse(await f.text());
    if(ticket.version!==1 || !ticket.signature?.startsWith('-----BEGIN PGP SIGNATURE-----'))throw Error();
    const key=await crypto.subtle.importKey('raw',bytes(ticket.signature),{name:'HMAC',hash:'SHA-256'},false,['sign']);
    by('proof').value='';
    let step=0;
    statusLine('Verbindung zum Zielprojekt wird hergestellt …');
    ws=new WebSocket('wss://ricpnsfulcepzcseylnm.supabase.co/functions/v1/rp18-live-channel');
    ws.onclose=ws.onerror=stop;
    ws.onmessage=async e=>{
      try{
        if(step===0 && /^[a-f0-9]{64}$/.test(e.data)){
          step=1;
          ws.send(hex(await crypto.subtle.sign('HMAC',key,bytes('RefPro-018-channel-v1:'+e.data))));
        }else if(step===1 && typeof e.data==='string' && e.data.length<12000){
          step=2;
          const {header,digest,remaining}=JSON.parse(e.data);
          if(!(remaining>0 && remaining<=80000) || JSON.parse(header).project!=='ricpnsfulcepzcseylnm' ||
            hex(await crypto.subtle.digest('SHA-256',bytes(header)))!==digest)throw Error();
          deadline=performance.now()+remaining-1200;
          by('hash').textContent=digest;
          const a=by('download');
          a.href=URL.createObjectURL(new Blob([header],{type:'application/json'}));a.hidden=false;
          a.click();
          send.disabled=false;
          statusLine('Anforderung und Prüfsumme im getrennten lokalen Werkzeug verwenden.');
          const timer=setInterval(()=>{
            const t=Math.max(0,Math.floor((deadline-performance.now())/1000));
            by('left').textContent=sent?'':t+' Sekunden verbleiben';
            if(sent || !t){clearInterval(timer);if(!sent)stop()}
          },250);
        }else if(step===2 && sent && e.data==='verified'){
          done=true;statusLine('Übernahme geprüft. Die Website bleibt bis zur Freischaltung geschlossen.');stop();
        }else stop();
      }catch{stop()}
    };
  }catch{statusLine('Bitte nur die eigene Datei RefPro-Startnachweis.json auswählen.');connect.disabled=false}
};
send.onclick=async()=>{
  const f=by('packet').files[0];
  if(!f || !/^RefPro-018-Uebergabe( \(\d+\))?\.bin$/.test(f.name) || f.size<=416 || f.size>=33554432){
    statusLine('Nur RefPro-018-Uebergabe.bin auswählen.');return;
  }
  send.disabled=true;
  try{
    const b=new Uint8Array(await f.arrayBuffer());
    if(ws.readyState!==1 || !(performance.now()<deadline) || sent)throw Error();
    sent=true;statusLine('Übertragung läuft. Fenster offen lassen.');
    ws.send(String(b.length));
    for(let i=0;i<b.length;i+=65536)ws.send(b.slice(i,i+65536));
    b.fill(0);by('packet').value='';
  }catch{stop()}
};
connect.disabled=false;
