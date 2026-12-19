// Isolated server module, deliberately not exposed by HTTP, npm or a workflow.
// Trusted host provides the scripts, direct PG client, freeze and approval verifier.
// Do not pass client-supplied SQL, pins, capabilities or callback implementations.
import {prepare,ensure,sha} from './prepare.mjs';
import {provider} from './provider.mjs';

export async function transfer(input,pins,host){
  try{
    const plan=prepare(input,pins);
    const {projection,reservations,credentials,objects}=plan;
    const {batch}=projection;
    const {sql,env}=host;
    ensure(typeof host.publish==='function');
    const service=provider(env,host.send);
    const current=async()=>ensure(await host.approvedAndFrozen(batch)===true);
    await current();
    ensure(await host.restoreAndFallbackConfirmed(batch)===true);
    const pending=objects.filter(f=>!f.existing);
    ensure(await host.storageSafe()===true);
    // Compare the destination with the independently approved, frozen original.
    await sql.begin('read only',async q=>{
      const [x]=await q`select exists(select from pg_stat_ssl where pid=pg_backend_pid()
        and ssl and version in ('TLSv1.2','TLSv1.3')) and
        exists(select from rp17_private.workspaces w join public.rp_users u on u.id=w.user_id
         where w.user_id=${projection.admin}::uuid and u.role='admin' and u.status='active'
         and w.revision=${projection.revision} and w.snapshot=${q.json(projection.previous)}) and
        not exists(select from auth.users where id=any(${credentials.map(c=>c.id)}::uuid[])
         or lower(email)=any(${credentials.map(c=>c.email.toLowerCase())}::text[])) and
        not exists(select from storage.objects where bucket_id='rp-documents'
         and name=any(${pending.map(x=>x.path)}::text[])) as ok`;
      ensure(x?.ok===true);
    });
    for(const f of objects.filter(f=>f.existing))await service.verify(f);
    await current();
    ensure(await host.storageSafe()===true);
    await sql.begin(async q=>{
      await q`select set_config('refpro.transfer_sha256',${batch},true),
        set_config('refpro.transfer_ids',${JSON.stringify(reservations)},true)`;
      await q.unsafe(host.scripts.reserve);
    });
    for(const c of credentials){
      await current();
      await service.reserve(c);
      const [check]=await sql`select exists(select from auth.users a join public.rp_users u using(id)
        where a.id=${c.id}::uuid and a.email_confirmed_at is not null and u.status='blocked' and
        u.role='referee' and encode(sha256(convert_to(a.encrypted_password,'UTF8')),'hex')=${sha(c.password_hash)}
        and exists(select from auth.identities where user_id=a.id and provider='email')) as ok`;
      ensure(check?.ok===true);
    }
    await current();
    await host.installFollowupSchemaAndPreservation(pins.protected);
    const gate=async()=>{
      const [x]=await sql`select public.rp18_preservation_ready() and
       (select count(*)=3 from public.rp_users u join rp17_private.transfer_018 t using(id)
         where u.status='blocked' and t.batch=${batch}) and
       exists(select from rp17_private.beta_settings where registration='closed' and not operator_ready) as ok`;
      ensure(x?.ok===true);
    };
    const upload=service.uploads(pending,projection.admin,reservations.find(r=>r.hold).id,async()=>{
      await gate();
      ensure(await host.storageSafe()===true);
      return host.approvedAndFrozen(batch);
    });
    const imported=[];
    for(const f of pending){
      const object_id=await upload(f);
      await service.verify(f);
      const [row]=await sql`select exists(select from storage.objects where bucket_id='rp-documents'
        and id=${object_id}::uuid and name=${f.path} and owner_id is null and owner is null
        and (metadata->>'size')::bigint=${f.size}) as ok`;
      ensure(row?.ok===true);
      imported.push({user_id:f.owner,object_id,hash:f.sha256,bytes:f.size});
    }
    ensure(await host.storageSafe()===true);
    await current();await gate();
    await sql.begin(async q=>{
      await q`select set_config('refpro.transfer_sha256',${batch},true),
        set_config('refpro.transfer_data',${JSON.stringify({...projection,imported})},true)`;
      await q.unsafe(host.scripts.finalize);
      await current();
      await host.publish(q);
      await current();
    });
    return {result:'import_verified_keep_site_closed'};
  }catch{
    // Independent Auth/Storage commits must be reconciled, never deleted or replayed blindly.
    return {result:'stop_keep_frozen_reconcile'};
  }
}
