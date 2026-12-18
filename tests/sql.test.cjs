const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');
const ids = {
  a: '00000000-0000-4000-8000-000000000001',
  b: '00000000-0000-4000-8000-000000000002',
  pending: '00000000-0000-4000-8000-000000000003',
  admin: '00000000-0000-4000-8000-000000000004'
};

const migration = fs.readFileSync(require.resolve('../supabase/migrations/202612090001_refpro_017.sql'), 'utf8');
const backup = fs.readFileSync(require.resolve('../supabase/backup_before_017.sql'), 'utf8');
const verify = fs.readFileSync(require.resolve('../supabase/verify_017.sql'), 'utf8');
const rollback = fs.readFileSync(require.resolve('../supabase/rollback_017.sql'), 'utf8');
const pilotInvitations = fs.readFileSync(require.resolve('../supabase/migrations/202612100003_refpro_beta_invitations.sql'), 'utf8');
const oldMimeTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const mimeTypes = [...oldMimeTypes, 'application/json', 'application/octet-stream',
  'image/gif', 'image/heic', 'image/heif', 'image/avif', 'image/bmp', 'image/tiff'];
const snapshot = async db => JSON.parse((await db.query(backup)).rows[0].refpro_backup);

async function setup(db, profiles = ids, bucketReady = true) {
  await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create schema storage;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, last_sign_in_at timestamptz, raw_user_meta_data jsonb);
      create type public.ref_role as enum('admin','referee');
      create type public.ref_status as enum('pending','active','blocked');
      create table public.rp_users(id uuid primary key references auth.users, email text, display_name text,
        role public.ref_role, status public.ref_status, created_at timestamptz not null default now());
      create table public.rp_records(user_id uuid, payload jsonb, deleted boolean, updated_at timestamptz);
      create table public.rp_content(payload jsonb, updated_at timestamptz);
      create table storage.buckets(id text primary key, public boolean not null, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects(bucket_id text, name text, metadata jsonb, created_at timestamptz not null default now(), primary key(bucket_id,name));
      create function storage.foldername(text) returns text[] language sql immutable as $$
        select (string_to_array($1, '/'))[1:array_length(string_to_array($1,'/'),1)-1]
      $$;
      insert into storage.buckets values ('other',false,null,null);
      grant usage on schema auth,storage to anon,authenticated;
      grant all on public.rp_users,public.rp_records,storage.objects to anon,authenticated;
      alter table storage.objects enable row level security;
      alter table public.rp_users enable row level security;
      alter table public.rp_records enable row level security;
      create policy fixture_users_open on public.rp_users for all to public using(true) with check (true);
      create policy fixture_legacy_open on storage.objects for all to public using(true) with check (true);
      create policy fixture_records_open on public.rp_records for all to public using(true) with check(true);
      create function public.rp_save_record(p_user uuid)
        returns void language sql security definer as $$
           insert into public.rp_records(user_id,payload) values (p_user,'{}')
        $$;
  `);
  for (const [label, id] of Object.entries(profiles)) {
    await db.query('insert into auth.users(id,email_confirmed_at) values ($1,now())', [id]);
    await db.query('insert into public.rp_users(id,email,role,status) values($1,$2,$3,$4)',
      [id, label + '@example.invalid', label === 'admin' ? 'admin' : 'referee', label === 'pending' ? 'pending' : 'active']);
  }
  await db.query("insert into storage.buckets values ('rp-documents',false,$1,$2)", [
    (bucketReady ? 50 : 10) * 1024 * 1024, bucketReady ? mimeTypes : oldMimeTypes
  ]);
}

test('revokes API execution of the optional DDL hook and preserves automatic RLS', async () => {
  const db = new PGlite();
  const sql = fs.readFileSync(require.resolve('../supabase/migrations/202612150001_refpro_ddl_hook_grants.sql'),'utf8');
  try {
    await setup(db,{});
    await db.exec(sql);
    await db.exec(`
      create function public.rls_auto_enable() returns event_trigger language plpgsql security definer set search_path='' as $$
      declare command record;
      begin
        for command in select * from pg_catalog.pg_event_trigger_ddl_commands() loop
          if command.schema_name='public' and command.object_type='table' then
            execute 'alter table ' || command.object_identity || ' enable row level security';
          end if;
        end loop;
      end;
      $$;
      grant execute on function public.rls_auto_enable() to anon,authenticated,service_role;
      create event trigger fixture_rls_enable on ddl_command_end when tag in ('CREATE TABLE')
        execute function public.rls_auto_enable();
    `);
    await db.exec(sql);
    await db.exec('create table public.rls_hook_probe(id integer)');
    const {rows:[result]} = await db.query(`select
      has_function_privilege('anon','public.rls_auto_enable()','execute') as anon,
      has_function_privilege('authenticated','public.rls_auto_enable()','execute') as authenticated,
      has_function_privilege('service_role','public.rls_auto_enable()','execute') as service_role,
      relrowsecurity from pg_class where oid='public.rls_hook_probe'::regclass`);
    assert.deepEqual(result,{anon:false,authenticated:false,service_role:false,relrowsecurity:true});
  } finally { await db.close(); }
});

test('applies the migration, isolates accounts and protects status and versioned writes', async () => {
  const db = new PGlite();
  try {
    await setup(db);
    await db.exec(migration);
    const act = async (id, role = 'authenticated') => {
      await db.exec('reset role; set role ' + role);
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id ?? '']);
    };
    const out = async (statement, args = []) => (await db.query('select ' + statement + ' as value', args)).rows[0].value;
    const a = {db: {profile: {name: 'Fiktiv A', iban: 'TEST'}, games: [], coaches: []}, files: {}};
    const b = {db: {profile: {name: 'Fiktiv B'}}, files: {}};
    const object = ids.a + '/v17/' + 'a'.repeat(64);
    await act(ids.a);
    assert.deepEqual(await out('rp17_push(0,$1)', [a]), {conflict: false, revision: 1});
    assert.deepEqual(await out('rp17_push(0,$1)', [b]), {conflict: true, revision: null});
    assert.deepEqual((await out('rp17_pull()')).snapshot, a);
    await db.query("insert into storage.objects values ('rp-documents',$1,'{\"size\":20}')", [object]);
    await assert.rejects(db.query("insert into storage.objects values ('rp-documents',$1,'{}')", [ids.b + '/v17/' + 'a'.repeat(64)]), {code: '42501'});
    await db.query("update storage.objects set metadata='{}' where name=$1", [object]);
    assert.deepEqual((await db.query('select metadata from storage.objects where name=$1', [object])).rows[0].metadata, {size: 20});
    assert.equal((await db.query('delete from storage.objects where name=$1 returning name', [object])).rows.length, 0);
    await assert.rejects(out('rp17_admin_users()'), {code: '42501'});
    assert.equal((await db.query("update public.rp_users set role='admin' where id=$1 returning id", [ids.a])).rows.length, 0);
    assert.equal((await db.query("delete from public.rp_users where id=$1 returning id", [ids.a])).rows.length, 0);
    await assert.rejects(db.exec('truncate public.rp_users cascade'), {code: '42501'});
    await assert.rejects(db.exec('truncate public.rp_records'), {code: '42501'});
    await assert.rejects(out('rp_save_record($1)', [ids.b]), {code: '42501'});
    await out('rp_save_record($1)', [ids.a]);
    await act(ids.b);
    assert.equal((await out('rp17_pull()')).revision, 0);
    assert.equal((await db.query('select * from storage.objects where name=$1', [object])).rows.length, 0);
    assert.equal((await db.query('select * from public.rp_records')).rows.length, 0);
    assert.deepEqual(await out('rp17_push(0,$1)', [b]), {conflict: false, revision: 1});
    await act(ids.pending);
    assert.equal((await out('rp17_profile()')).status, 'pending');
    await assert.rejects(db.query("insert into storage.objects values ('rp-documents',$1,'{}')",
      [ids.pending + '/v17/' + 'a'.repeat(64)]), {code:'42501'});
    await assert.rejects(out('rp17_pull()'), {code: '42501'});
    await assert.rejects(out('rp17_get_content()'), {code: '42501'});
    await act(ids.admin);
    assert.equal((await out('rp17_admin_users()')).length, 4);
    assert.equal((await out('rp17_admin_status()')).bytes, 20);
    assert.equal((await out('rp17_pull()')).snapshot, null);
    assert.equal((await db.query('select * from storage.objects where name=$1', [object])).rows.length, 0);
    assert.equal(await out('rp17_admin_set_status($1,$2)', [ids.pending, 'active']), true);
    assert.equal(await out('rp17_admin_set_status($1,$2)', [ids.a, 'blocked']), true);
    await assert.rejects(out('rp17_admin_set_status($1,$2)', [ids.admin, 'blocked']), {code: '22023'});
    const content = {schema: 'rp-content-15', version: 'test', rules: [], fees: [], venues: [], leagues: [], messages: [], results: []};
    assert.deepEqual(await out('rp17_publish(0,$1)', [content]), {conflict: false, revision: 1});
    assert.deepEqual(await out('rp17_publish(0,$1)', [content]), {conflict: true, revision: null});
    await act(ids.a);
    assert.equal((await out('rp17_profile()')).status, 'blocked');
    await assert.rejects(out('rp17_pull()'), {code: '42501'});
    await assert.rejects(out('rp17_push(1,$1)', [a]), {code: '42501'});
    await assert.rejects(out('rp17_get_content()'), {code: '42501'});
    assert.equal((await db.query('select * from storage.objects where name=$1', [object])).rows.length, 0);
    await act(ids.b);
    assert.deepEqual((await out('rp17_get_content()')).value, content);
    await assert.rejects(out('rp17_publish(1,$1)', [content]), {code: '42501'});
    await act(null, 'anon');
    assert.equal((await db.query('select * from storage.objects')).rows.length, 0);
    await assert.rejects(out('rp17_profile()'), {code: '42501'});
    assert.equal((await db.query('select * from public.rp_users')).rows.length, 0);
    assert.equal((await db.query('select * from public.rp_records')).rows.length, 0);
    await assert.rejects(out('rp_save_record($1)', [ids.a]), {code: '42501'});
    await db.exec('reset role');
    await assert.rejects(db.exec(rollback), /bereits 0.17-Datensätze/);
    await db.exec('rollback');
    assert.equal((await db.query('select count(*)::int as n from rp17_private.workspaces')).rows[0].n, 2);
    assert.equal((await db.query('select count(*)::int as n from rp17_private.content')).rows[0].n, 1);
    assert.equal((await db.query("select count(*)::int as n from storage.objects where bucket_id='rp-documents'")).rows[0].n, 1);
  } finally { await db.close(); }
});

test('exports the baseline and returns to it after an empty rollout and rollback', async () => {
  const db = new PGlite();
  try {
    await setup(db, {admin: ids.admin}, false);
    const before = await snapshot(db);
    assert.equal(before.rp17_schema_exists, false);
    assert.deepEqual(before.row_counts, {users: 1, active_admins: 1, records: 0, content: 0, documents: 0});
    assert.equal(before.bucket.file_size_limit, 10485760);
    assert.equal(before.legacy_rpc.length, 1);

    // Old bucket settings fail atomically without creating app objects.
    await assert.rejects(db.exec(migration), /Storage Dashboard/);
    await db.exec('rollback');
    assert.equal((await snapshot(db)).rp17_schema_exists, false);

    // In production these two bucket updates are performed in the Dashboard.
    await db.query("update storage.buckets set file_size_limit=$1,allowed_mime_types=$2 where id='rp-documents'", [52428800, mimeTypes]);
    await db.exec(migration);
    const after = (await db.query(verify)).rows;
    assert.equal(after.filter(row => row.status === 'OK').length, 9);
    assert.deepEqual(after.filter(row => row.status === 'INFO').map(row => row.ergebnis), ['0', '0', '0', '0', '0']);
    assert.equal(after[0].ergebnis, '1');

    // An orphaned pending upload must protect rollback, too.
    const orphan = ids.admin + '/v17/' + 'b'.repeat(64);
    await db.query("insert into storage.objects values ('rp-documents',$1,'{}')", [orphan]);
    await assert.rejects(db.exec(rollback), /bereits 0.17-Datensätze/);
    await db.exec('rollback');
    assert.equal((await db.query('select count(*)::int as n from storage.objects')).rows[0].n, 1);
    await db.query('delete from storage.objects where name=$1', [orphan]);
    await db.exec(rollback);
    await db.query("update storage.buckets set file_size_limit=$1,allowed_mime_types=$2 where id='rp-documents'",
      [before.bucket.file_size_limit, before.bucket.allowed_mime_types]);
    const rolledBack = await snapshot(db);
    delete before.captured_at_utc;
    delete rolledBack.captured_at_utc;
    assert.deepEqual(rolledBack, before);
  } finally { await db.close(); }
});

test('beta keeps admission closed by default, enforces invitations and consent, isolates feedback and protects roles', async () => {
  const db = new PGlite();
  const beta = fs.readFileSync(require.resolve('../supabase/migrations/202612100002_refpro_beta.sql'),'utf8');
  const invited = '00000000-0000-4000-8000-000000000033';
  const publicId = '00000000-0000-4000-8000-000000000034';
  const legal = {imprint:'Fiktives Impressum',privacy:'Fiktiver Datenschutzhinweis',contact:'Fiktiver Kontakt',beta:'Fiktive Beta-Hinweise'};
  try {
    await setup(db);
    await db.exec(migration);
    await db.exec(beta);
    const act = async (id,role='authenticated') => {
      await db.exec('reset role' + (role ? ';set role '+role : ''));
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id ?? '']);
    };
    const call=(query,args=[])=>db.query('select '+query+' as result', args).then(result=>result.rows[0].result);
    assert.equal((await call('rp17_beta_public()')).registration,'closed');
    await assert.rejects(db.query('insert into auth.users(id,email) values($1,$2)',[invited,'test@example.invalid']),{code:'42501'});
    await act(ids.admin);
    assert.equal((await call('rp17_profile()')).role,'admin');
    await assert.rejects(call('rp17_beta_settings($1,$2,8)',['public',legal]),{code:'22023'});
    await act(null,null);
    await db.exec("update rp17_private.beta_settings set operator_ready=true");
    await act(ids.admin);
    await call('rp17_beta_settings($1,$2,8)',['invite',legal]);
    const token=await call('rp17_beta_invite($1)',['test@example.invalid']);
    assert.equal(token.length,64);
    await act(null,null);
    await assert.rejects(db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',[invited,'wrong@example.invalid',{refpro_invite:token}]),/ungültig/);
    await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',[invited,'test@example.invalid',{refpro_invite:token}]);
    assert.deepEqual((await db.query('select raw_user_meta_data from auth.users where id=$1',[invited])).rows[0].raw_user_meta_data,{});
    await assert.rejects(db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',[publicId,'test@example.invalid',{refpro_invite:token}]),/ungültig/);
    await act(invited);
    assert.equal((await call('rp17_profile()')).status,'pending');
    assert.equal((await call('rp17_profile()')).role,'referee');
    await act(null,null);
    await db.query('update auth.users set email_confirmed_at=now() where id=$1',[invited]);
    await act(invited);
    assert.equal((await call('rp17_profile()')).status,'active');
    assert.equal((await call('rp17_profile()')).manualLimit,2);
    await assert.rejects(call("rp17_beta_user($1,'admin','active','{}',null,null)",[ids.b]),{code:'42501'});
    await assert.rejects(call('rp17_beta_overview()'),{code:'42501'});
    const ticket=await call("rp17_beta_feedback_send('club','Fiktive Meldung',$1,null)",[{version:'0.17-beta.1'}]);
    assert.equal((await call('rp17_beta_feedback_list()'))[0].id,ticket);
    await assert.rejects(call('rp17_beta_feedback_list(true)'),{code:'42501'});
    await act(ids.b);
    assert.deepEqual(await call('rp17_beta_feedback_list()'),[]);
    await assert.rejects(call('rp17_beta_deletion($1)',[ids.admin]),{code:'42501'});
    await act(ids.admin);
    await call("rp17_beta_user($1,'beta','active',$2,4,120)",[invited,{coaching:false,excelImport:false}]);
    await call("rp17_beta_feedback_triage($1,'fixed','Prüfung abgeschlossen')",[ticket]);
    assert.equal((await call('rp17_beta_overview()')).accounts.active,4);
    await assert.rejects(call("rp17_beta_user($1,'referee','blocked','{}',null,null)",[ids.admin]),{code:'22023'});
    await act(invited);
    const own=await call('rp17_profile()');
    assert.equal(own.role,'beta');
    assert.equal(own.manualLimit,4);
    assert.equal(own.permissions.excelImport,false);
    await assert.rejects(call('rp17_push(0,$1)',[{db:{coaches:[{id:'forbidden'}]},files:{}}]),{code:'42501'});
    await assert.rejects(call('rp17_push(0,$1)',[{db:{games:[{id:'forbidden',historyImport17:'batch'}]},files:{}}]),{code:'42501'});
    assert.deepEqual(await call('rp17_push(0,$1)',[{db:{games:[{id:'allowed'}]},files:{}}]),{conflict:false,revision:1});
    await call('rp17_beta_activity($1,$2)',['0.17-beta.1','error']);
    assert.equal((await call('rp17_beta_feedback_list()'))[0].reply,'Prüfung abgeschlossen');
    await call('rp17_beta_deletion()');
    await act(ids.admin);
    assert.equal((await call('rp17_beta_overview()')).deletions,1);
    assert.ok((await call('rp17_admin_users()')).every(row=>!('snapshot' in row) && !('iban' in row)));
    await call('rp17_beta_storage_cap($1,1)',[invited]);
    await act(invited);
    const object=invited+'/v17/'+'a'.repeat(64);
    const cross=ids.a+'/v17/'+'a'.repeat(64);
    await assert.rejects(db.query("insert into storage.objects values ('rp-documents',$1,$2)",[cross,{size:123}]),{code:'42501'});
    await assert.rejects(db.query("insert into storage.objects values ('rp-documents',$1,$2)",[object,{size:2*1048576}]),{code:'42501'});
    await db.query("insert into storage.objects values ('rp-documents',$1,$2)",[object,{size:100}]);
    await assert.rejects(call('rp17_beta_deletion_files($1)',[invited]),{code:'42501'});
    await act(ids.admin);
    await assert.rejects(call('rp17_beta_prepare_deletion($1)',[ids.admin]),{code:'42501'});
    await call('rp17_beta_prepare_deletion($1)',[invited]);
    await act(invited);
    await assert.rejects(call('rp17_pull()'),{code:'42501'});
    await act(null,'service_role');
    assert.deepEqual(await call('rp17_beta_deletion_files($1)',[invited]),[object]);
    assert.equal(await call('rp17_beta_finish_deletion($1)',[invited]),false);
    await act(null,null);
    await db.query('delete from storage.objects where name=$1',[object]); // Fixture for the privileged Storage API.
    await act(null,'service_role');
    assert.equal(await call('rp17_beta_finish_deletion($1)',[invited]),true);
    await act(ids.admin);
    assert.ok(!(await call('rp17_admin_users()')).some(row=>row.id===invited));
    assert.equal((await call('rp17_profile()')).role,'admin');
  } finally { await db.close(); }
});

test('reserves two pilot seats across days and requires both verification and admin approval', async () => {
  const db=new PGlite();
  const legal={imprint:'Fiktives Impressum',privacy:'Fiktiver Datenschutzhinweis',contact:'Fiktiver Kontakt',beta:'Fiktive Beta-Hinweise'};
  const first='00000000-0000-4000-8000-000000000057';
  const second='00000000-0000-4000-8000-000000000058';
  const rejected='00000000-0000-4000-8000-000000000059';
  const a='pilot1@example.invalid', b='pilot2@example.invalid', c='pilot3@example.invalid';
  const act=async id=>{
    await db.exec(id ? 'reset role; set role authenticated' : 'reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id || '']);
  };
  const rpc=(sql,args=[])=>db.query(`select ${sql} as value`,args).then(result=>result.rows[0].value);
  const signup=(id,email,token)=>db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',[id,email,{refpro_invite:token}]);
  const invite=email=>rpc('rp17_beta_invite($1)',[email]);
  const invites=()=>rpc('rp17_beta_invites()');
  try {
    await setup(db);
    await db.exec(migration);
    const backup=await db.query(fs.readFileSync(require.resolve('../supabase/backup_beta_baseline.sql'),'utf8'));
    assert.equal(JSON.parse(backup.rows[0].refpro_beta_baseline).counts.users,4);
    await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/202612100002_refpro_beta.sql'),'utf8'));
    await db.exec(pilotInvitations);
    await act(ids.admin);
    assert.deepEqual(await invites(),{limit:2,admitted:0,pending:[]});
    await assert.rejects(invite(a),/zuerst die Registrierung/);
    await assert.rejects(rpc("rp17_beta_pilot_settings('invite',$1,20,2)",[legal]),{code:'22023'});
    await act();
    await db.exec('update rp17_private.beta_settings set operator_ready=true');
    await act(ids.admin);
    await rpc("rp17_beta_pilot_settings('invite',$1,20,2)",[legal]);
    const token1=await invite(a);
    const revoked=await invite(b);
    await assert.rejects(invite(a.toUpperCase()),/bereits eine Einladung/);
    await assert.rejects(invite(c),/belegt oder reserviert/);
    const pending=(await invites()).pending;
    assert.ok(pending.every(row=>!('token' in row) && !('token_hash' in row)));
    await act(ids.a);
    await assert.rejects(invites(),{code:'42501'});
    await assert.rejects(rpc('rp17_beta_revoke_invite($1)',[pending[0].id]),{code:'42501'});
    await act(ids.admin);
    assert.equal(await rpc('rp17_beta_revoke_invite($1)',[pending.find(row=>row.email===b).id]),true);
    const expired=await invite(c);
    await act();
    await db.exec("update rp17_private.beta_invites set expires=now()-interval '1 second' where email='pilot3@example.invalid'");
    await assert.rejects(signup(rejected,b,revoked),/ungültig/);
    await assert.rejects(signup(rejected,c,expired),/ungültig/);
    await assert.rejects(signup(rejected,b,token1),/ungültig/);
    await signup(first,a.toUpperCase(),token1);
    await assert.rejects(signup(rejected,a,token1),/ungültig/);
    await db.exec("update rp17_private.beta_admissions set registered_at=now()-interval '1 day'");
    await act(ids.admin);
    assert.equal((await invites()).admitted,1);
    await assert.rejects(rpc("rp17_beta_user($1,'beta','active','{}',null,null)",[first]),{code:'22023'});
    const token2=await invite(b);
    await assert.rejects(invite(c),/belegt oder reserviert/);
    await act();
    await signup(second,b,token2);
    await db.query('update auth.users set email_confirmed_at=now() where id=$1',[first]);
    await act(first);
    const pendingProfile=await rpc('rp17_profile()');
    assert.equal(pendingProfile.role,'beta');
    assert.equal(pendingProfile.status,'pending');
    assert.equal(pendingProfile.manualLimit,6);
    assert.equal(pendingProfile.manualInterval,90);
    await assert.rejects(rpc('rp17_pull()'),{code:'42501'});
    await act(ids.admin);
    await rpc("rp17_beta_user($1,'beta','active','{}',null,null)",[first]);
    await assert.rejects(invite(c),/belegt oder reserviert/);
    await rpc("rp17_beta_pilot_settings('invite',$1,20,3)",[legal]);
    assert.equal((await invite(c)).length,64);
    await act(first);
    assert.equal((await rpc('rp17_profile()')).status,'active');
    await assert.rejects(rpc('rp17_beta_overview()'),{code:'42501'});
  } finally { await db.close(); }
});

test('rolls back an unused beta layer without changing the existing users or permissions', async () => {
  const db=new PGlite();
  try {
    await setup(db);
    await db.exec(migration);
    await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/202612100002_refpro_beta.sql'),'utf8'));
    await db.exec(pilotInvitations);
    const checks=await db.query(fs.readFileSync(require.resolve('../supabase/verify_beta.sql'),'utf8'));
    assert.equal(checks.rows.find(row=>row.check_name==='Beta-Konfiguration').detail.registration,'closed');
    assert.equal(checks.rows.find(row=>row.check_name==='Beta-Konfiguration').detail.invite_limit,2);
    await db.exec(fs.readFileSync(require.resolve('../supabase/rollback_beta_unused.sql'),'utf8'));
    assert.equal((await db.query('select count(*)::int as n from public.rp_users')).rows[0].n,4);
    assert.equal((await db.query("select to_regclass('rp17_private.beta_settings') as relation")).rows[0].relation,null);
    assert.equal((await db.query("select count(*)::int as n from pg_policy where polname='rp17_doc_owner_guard'")).rows[0].n,1);
  } finally { await db.close(); }
});

test('records release candidate activity without exposing another account or changing previous workspace data', async () => {
  const db = new PGlite();
  try {
    await setup(db);
    await db.exec(migration);
    await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/202612100002_refpro_beta.sql'),'utf8'));
    await db.exec(pilotInvitations);
    await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/202612110001_refpro_018_activity.sql'),'utf8'));
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[ids.a]);
    await db.query("select public.rp17_beta_activity('0.18.0-rc.1','ok')");
    await assert.rejects(db.query('select public.rp17_beta_overview()'),{code:'42501'});
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[ids.admin]);
    const [{overview}] = (await db.query('select public.rp17_beta_overview() as overview')).rows;
    assert.ok(overview.lastSyncAt);
    await db.exec('reset role');
    await db.exec(fs.readFileSync(require.resolve('../supabase/rollback/202612110001_refpro_018_activity.sql'),'utf8'));
    const [{last_version}] = (await db.query('select last_version from rp17_private.beta_users where id=$1',[ids.a])).rows;
    assert.equal(last_version,'0.18.0-rc.1');
  } finally { await db.close(); }
});

test('privacy release locks cleanup to Storage and keeps shared attachments until the last reference', async () => {
  const db = new PGlite();
  try {
    await setup(db);
    await db.exec(migration);
    await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/202612100002_refpro_beta.sql'), 'utf8'));
    await db.exec(pilotInvitations);
    await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/202612110001_refpro_018_activity.sql'), 'utf8'));
    await db.exec(`
      create function public.rls_auto_enable() returns event_trigger language plpgsql security definer as $body$
      begin
        if to_regclass('public.fixture_ddl') is not null then
          alter table public.fixture_ddl enable row level security;
        end if;
      end $body$;
      create event trigger fixture_rls on ddl_command_end when tag in ('CREATE TABLE')
        execute function public.rls_auto_enable();
      grant execute on function public.rls_auto_enable() to anon,authenticated,service_role;
      update rp17_private.beta_settings set registration='invite',operator_ready=true;
    `);
    await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/20261211083134_privacy_release.sql'), 'utf8'));
    const act = async (id, role = 'authenticated') => {
      await db.exec('reset role; set role ' + role);
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id ?? '']);
    };
    const call = async (sql, args=[]) => (await db.query('select ' + sql + ' as value', args)).rows[0].value;
    for (const role of ['anon','authenticated','service_role']) {
      assert.equal(await call("has_function_privilege($1,'public.rls_auto_enable()','EXECUTE')", [role]), false);
    }
    await db.exec('create table public.fixture_ddl(id integer)');
    assert.equal(await call("(select relrowsecurity from pg_class where oid='public.fixture_ddl'::regclass)"),true);
    await act(null,'anon');
    assert.equal((await call('rp17_beta_public()')).registration,'closed');
    await act(ids.admin);
    await assert.rejects(call('rp17_beta_invite($1)',['invite@example.invalid']),/Registrierung/);
    const legal = {privacy:'Fiktiver Datenschutzhinweis',imprint:'Fiktives Impressum',contact:'Fiktiver Kontakt',beta:'Fiktive Beta-Hinweise'};
    await call('rp17_beta_settings($1,$2,20)',['invite',legal]);
    assert.match(await call('rp17_beta_invite($1)',['invite@example.invalid']),/^[a-f0-9]{64}$/);
    await act(null,'anon');
    assert.deepEqual(await call('rp17_beta_public()'), {registration:'invite',legal});

    const descriptor = {hash:'a'.repeat(64),type:'application/pdf',size:10,format:'blob'};
    const path = id => id + '/v17/' + descriptor.hash;
    const push = (revision, files) => call('rp17_push($1,$2)', [revision,{db:{},files}]);
    const upload = name => db.query("insert into storage.objects(bucket_id,name,metadata) values ('rp-documents',$1,jsonb_build_object('size',10))",[name]);
    await act(ids.a);
    await assert.rejects(upload(path(ids.b)),{code:'42501'});
    await assert.rejects(push(0, {first:descriptor}),{code:'55000'});
    await upload(path(ids.a));
    assert.deepEqual(await push(0,{first:descriptor,second:descriptor}),{conflict:false,revision:1});
    await push(1,{second:descriptor});
    await assert.rejects(call('rp17_document_cleanup_claim($1)',[ids.a]),{code:'42501'});
    await assert.rejects(call('rp17_admin_users()'),{code:'42501'});
    assert.equal((await db.query("delete from storage.objects where name=$1 returning name",[path(ids.a)])).rows.length,0);
    await act(ids.admin);
    await assert.rejects(call('rp17_document_cleanup_claim($1)',[ids.a]),{code:'42501'});
    assert.equal((await call('rp17_admin_users()')).length,4);
    await act(null,'service_role');
    const claim = (owner = null) => call('rp17_document_cleanup_claim($1)',[owner]);
    assert.deepEqual((await claim(ids.a)).paths,[]);
    await act(ids.b);
    await upload(path(ids.b));
    await push(0,{keep:descriptor});
    await act(ids.a);
    await push(2,{});
    // A restore before the claim removes the candidate from cleanup.
    await push(3,{restored:descriptor});
    await act(null,'service_role');
    assert.deepEqual((await claim(ids.a)).paths,[]);
    await act(ids.a);
    await push(4,{});
    await act(null,'service_role');
    assert.deepEqual((await claim(ids.b)).paths,[]);
    const batch = await claim(ids.a);
    assert.deepEqual(batch.paths,[path(ids.a)]);
    assert.equal(await call('rp17_document_cleanup_confirm($1)',[batch.lease]),0);
    await act(ids.a);
    await assert.rejects(push(5,{restored:descriptor}),{code:'55000'});
    await assert.rejects(upload(path(ids.a)),{code:'42501'});
    await db.exec('reset role');
    await db.query('delete from storage.objects where name=$1',[path(ids.a)]); // Stand-in for confirmed Storage API delete.
    await act(null,'service_role');
    assert.equal(await call('rp17_document_cleanup_confirm($1)',[batch.lease]),1);
    await act(ids.a);
    await upload(path(ids.a));
    assert.equal((await push(5,{restored:descriptor})).revision,6);

    const orphan = ids.a+'/v17/'+'c'.repeat(64);
    await upload(orphan);
    await act(null,'service_role');
    assert.deepEqual((await claim()).paths,[]);
    await db.exec('reset role');
    await db.query("update storage.objects set created_at=now()-interval '25 hours' where name=$1",[orphan]);
    await act(null,'service_role');
    assert.deepEqual((await claim()).paths,[orphan]);
    await act(ids.b);
    assert.equal((await call('rp17_pull()')).snapshot.files.keep.hash,descriptor.hash);
  } finally { await db.close(); }
});

test('closed beta reserves two external places and expires only eligible retention records', async () => {
  const db = new PGlite();
  try {
    await setup(db);
    for (const migrationName of ['202612090001_refpro_017','202612100002_refpro_beta','202612100003_refpro_beta_invitations',
      '202612110001_refpro_018_activity','20261211083134_privacy_release','20261211085904_closed_beta_retention']) {
      await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/' + migrationName + '.sql'), 'utf8'));
    }
    const act = async (id, role = 'authenticated') => {
      await db.exec('reset role; set role ' + role);
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id ?? '']);
    };
    const call = async (sql, args=[]) => (await db.query('select ' + sql + ' as value', args)).rows[0].value;
    const legal = {privacy:'Fiktiver Hinweis',imprint:'Fiktives Impressum',contact:'Fiktiver Kontakt',beta:'Fiktive Beta-Hinweise'};
    await db.exec(`
      update rp17_private.beta_settings set operator_ready=true;
      insert into rp17_private.beta_admissions(id,mode) values ('${ids.admin}','invite');
      update auth.users set email='admin@example.com' where id='${ids.admin}';
    `);
    await act(ids.admin);
    await assert.rejects(call('rp17_beta_settings($1,$2,20)',['public',legal]),{code:'22023'});
    await call('rp17_beta_settings($1,$2,20)',['invite',legal]);
    const invites = () => call('rp17_beta_invites()');
    assert.equal((await invites()).admitted,0);
    const first = await call('rp17_beta_invite($1)',['pilot-one@example.com']);
    await call('rp17_beta_invite($1)',['pilot-two@example.com']);
    await call('rp17_beta_invite($1)',['synthetic@example.invalid']);
    assert.equal((await invites()).reserved,2);
    await assert.rejects(call('rp17_beta_invite($1)',['pilot-three@example.com']),/Pilotplätze/);
    await assert.rejects(call('rp17_beta_apply_retention()'),{code:'42501'});
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub','',false)");
    const addUser = (id,email,key) => db.query(
      "insert into auth.users(id,email,raw_user_meta_data) values($1,$2,jsonb_build_object('refpro_invite',$3::text))",
      [id,email,key]);
    const pilot = '00000000-0000-4000-8000-000000000075';
    await assert.rejects(addUser(pilot,'foreign@example.com',first),/Einladung/);
    await assert.rejects(addUser(pilot,'pilot-one@example.com','a'.repeat(64)),/Einladung/);
    await addUser(pilot,'pilot-one@example.com',first);
    assert.equal((await db.query('select status from public.rp_users where id=$1',[pilot])).rows[0].status,'pending');

    // All retention fixtures are synthetic and local to this isolated database.
    await db.exec(`
      update rp17_private.beta_invites set expires=now()-interval '31 days' where email='synthetic@example.invalid';
      update rp17_private.beta_invites set redeemed=now()-interval '31 days' where email='pilot-one@example.com';
      insert into rp17_private.beta_feedback(user_id,category,message,state,closed_at)
        values ('${ids.a}','error','Terminal synthetic fixture','closed',now()-interval '91 days'),
               ('${ids.a}','error','Current synthetic fixture','fixed',now()-interval '89 days'),
               ('${ids.a}','error','Open synthetic fixture','new',null);
      insert into rp17_private.beta_audit(action,created_at) values ('synthetic old',now()-interval '91 days');
    `);
    await act(null,'service_role');
    assert.deepEqual(await call('rp17_beta_apply_retention()'),{invitations:2,feedback:1,audit:1});
    await act(ids.admin);
    assert.equal((await invites()).admitted,1);
    assert.equal((await invites()).reserved,1);
    assert.equal((await call('rp17_beta_feedback_list(true)')).length,2);
  } finally { await db.close(); }
});

test('protects unpublished library contacts and files and lets only the assigned association retrieve a published document', async () => {
  const db = new PGlite();
  try {
    await setup(db);
    for (const name of ['202612090001_refpro_017','202612140001_refpro_library'])
      await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/'+name+'.sql'),'utf8'));
    const act = async (id, role='authenticated') => {
      await db.exec('reset role; set role '+role);
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
    };
    const call=async (statement,params=[]) => (await db.query('select '+statement+' as value',params)).rows[0].value;
    const pdf=Buffer.from('%PDF-1.4\nFixture').toString('base64');
    await act(ids.a);
    await call('rp17_push(0,$1)',[{db:{profile:{association:'DEB'}},files:{}}]);
    await assert.rejects(call('rp17_library_save(null,$1,$2)',[{title:'File',kind:'document',scope:'DEB',published:true},pdf]),{code:'42501'});
    await act(ids.admin);
    const hidden=await call('rp17_library_save(null,$1,null)',[{title:'Testkontakt',kind:'contact',scope:'DEB',published:false}]);
    const file=await call('rp17_library_save(null,$1,$2)',[{title:'PDF',kind:'document',scope:'DEB',published:true},pdf]);
    await assert.rejects(call('rp17_library_save(null,$1,$2)',[{title:'Fake',kind:'document',scope:'DEB',published:true},'YWJj']),{code:'22023'});
    const replacement=Buffer.from('%PDF-1.4\nReplaced').toString('base64');
    await call('rp17_library_save($1,$2,$3)',[file,{title:'PDF',kind:'document',scope:'DEB',published:true},replacement]);
    assert.equal((await call('rp17_library_list()')).length,2);
    await act(ids.a);
    assert.deepEqual(await call('rp17_library_list()'),[]);
    await assert.rejects(call('rp17_library_access_set($1,$2,true)',[ids.a,'DEB']),{code:'42501'});
    await act(ids.admin);
    await call('rp17_library_access_set($1,$2,true)',[ids.a,'DEB']);
    await act(ids.a);
    assert.deepEqual((await call('rp17_library_list()')).map(row=>row.id),[file]);
    assert.equal(await call('rp17_library_download($1)',[file]),replacement);
    assert.equal(await call('rp17_library_download($1)',[hidden]),null);
    await act(ids.b);
    assert.deepEqual(await call('rp17_library_list()'),[]);
    assert.equal(await call('rp17_library_download($1)',[file]),null);
    await act(ids.pending);
    await assert.rejects(call('rp17_library_list()'),{code:'42501'});
    await act(ids.admin);
    await call('rp17_library_remove($1)',[hidden]);
    assert.equal((await call('rp17_library_list()')).length,1);
  } finally { await db.close(); }
});

test('enqueues approval mail only on pending registration and claims confirmed users exactly once', async () => {
  const db = new PGlite();
  try {
    await setup(db);
    await db.exec("create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;");
    for (const name of ['202612090001_refpro_017','202612140002_refpro_approval_mail'])
      await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/'+name+'.sql'),'utf8'));
    const pilot='00000000-0000-4000-8000-000000000022';
    await db.query('insert into auth.users(id,email) values($1,$2)',[pilot,'pilot@example.invalid']);
    await db.query("insert into public.rp_users(id,email,role,status) values($1,'pilot@example.invalid','referee','pending')",[pilot]);
    await db.exec("set role authenticated; select set_config('request.jwt.claim.role','authenticated',false);");
    await assert.rejects(db.query('select * from rp17_approval_mail_claim()'),{code:'42501'});
    await db.exec("reset role; set role service_role; select set_config('request.jwt.claim.role','service_role',false);");
    const claim=async()=>(await db.query('select * from rp17_approval_mail_claim()')).rows;
    assert.deepEqual(await claim(),[]);
    await db.exec('reset role');
    await db.query('update auth.users set email_confirmed_at=now() where id=$1',[pilot]);
    await db.exec('set role service_role');
    const claimed=await claim();
    assert.equal(claimed[0].id,pilot);
    assert.equal(claimed[0].attempt,1);
    assert.deepEqual(await claim(),[]);
    await db.query("select rp17_approval_mail_finish($1,1,'retry')",[pilot]);
    assert.deepEqual(await claim(),[]);
    await db.exec('reset role');
    await db.query("update rp17_private.approval_mail set next_attempt=now() where user_id=$1",[pilot]);
    await db.exec('set role service_role');
    assert.equal((await claim())[0].attempt,2);
    await db.query("select rp17_approval_mail_finish($1,2,'accepted')",[pilot]);
    assert.deepEqual(await claim(),[]);
  } finally { await db.close(); }
});

test('rehearses manual public registration on the full isolated release schema without opening signup on installation', async () => {
  const db=new PGlite();
  const person='00000000-0000-4000-8000-000000000075';
  const next='00000000-0000-4000-8000-000000000076';
  const legal={imprint:'Fiktives Impressum',privacy:'Fiktiver Datenschutzhinweis',contact:'Fiktiver Betrieb',beta:'Fiktive Nutzungshinweise'};
  const load=(path)=>fs.readFileSync(require.resolve(path),'utf8');
  const role=async(name,uid='')=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false)",[uid,name]);if(name)await db.exec('set role '+name);};
  const query=(command,args=[])=>db.query(command,args);
  const enroll=(id)=>query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',[id,'fixture-'+id.slice(-2)+'@example.invalid',{}]);
  const activate=()=>query("select rp17_beta_user($1,'referee','active','{}',null,null)",[person]);
  const disclosure=async()=>(await query('select rp17_beta_public() as result')).rows[0].result;
  try {
    await setup(db);
    await db.exec("create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;");
    for (const file of fs.readdirSync(require('node:path').resolve(__dirname,'../supabase/migrations')).filter(name=>name.endsWith('.sql')).sort())
      await db.exec(load('../supabase/migrations/'+file));
    await db.exec(load('../supabase/release/018-public-manual.sql'));
    assert.equal((await disclosure()).registration,'closed');
    await assert.rejects(enroll(person),/geschlossen/);
    await role('authenticated',ids.admin);
    await assert.rejects(query("select rp17_beta_settings('manual',$1,1)",[legal]),/Freigabe/);
    await role('');
    await db.exec('update rp17_private.beta_settings set operator_ready=true');
    await role('authenticated',ids.admin);
    await query("select rp17_beta_settings('manual',$1,1)",[legal]);
    await role('anon');
    assert.equal((await disclosure()).registration,'manual');
    await assert.rejects(query("select rp17_beta_settings('closed',$1,1)",[legal]),{code:'42501'});
    await role('');
    await enroll(person);
    await assert.rejects(enroll(next),/keine weiteren Registrierungen/);
    assert.equal((await query('select mode from rp17_private.beta_admissions where id=$1',[person])).rows[0].mode,'manual');
    await role('authenticated',ids.admin);
    await assert.rejects(activate(),/noch nicht bestätigt/);
    await role('service_role');
    const due=()=>query('select id from rp17_approval_mail_claim()').then(r=>r.rows);
    assert.deepEqual(await due(),[]);
    await role('');
    await query('update auth.users set email_confirmed_at=now() where id=$1',[person]);
    assert.equal((await query('select status from public.rp_users where id=$1',[person])).rows[0].status,'pending');
    await role('service_role');
    assert.deepEqual(await due(),[{id:person}]);
    assert.deepEqual(await due(),[]);
    await role('authenticated',person);
    await assert.rejects(activate(),{code:'42501'});
    await role('authenticated',ids.admin);
    await activate();
    await role('');
    assert.equal((await query('select status from public.rp_users where id=$1',[person])).rows[0].status,'active');
    assert.equal((await query('select role from public.rp_users where id=$1',[ids.admin])).rows[0].role,'admin');
  } finally {await db.close();}
});

test('181: deduplicate openings, restrict reports to admins and purge expired data',async()=>{
  const db=new PGlite();
  try {
    await setup(db);
    await db.exec(migration);
    await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/202612180001_usage181.sql'),'utf8'));
    await db.query("insert into rp17_private.opens181 values(gen_random_uuid(),$1,now()-interval '14 days')",[ids.b]);
    const act=async uid=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);
    await db.exec('set role authenticated');
    await act(ids.a);
    for(let i=0;i<2;i++) await db.query('select public.rp181_open($1)',[ids.a]);
    await assert.rejects(db.query('select public.rp181_usage()'),{code:'42501'});
    await act(ids.admin);
    assert.equal((await db.query('select public.rp181_usage() as rows')).rows[0].rows[0].opens,1);
    await db.exec('reset role');
    assert.equal((await db.query('select * from rp17_private.opens181')).rows.length,1);
  } finally {await db.close();}
});

test('181: revision-locked result updates preserve historical money, notes and manual corrections',async()=>{
  const db=new PGlite();
  try{
    await setup(db);
    await db.exec(migration);
    await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/202612180002_results181.sql'),'utf8'));
    const original={id:'a',date:'2020-01-02',paid:true,fee:71,km:88,notes:'private',cost:.32,travelTime:99,extra:23,receipt:'fixed'};
    const manual={...original,id:'b',resultManual15:true,result15:{status:'Beendet',hs:8}};
    const snapshot={db:{games:[original,manual]},files:{}};
    await db.query('insert into rp17_private.workspaces(user_id,revision,snapshot) values($1,1,$2)',[ids.a,snapshot]);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select public.rp181_candidates()'),{code:'42501'});
    await db.exec('reset role;set role service_role');
    const inputs=(await db.query('select public.rp181_candidates() items')).rows[0].items;
    assert.equal(inputs[0].games[0].notes,undefined);
    const result15={id:'match',status:'Beendet',hs:3,as:1,checked:'2026'};
    const change={fee:99,km:8,notes:'override',result15,paid:false,officials181:[{name:'Test'}]};
    const run=async rev=>(await db.query('select public.rp181_enrich($1,$2,$3) n',[ids.a,rev,{a:change,b:change}])).rows[0].n;
    assert.equal(await run(1),2);
    assert.equal(await run(1),-1);
    result15.checked='later';
    assert.equal(await run(2),0);
    await db.exec('reset role');
    const games=(await db.query('select snapshot from rp17_private.workspaces')).rows[0].snapshot.db.games;
    assert.deepEqual(games,[{...original,officials181:change.officials181,result15:{...result15,checked:'2026'}},{...manual,officials181:change.officials181}]);
  }finally{await db.close();}
});

test('181: central content import remains scoped and never replaces an existing record',async()=>{
 const db=new PGlite();
 try{
  await setup(db);await db.exec(migration);
  await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/202612140001_refpro_library.sql'),'utf8'));
  await db.exec(fs.readFileSync(require.resolve('../supabase/release/0181-library.sql'),'utf8'));
  const load=async scope=>(await db.query('select pg_temp.restore181($1) n',[JSON.stringify([{id:ids.a,content:{kind:'contact',title:'Example',scope,published:true}}])])).rows[0].n;
  assert.equal(await load('DEB'),1);
  assert.equal(await load('DEB'),0);
  await assert.rejects(load('all'));
 }finally{await db.close();}
});
