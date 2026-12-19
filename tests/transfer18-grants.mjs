import {live} from '../scripts/transfer18/prepare.mjs';
// Nonexportable, random test key. Only the local JWKS fixture accepts it.
export async function syntheticIssuer(){
  const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
  const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'fixture',alg:'ES256',use:'sig'};
  const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  async function issueThree({paths,batch},change={}){
    const iat=Math.floor(Date.now()/1000);
    return Promise.all(paths.map(async path=>{
      const value=enc({alg:'ES256',typ:'JWT',kid:jwk.kid})+'.'+enc({
        iss:'https://'+live+'.supabase.co/auth/v1',aud:'rp18_import',role:'rp18_import',
        sub:path.split('/')[0],rp18_path:path,rp18_batch:batch,iat,exp:iat+60,...change
      });
      return value+'.'+Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},pair.privateKey,Buffer.from(value))).toString('base64url');
    }));
  }
  return {issueThree,send:async()=>Response.json({keys:[jwk]})};
}
