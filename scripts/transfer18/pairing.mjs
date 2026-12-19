// The detached signature binds a reviewed projection to this build. This
// protocol cannot open the write gate or identify individual accounts.
export async function verifyPairing(packet,config,pgp){
  const check=x=>{if(!x)throw Error('Closed')};
  check(packet && Object.keys(packet).sort().join(',')==='commitment,signature,version' &&
    packet.version===1 && /^[a-f0-9]{64}$/.test(packet.commitment) &&
    typeof packet.signature==='string' && packet.signature.length<4096);
  const bytes=new TextEncoder().encode('RefPro-018-pair-only-v1:'+config.scope+':'+packet.commitment);
  const signature=await pgp.readSignature({armoredSignature:packet.signature});
  const verificationKeys=await pgp.readKey({armoredKey:config.operator});
  check(!verificationKeys.isPrivate());
  const message=await pgp.createMessage({binary:bytes});
  const r=await pgp.verify({message,signature,verificationKeys,expectSigned:true});
  check(r.signatures.length===1 && await r.signatures[0].verified);
  return packet.commitment;
}
