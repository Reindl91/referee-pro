// Challenge and one-shot receiver for the approved private server host.
// Operator input is limited to previously reviewed data, never SQL or permissions.
import {ensure,live,sha,transferBatch} from './prepare.mjs';
import {authorized} from './host.mjs';
const utf8=new TextEncoder(),text=new TextDecoder('utf-8',{fatal:true});
const rsa={name:'RSA-OAEP',hash:'SHA-256'};
export async function receiver({pins,operator,operatorDigest,pgp,scriptDigest,readVerifiedGate}){
  ensure(sha(operator)===operatorDigest);
  const verificationKeys=await pgp.readKey({armoredKey:text.decode(operator)});
  ensure(!verificationKeys.isPrivate());
  const batch=transferBatch(pins);
  const gate=await readVerifiedGate();
  ensure(authorized(gate,batch,scriptDigest));
  const pair=await crypto.subtle.generateKey({...rsa,modulusLength:3072,publicExponent:new Uint8Array([1,0,1])},
    false,['wrapKey','unwrapKey']);
  const challenge=utf8.encode(JSON.stringify({version:1,project:live,batch,scripts:scriptDigest,stage:pins.stage,
    final:[...pins.current,...pins.tar],nonce:crypto.randomUUID(),end:gate.end,recipient:await crypto.subtle.exportKey('jwk',pair.publicKey)}));
  const digest=sha(challenge);
  let privateKey=pair.privateKey;
  return {challenge:challenge.slice(),digest,async open(packet){
    ensure(privateKey && packet instanceof Uint8Array && packet.length>416 && packet.length<32*1024*1024);
    const once=privateKey;privateKey=null;
    const valid=async()=>Date.now()<gate.end && authorized(await readVerifiedGate(),batch,scriptDigest);
    ensure(await valid());
    const key=await crypto.subtle.unwrapKey('raw',packet.subarray(0,384),once,
      {...rsa,label:challenge},{name:'AES-GCM'},false,['decrypt']);
    const bytes=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:packet.subarray(384,396),
      additionalData:challenge},key,packet.subarray(396)));
    try {
      const body=JSON.parse(text.decode(bytes));
      ensure(body.challenge===digest && body.parts?.length===7);
      const [stage,prod,src,db1,db2,tar1,tar2]=body.parts.map(x=>Buffer.from(x,'base64'));
      const reviewed=[prod,src],current=[db1,db2],tar=[tar1,tar2];
      ensure(current.every((x,i)=>sha(x)===pins.current[i]) && tar.every((x,i)=>sha(x)===pins.tar[i]));
      ensure(sha(stage)===pins.stage);
      const source=JSON.parse(text.decode(stage)).source;
      ensure(source.length===2 && reviewed.every((x,i)=>sha(x)===source[i]));
      const message=await pgp.createMessage({binary:utf8.encode('RefPro-018-reviewed-v1:'+digest)});
      const signature=await pgp.readSignature({armoredSignature:body.signature});
      const result=await pgp.verify({message,signature,verificationKeys,expectSigned:true});
      ensure(result.signatures.length===1 && await result.signatures[0].verified && await valid());
      return {stage,reviewed,current,tar};
    }finally{bytes.fill(0)}
  }};
}
