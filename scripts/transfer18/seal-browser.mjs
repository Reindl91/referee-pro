// Bundle into the offline operator tool. No connections, local storage or key exports.
export async function sealReviewed({pgp,challenge,digest,stageHash,scriptDigest,archives,privateKey}){
  const check=ok=>{if(!ok)throw Error('Unverified handover')};
  const utf8=new TextEncoder(),text=new TextDecoder('utf-8',{fatal:true});
  const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');
  check(await hash(challenge)===digest);
  const c=JSON.parse(text.decode(challenge));
  check(c.project==='ricpnsfulcepzcseylnm' && c.version===1 && c.stage===stageHash &&
    /^[a-f0-9]{64}$/.test(c.batch) && c.scripts===scriptDigest && Number.isSafeInteger(c.end) &&
    c.end>Date.now() && c.end<=Date.now()+900000 && archives.length===7 && c.final?.length===4 && new Set(c.final).size===4);
  const rsa={name:'RSA-OAEP',hash:'SHA-256'};
  const pub=await crypto.subtle.importKey('jwk',c.recipient,rsa,false,['wrapKey']);
  check(pub.type==='public' && pub.algorithm.modulusLength===3072);
  const aes=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt']);
  const wrapped=await crypto.subtle.wrapKey('raw',aes,pub,{...rsa,label:challenge});
  const iv=crypto.getRandomValues(new Uint8Array(12)),parts=Array(7),pins=[stageHash];
  let index=0;
  for(const binaryMessage of archives){
    const message=await pgp.readMessage({binaryMessage});
    const {data}=await pgp.decrypt({message,decryptionKeys:privateKey,format:'binary'});
    try{
      const sum=await hash(data);
      const slot=index<3?index:c.final.indexOf(sum)+3;
      check(index<3 ? pins[slot]===sum : slot>=3 && parts[slot]===undefined);
      if(!index)pins.push(...JSON.parse(text.decode(data)).source);
      index++;
      let value='';
      for(let i=0;i<data.length;i+=8192)value+=String.fromCharCode(...data.subarray(i,i+8192));
      parts[slot]=btoa(value);
    }finally{data.fill(0)}
  }
  const message=await pgp.createMessage({binary:utf8.encode('RefPro-018-reviewed-v1:'+digest)});
  const signature=await pgp.sign({message,signingKeys:privateKey,detached:true});
  const bytes=utf8.encode(JSON.stringify({challenge:digest,parts,signature}));
  try{
    check(c.end>Date.now());
    const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:challenge},aes,bytes);
    return new Uint8Array(await new Blob([wrapped,iv,encrypted]).arrayBuffer());
  }finally{bytes.fill(0)}
}
