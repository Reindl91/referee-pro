// Private server only. No signing secret or user session is accepted here.
// An approved, provider-trusted issuer supplies the three exact grants together.
import {ensure,live} from './prepare.mjs';
const issuer='https://'+live+'.supabase.co/auth/v1';
const decode=s=>{
  ensure(/^[A-Za-z0-9_-]+$/.test(s));
  const b=Buffer.from(s,'base64url');
  ensure(b.toString('base64url')===s);
  return b;
};
const parse=s=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decode(s)));
const fields=(x,list)=>Object.keys(x).sort().join(' ')===list;
export function verifiedGrants({batch,issueThree,send=fetch}){
  const pool=new Map();
  let started=false;
  return {
    get ready(){return !started && typeof issueThree==='function'},
    async approvedFor(paths){
      ensure(!started && /^[a-f0-9]{64}$/.test(batch) && typeof issueThree==='function' &&
        paths.length===3 && new Set(paths).size===3 &&
        paths.every(p=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/v17\/[a-f0-9]{64}$/.test(p)));
      started=true;
      const response=await send(issuer+'/.well-known/jwks.json',{redirect:'error',signal:AbortSignal.timeout(6000)});
      ensure(response.ok);
      const {keys}=await response.json();
      const grants=await issueThree({batch,paths:paths.slice(),seconds:60,role:'rp18_import'});
      ensure(Array.isArray(grants) && grants.length===3);
      for(const token of grants){
        ensure(typeof token==='string' && token.length<2048);
        const parts=token.split('.');
        ensure(parts.length===3);
        const [h,c,s]=parts,head=parse(h),claims=parse(c),sig=decode(s);
        ensure(fields(head,'alg kid typ') && head.alg==='ES256' && head.typ==='JWT' &&
          typeof head.kid==='string' && head.kid.length && sig.length===64);
        const found=keys.filter(k=>k.kid===head.kid);
        const key=found[0];
        ensure(found.length===1 && key.kty==='EC' && key.crv==='P-256' && key.alg==='ES256' &&
          !('d' in key) && (!key.use || key.use==='sig'));
        const pub=await crypto.subtle.importKey('jwk',key,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
        ensure(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pub,sig,Buffer.from(h+'.'+c)));
        const now=Math.floor(Date.now()/1000);
        const path=claims.rp18_path;
        ensure(fields(claims,'aud exp iat iss role rp18_batch rp18_path sub') &&
          claims.iss===issuer && claims.aud==='rp18_import' && claims.role==='rp18_import' &&
          claims.rp18_batch===batch && paths.includes(path) && !pool.has(path) &&
          claims.sub===path.split('/')[0] && Number.isSafeInteger(claims.iat) &&
          Number.isSafeInteger(claims.exp) && claims.iat<=now && claims.exp-now>=45 &&
          claims.exp-claims.iat<=60);
        pool.set(path,{token,exp:claims.exp});
      }
      return pool.size===3;
    },
    issue({role,sub,rp18_path:path,seconds}){
      const entry=pool.get(path);
      pool.delete(path);
      ensure(role==='rp18_import' && seconds===60 && entry && sub===path.split('/')[0] &&
        entry.exp>Math.floor(Date.now()/1000)+5);
      return entry.token;
    },
    clear(){pool.clear()}
  };
}
