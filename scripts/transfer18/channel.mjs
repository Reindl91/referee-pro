// Separate, short-lived WSS channel. No changes to the existing JWT receiver.
// The possession check protects the public challenge only. Import still requires
// a new OpenPGP signature on the live challenge and an independent server gate.
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {ensure,live,sha} from './prepare.mjs';
const utf8=new TextDecoder('utf-8',{fatal:true});
const max=32*1024*1024;
const prefix='RefPro-018-channel-v1:';
export function acceptSocket({socket,proof,start,now=Date.now}){
  let state='opening',box,buffer,used=0,deadline=0;
  const nonce=randomBytes(32).toString('hex');
  const expected=createHmac('sha256',proof.signature).update(prefix+nonce).digest();
  const started=now();
  const close=()=>{
    if(state==='closed')return;
    state='closed';clearTimeout(timer);box=null;
    buffer?.fill(0);buffer=null;
    try{socket.close()}catch{}
  };
  let timer=setTimeout(close,8000);
  socket.binaryType='arraybuffer';
  socket.onclose=socket.onerror=close;
  socket.onopen=()=>{
    if(state!=='opening')return close();
    state='proof';
    socket.send(nonce);
  };
  socket.onmessage=async e=>{
    try{
      if(state==='proof'){
        ensure(typeof e.data==='string' && /^[a-f0-9]{64}$/.test(e.data) &&
          timingSafeEqual(expected,Buffer.from(e.data,'hex')));
        state='checking';
        const pending=await start();
        ensure(state==='checking' && sha(pending.challenge)===pending.digest);
        const header=utf8.decode(pending.challenge),c=JSON.parse(header);
        deadline=Math.min(started+80000,c.end-60000);
        ensure(c.project===live && now()<deadline);
        box=pending;
        clearTimeout(timer);timer=setTimeout(close,deadline-now());
        state='length';
        socket.send(JSON.stringify({header,digest:box.digest,remaining:deadline-now()}));
        return;
      }
      ensure(now()<deadline);
      if(state==='length'){
        ensure(typeof e.data==='string' && /^[1-9][0-9]{2,7}$/.test(e.data) &&
          Number(e.data)>416 && Number(e.data)<max);
        buffer=new Uint8Array(Number(e.data));
        state='packet';return;
      }
      ensure(state==='packet' && e.data instanceof ArrayBuffer && e.data.byteLength>0 &&
        e.data.byteLength<=65536 && used+e.data.byteLength<=buffer.length);
      buffer.set(new Uint8Array(e.data),used);
      used+=e.data.byteLength;
      if(used<buffer.length)return;
      state='running';clearTimeout(timer);
      const packet=buffer;buffer=null;
      try{
        const result=await box.receive(packet);
        if(state==='running')socket.send(result?.result==='import_verified_keep_site_closed'?'verified':'stop');
      }finally{packet.fill(0)}
      close();
    }catch{close()}
  };
}
