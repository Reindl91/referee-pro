// The trusted signer stays outside the development environment. Never pass it
// a generic request or a user's session. It must only issue scoped import grants.
import {ensure} from './prepare.mjs';
export function ownerAccess(sql,scripts,signer,batch){
  let expected,opened=false;
  return {
    async canBindExactPaths(paths){
      if(!signer || paths.length!==3 || new Set(paths).size!==3 ||
         !paths.every(p=>/^[0-9a-f-]{36}\/v17\/[0-9a-f]{64}$/.test(p)))return false;
      const [row]=await sql`select to_regrole('rp18_import') is null and
        (pg_has_role(current_user,(select relowner from pg_class where oid='storage.objects'::regclass),'USAGE')
          or coalesce((current_setting('supautils.policy_grants',true)::jsonb->current_user::text) ? 'storage.objects',false))
        and has_table_privilege(current_user,'storage.objects','INSERT WITH GRANT OPTION')
        and has_table_privilege(current_user,'storage.objects','SELECT WITH GRANT OPTION')
        and has_schema_privilege(current_user,'storage','USAGE WITH GRANT OPTION')
        and (select rolcreaterole from pg_roles where rolname=current_user) as ok`;
      if(!row?.ok || !signer.ready)return false;
      expected=new Set(paths); return true;
    },
    async obtainAll(){
      ensure(!opened && expected?.size===3);
      return signer.approvedFor([...expected]);
    },
    async forFile(owner,path){
      ensure(expected?.has(path) && path.startsWith(owner+'/v17/'));
      if(!opened){
        await sql.begin(async q=>{
          await q`select set_config('refpro.transfer_sha256',${batch},true), set_config('refpro.transfer_paths',${JSON.stringify([...expected])},true)`;
          await q.unsafe(scripts.ownerOpen);
        });
        opened=true;
      }
      expected.delete(path);
      return signer.issue({role:'rp18_import',sub:owner,rp18_path:path,seconds:60});
    },
    async closeAndVerify(){
      if(opened)await sql.begin(q=>q.unsafe(scripts.ownerClose));
      const [row]=await sql`select to_regrole('rp18_import') is null and
         not exists(select from pg_policies where schemaname='storage' and tablename='objects'
           and policyname in ('rp18_import_fence','rp18_import_read','rp18_import_insert')) as ok`;
      return row?.ok===true;
    }
  };
}
