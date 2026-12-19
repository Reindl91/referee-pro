// Server-only. No command-line entry, network or filesystem. Trusted pins must come
// from the approved receipts, never from an incoming package or API request.
import {createHash} from 'node:crypto';
export const live='ricpnsfulcepzcseylnm', beta='ltvfbktnretrccmqotbv';
export const sha=data=>createHash('sha256').update(data).digest('hex');
const hex=/^[a-f0-9]{64}$/;
export function ensure(ok){if(!ok)throw Error('Transfer stopped: verify the approved inputs.')}
const one=(items,pred)=>{const a=items.filter(pred);ensure(a.length===1);return a[0]};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const parse=bytes=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
const bucket=t=>t['storage.objects'].filter(x=>x.bucket_id==='rp-documents');
const canonical=s=>s.trim().toLowerCase();
function snapshot(bytes,pin,ref) {
  ensure(sha(bytes)===pin);
  const x=parse(bytes);
  ensure(x.format==='RefPro-Snapshot-1' && x.project===ref && x.environment===(ref===live?'production':'beta'));
  return x.tables;
}
export function transferBatch(pins){
  return sha(JSON.stringify([pins.stage,...pins.current,...pins.tar,pins.decision,pins.approvalRecord,pins.protected,
    pins.commitment??pins.accounts,pins.scope??pins.blocked,pins.choices,pins.betaFinance]));
}
export function prepare({stage,reviewed,current,archives},pins) {
  ensure(sha(stage)===pins.stage && pins.choices===81 && pins.betaFinance===17);
  const s=parse(stage);
  ensure(s.schema===1 && s.purpose==='staging-only-no-write-approval' && s.rows.length===4 &&
    ['decision','approvalRecord'].every(k=>hex.test(pins[k]) && s[k]===pins[k]) &&
    hex.test(pins.protected) && (typeof s.protected==='string'?s.protected===pins.protected:
      s.protected?.pin===pins.protected && s.protected.files===9 && Number.isSafeInteger(s.protected.bytes)));
  const [prod,src]=[live,beta].map((project,i)=>{
    const baseline=snapshot(reviewed[i],s.source[i],project), now=snapshot(current[i],pins.current[i],project);
    // Compare all identity, file, role and application data. Ignore only routine sign-in timestamps and the healthy Beta admin heartbeat.
    const normalize=t=>Object.fromEntries(Object.keys(t).sort().filter(k=>k.startsWith('rp17_private.') ||
      k.startsWith('public.') || ['auth.users','auth.identities','auth.mfa_factors','storage.objects','storage.buckets'].includes(k))
      .map(k=>[k,t[k].map(row=>{
        if(project===beta && k==='rp17_private.beta_users' && row.role==='admin' && row.sync_state==='ok'){
          const {last_active,...rest}=row;
          return rest;
        }
        if(!['auth.users','auth.identities'].includes(k))return row;
        const {last_sign_in_at,updated_at,...rest}=row;return rest;
      }).sort((a,b)=>JSON.stringify(a)<JSON.stringify(b)?-1:1)]));
    ensure(equal(normalize(now),normalize(baseline)));
    ensure(now['auth.users'].length===(i?4:1) && bucket(now).length===(i?3:12));
    ensure(archives[i].size===bucket(now).length);
    return now;
  });
  const a=prod['auth.users'][0];
  const alias=one(src['auth.users'],x=>canonical(x.email)===canonical(a.email));
  const before=one(prod['rp17_private.workspaces'],x=>x.user_id===a.id);
  ensure(a.id===s.rows[0].id && before.revision===s.adminBefore.revision &&
    sha(JSON.stringify(before.snapshot))===s.adminBefore.hash && !src['rp17_private.beta_deletion'].length &&
    !src['rp17_private.document_cleanup'].length && new Set(s.rows.map(x=>x.id)).size===4);
  if(typeof s.protected==='object'){
    const referenced=new Set(Object.values(before.snapshot.files).map(x=>x.hash));
    const unlinked=bucket(prod).filter(x=>!referenced.has(x.name.split('/')[2]));
    ensure(unlinked.length===9 && unlinked.reduce((n,x)=>n+x.metadata.size,0)===s.protected.bytes);
  }
  const ids=s.rows.slice(1).map(r=>r.id);
  const blocked=ids[2];
  ensure(!ids.includes(alias.id));
  if('commitment' in pins || 'scope' in pins){
    ensure(hex.test(pins.scope) && !('accounts' in pins) && !('blocked' in pins) &&
      pins.commitment===sha(JSON.stringify(['RefPro-018-accounts',pins.scope,ids,blocked])));
  }else ensure(equal(ids,pins.accounts) && pins.blocked===blocked);
  const credentials=[],objects=[],seen=new Set();
  const rows=s.rows.map(({id,ws,files,batch,targetStatus},i)=>{
    ensure(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) &&
      targetStatus===(i===3?'blocked':'active') && sha(JSON.stringify({id,ws,files}))===batch);
    for(const f of files){
      ensure(hex.test(f.sha256) && f.path===id+'/v17/'+f.sha256 && !seen.has(f.path));
      seen.add(f.path);
      const old=bucket(prod).some(x=>x.name===f.path);
      const owner=old?id:i?id:alias.id, path=owner+'/v17/'+f.sha256;
      const item=one(bucket(old?prod:src),x=>x.name===path);
      const bytes=archives[old?0:1].get(path);
      ensure(item.owner_id===owner && item.owner===owner && item.metadata.size===f.size &&
        bytes instanceof Uint8Array && bytes.length===f.size && sha(bytes)===f.sha256);
      if(!old)ensure(Object.values(ws.files).some(x=>x.hash===f.sha256 && x.size===f.size));
      objects.push({...f,owner:id,existing:old,bytes,mime:item.metadata.mimetype});
    }
    const row={id,ws,files,targetStatus};
    if(!i)return row;
    const user=one(src['auth.users'],x=>x.id===id);
    const profile=one(src['public.rp_users'],x=>x.id===id);
    const conf=one(src['rp17_private.beta_users'],x=>x.id===id);
    ensure(user.email_confirmed_at && !user.deleted_at && !user.banned_until && !user.is_anonymous &&
      !user.is_sso_user && !user.email_change && /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(user.encrypted_password) &&
      one(src['auth.identities'],x=>x.user_id===id).provider==='email' &&
      !src['auth.mfa_factors'].some(x=>x.user_id===id) && profile.status===targetStatus &&
      canonical(profile.email)===canonical(user.email) && canonical(user.email)!==canonical(a.email) &&
      ['beta','referee'].includes(conf.role) && conf.sync_state==='ok' &&
      equal(ws,one(src['rp17_private.workspaces'],x=>x.user_id===id).snapshot));
    credentials.push({id,email:user.email,password_hash:user.encrypted_password,email_confirm:true});
    return {...row,email:user.email,display_name:profile.display_name,role:conf.role,permissions:conf.permissions,
      manual_limit:conf.manual_limit,manual_interval:conf.manual_interval,storage_mib:conf.storage_mib,
      library:src['rp17_private.library_access'].filter(r=>r.user_id===id).map(r=>r.association)};
  });
  ensure(new Set(credentials.map(x=>canonical(x.email))).size===3 &&
    seen.size===15 && objects.filter(x=>x.existing).length===12 && objects.filter(x=>x.owner===blocked).length===1);
  const incoming=objects.filter(f=>!f.existing);
  ensure(incoming.length===3 && incoming.filter(f=>f.owner===a.id).length===2 &&
    incoming.filter(f=>f.owner===blocked).length===1 &&
    objects.filter(f=>f.existing).every(f=>f.owner===a.id));
  // The server credential bypasses user policies. Enforce the same storage
  // ceilings on the complete post-import inventory before the first write.
  const target=one(prod['storage.buckets'],x=>x.id==='rp-documents');
  ensure(target.public===false && Number.isSafeInteger(target.file_size_limit) &&
    target.allowed_mime_types.includes('application/pdf') && incoming.every(f=>
      f.mime==='application/pdf' && f.size>0 && f.size<=target.file_size_limit));
  const size=items=>items.reduce((sum,x)=>sum+x.size,0);
  ensure(size(objects)<=750*1048576);
  for(const row of rows){
    const limit=row.storage_mib??25;
    ensure(Number.isInteger(limit) && limit>=0 && limit<=100 &&
      size(objects.filter(f=>f.owner===row.id))<=limit*1048576);
  }
  const batch=transferBatch(pins);
  const projection={rows,admin:a.id,revision:before.revision,previous:before.snapshot,batch};
  const reservations=ids.map(id=>({id,hold:id===blocked}));
  return {projection,reservations,credentials,objects};
}
