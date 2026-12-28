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
    await act(ids.admin);
    await call('rp17_library_save($1,$2,null)',[hidden,{title:'Demo',kind:'contact',scope:'DEB',published:true}]);
    await act(ids.a);
    assert.ok((await call('rp17_library_list()')).some(row=>row.id===hidden));
    await act(ids.admin);
    await call('rp17_library_access_set($1,$2,false)',[ids.a,'DEB']);
    await act(ids.a);
    assert.deepEqual(await call('rp17_library_list()'),[]);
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
    const publish=load('../supabase/release/018-publish-legal.sql');
    const checked={...legal,imprint:'Fiktives Impressum kontakt@ref-pro.de',contact:load('../supabase/release/texte/kontakt.txt'),
      privacy:load('../supabase/release/texte/datenschutz.txt'),beta:load('../supabase/release/texte/nutzung.txt')};
    await assert.rejects(db.exec(publish),{code:'55000'});
    await db.exec('begin');
    await query(`select set_config('refpro.publication','approved-0.18.0',true),
      set_config('refpro.previous_digest',encode(sha256(convert_to(legal::text,'UTF8')),'hex'),true),
      set_config('refpro.copy_digest',encode(sha256(convert_to($1::jsonb::text,'UTF8')),'hex'),true),
      set_config('refpro.public_copy',$1::jsonb::text,true) from rp17_private.beta_settings where singleton`,[checked]);
    await db.exec(publish);
    await db.exec('commit');
    const released=(await disclosure()).legal;
    assert.match(released.privacy,/^Gültig ab .*Europe\/Berlin/);
    assert.equal(released.privacy.split('\n')[0],released.beta.split('\n')[0]);
    assert.equal(released.imprint,checked.imprint);
    assert.equal(released.contact,checked.contact);
    assert.equal((await disclosure()).registration,'closed');
    await assert.rejects(enroll(person),/geschlossen/);
    await role('authenticated',ids.admin);
    await assert.rejects(query("select rp17_beta_settings('manual',$1,1)",[legal]),/Freigabe/);
    await role('');
    await db.exec('update rp17_private.beta_settings set operator_ready=true');
    await role('authenticated',ids.admin);
    await assert.rejects(query("select rp17_beta_settings('manual',$1,1)",[legal]),{code:'55000'});
    await assert.rejects(query("select rp17_beta_pilot_settings('invite',$1,1,3)",[released]),{code:'42501'});
    await query("select rp17_beta_settings('manual',$1,1)",[released]);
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

test('blocked import keeps data inaccessible until an admin explicitly restores access',async()=>{
  const db=new PGlite();
  const uid=ids.a, key=uid+'/v17/'+'a'.repeat(64);
  const ws={db:{games:[{id:'one'}],profile:{name:'Example'}},files:{'game15:file':{hash:'a'.repeat(64),size:20}}};
  const act=async id=>{
    await db.exec('reset role;set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
  };
  const out=async (expr,args=[])=>(await db.query('select '+expr+' as value',args)).rows[0].value;
  const change=status=>out("rp17_beta_user($1,'beta',$2,$3,4,120)",[uid,status,{coaching:false}]);
  const files=async ()=>(await db.query('select name from storage.objects')).rows.map(row=>row.name);
  const blocked=async ()=>{
    await act(uid);
    assert.equal((await out('rp17_profile()')).status,'blocked');
    await assert.rejects(out('rp17_pull()'),{code:'42501'});
    await assert.rejects(out('rp17_push(1,$1)',[ws]),{code:'42501'});
    await assert.rejects(change('active'),{code:'42501'});
    assert.deepEqual(await files(),[]);
  };
  try {
    await setup(db);
    await db.query("update public.rp_users set status='blocked' where id=$1",[uid]);
    await db.exec("create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;");
    for (const file of fs.readdirSync(require('node:path').resolve(__dirname,'../supabase/migrations')).filter(n=>n.endsWith('.sql')).sort())
      await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/'+file),'utf8'));
    const stage=()=>db.query('insert into rp17_private.workspaces(user_id,revision,snapshot) values($1,1,$2)',[uid,ws]);
    await assert.rejects(stage(),{code:'55000'});
    await db.query("insert into storage.objects(bucket_id,name,metadata) values('rp-documents',$1,$2)",[key,{size:20}]);
    await stage();
    await blocked();
    await act(ids.b);
    await assert.rejects(change('active'),{code:'42501'});
    assert.deepEqual(await files(),[]);
    await act(ids.admin);
    assert.equal(await change('active'),true);
    await act(uid);
    assert.deepEqual((await out('rp17_pull()')).snapshot,ws);
    assert.deepEqual(await files(),[key]);
    await act(ids.admin);
    assert.equal(await change('blocked'),true);
    await blocked();
    await db.exec('reset role');
    assert.deepEqual((await db.query('select snapshot from rp17_private.workspaces where user_id=$1',[uid])).rows[0].snapshot,ws);
    assert.equal((await out('rp17_beta_public()')).registration,'closed');
  } finally {await db.close();}
});

test('production retention pins only the reviewed objects across scans, unlink and deletion preparation', async()=>{
  const db=new PGlite();
  const script=fs.readFileSync(require.resolve('../supabase/release/018-preserve-documents.sql'),'utf8');
  const hash=n=>String(n).padStart(64,'0');
  const path=(id,n)=>id+'/v17/'+hash(n);
  const objectId=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
  const add=(id,n,oid=n)=>db.query(`insert into storage.objects(id,bucket_id,name,owner_id,owner,metadata,created_at)
    values ($1,'rp-documents',$2,$3,$3::text::uuid,'{"size":12}',now()-interval '48 hours')`,[objectId(oid),path(id,n),id]);
  const pin=require('node:crypto').createHash('sha256').update(Array.from({length:9},(_,i)=>
    [objectId(i),path(ids.a,i),ids.a,12].join('|')).join('\n')).digest('hex');
  const setPin=value=>db.query("select set_config('refpro.preservation_sha256',$1,false)",[value]);
  const fail=async()=>{
    await assert.rejects(db.exec(script),{code:'55000'});
    await db.exec('rollback');
    assert.equal((await db.query("select to_regclass('rp17_private.preserved_documents_018') as t")).rows[0].t,null);
  };
  const claim=async id=>(await db.query("select public.rp17_document_cleanup_claim($1)->'paths' as paths",[id])).rows[0].paths;
  try {
    await setup(db);
    await db.exec("alter table storage.objects add column id uuid, add column owner_id text, add column owner uuid;create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;");
    for (const f of fs.readdirSync(require('node:path').resolve(__dirname,'../supabase/migrations')).filter(f=>f.endsWith('.sql')).sort())
      await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/'+f),'utf8'));
    for(let i=0;i<10;i++) await add(ids.a,i);
    await db.query("insert into rp17_private.workspaces(user_id,revision,snapshot) values($1,1,$2)",[ids.a,{db:{},files:{live:{hash:hash(9)}}}]);
    await fail();
    await setPin('0'.repeat(64));await fail();
    await setPin(pin);
    await db.query('insert into rp17_private.document_cleanup(user_id,hash,lease) values ($1,$2,gen_random_uuid())',[ids.a,hash(0)]);
    await fail();
    await db.query('delete from rp17_private.document_cleanup where user_id=$1',[ids.a]);
    await db.exec(script);
    for(const role of ['anon','authenticated','service_role'])
      assert.equal((await db.query("select has_table_privilege($1,'rp17_private.preserved_documents_018','SELECT,INSERT,UPDATE,DELETE') as allowed",[role])).rows[0].allowed,false);
    const ready=async()=> (await db.query('select public.rp18_preservation_ready() as ok')).rows[0].ok;
    assert.equal(await ready(),true);
    for (const role of ['anon','authenticated'])
      assert.equal((await db.query("select has_function_privilege($1,'public.rp18_preservation_ready()','execute') as ok",[role])).rows[0].ok,false);
    await db.exec('alter table rp17_private.document_cleanup disable trigger preserve_documents_018');
    assert.equal(await ready(),false);
    await db.exec('alter table rp17_private.document_cleanup enable trigger preserve_documents_018');
    await add(ids.b,0,10);
    await db.exec('set role service_role');
    assert.deepEqual(await claim(null),[path(ids.b,0)]);
    assert.deepEqual(await claim(null),[]);
    await db.exec('reset role');
    await db.query('update rp17_private.workspaces set snapshot=$1 where user_id=$2',[{db:{},files:{again:{hash:hash(0)}}},ids.a]);
    await db.query('update rp17_private.workspaces set snapshot=$1 where user_id=$2',[{db:{},files:{}},ids.a]);
    assert.deepEqual(await claim(ids.a),[path(ids.a,9)]);
    assert.deepEqual(await claim(ids.a),[]);
    await db.query('insert into rp17_private.beta_deletion(id,requested_by) values ($1,$1)',[ids.a]);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[ids.admin]);
    await assert.rejects(db.query('select public.rp17_beta_prepare_deletion($1)',[ids.a]),{code:'55000'});
    await assert.rejects(db.query('select public.rp17_beta_deletion_files($1)',[ids.a]),{code:'42501'});
    assert.equal((await db.query("select status from rp_users where id=$1",[ids.a])).rows[0].status,'active');
    assert.equal((await db.query("select count(*)::int as n from rp17_private.preserved_documents_018 p join storage.objects o on p.object_id=o.id")).rows[0].n,9);
  } finally {await db.close();}
});

test('0.18.1 daily usage is aggregated, short-lived, self-attributed and visible only to active admins',async()=>{
  const db=new PGlite();
  try {
    await setup(db);
    await db.exec(migration);
    await db.exec(fs.readFileSync(require.resolve('../supabase/release/0181-usage.sql'),'utf8'));
    const act=async id=>{
      await db.exec('reset role; set role '+(id?'authenticated':'anon'));
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||'']);
    };
    const open=()=>db.query('select public.rp181_open()');
    const touch=()=>db.query('select public.rp181_activity()');
    const read=async()=> (await db.query('select public.rp181_usage(array[$1,$2]::uuid[]) as r',[ids.a,ids.b])).rows[0].r;
    for(const id of [null,ids.pending]){
      await act(id);
      await assert.rejects(touch(),{code:'42501'});
      await assert.rejects(open(),{code:'42501'});
      await assert.rejects(read(),{code:'42501'});
    }
    await act(ids.a);
    await db.exec('begin; select rp181_open(); select rp181_open(); commit');
    await assert.rejects(read(),{code:'42501'});
    await db.exec("reset role;update rp17_private.usage_day set last_seen=now()-interval '8 minutes'");
    await act(ids.a);await touch();
    await act(ids.b);await open();
    await act(ids.admin);
    await assert.rejects(db.query('select * from rp17_private.usage_day'),{code:'42501'});
    const usage=await read();
    assert.equal(usage.daily.length,14);
    assert.deepEqual([usage.daily[0].active,usage.daily[0].opens],[2,2]);
    assert.equal(usage.accounts[ids.a].days,1);
    assert.equal(usage.accounts[ids.a].series[0].opens,1);
    assert.ok(Math.abs(Date.now()-Date.parse(usage.accounts[ids.a].last_seen))<120000);
    assert.ok(usage.accounts[ids.a].last_seen);
    await db.exec("reset role; select set_config('request.jwt.claim.sub','',false)");
    await db.query("insert into rp17_private.usage_day values((now() at time zone 'Europe/Berlin')::date-14,$1,4,now()-interval '14 days')",[ids.b]);
    await act(ids.admin);
    assert.equal((await read()).accounts[ids.b].opens,1);
    await db.exec("reset role; select set_config('request.jwt.claim.sub','',false);select rp17_private.usage_purge()");
    assert.equal((await db.query('select count(*) as n from rp17_private.usage_day')).rows[0].n,2);
    await db.query("update rp_users set status='blocked' where id=$1",[ids.admin]);
    await act(ids.admin);
    await assert.rejects(read(),{code:'42501'});
    await assert.rejects(open(),{code:'42501'});
  } finally {await db.close();}
});

test('cutover from the installed schema can roll back all release changes with all 12 files intact',async()=>{
  const {rehearsalSQL}=await import('../scripts/refpro-cutover18.mjs');
  const db=new PGlite();
  try{
    await setup(db);
    await db.exec("alter table storage.objects add column id uuid, add column owner_id text, add column owner uuid;create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;");
    await db.exec(migration);
    const files={},protectedRows=[];
    for(let i=0;i<12;i++){
      const id='00000000-0000-4000-8000-'+String(i).padStart(12,'0');
      const hash=String(i).padStart(64,'0'),path=ids.admin+'/v17/'+hash;
      await db.query("insert into storage.objects(id,bucket_id,name,owner_id,owner,metadata) values($1,'rp-documents',$2,$3,$3::text::uuid,$4)",[id,path,ids.admin,{size:31}]);
      if(i<9)protectedRows.push([id,path,ids.admin,31].join('|'));
      else files['game15:'+i]={hash,size:31};
    }
    await db.query('insert into rp17_private.workspaces(user_id,revision,snapshot) values($1,9,$2)',[ids.admin,{db:{},files}]);
    const original=async()=> (await db.query("select to_regclass('rp17_private.beta_settings') as settings,to_regclass('rp17_private.preserved_documents_018') as protections,(select count(*) from storage.objects) as objects,(select to_jsonb(w) from rp17_private.workspaces w) as ws,has_function_privilege('authenticated','public.rp_save_record(uuid)','execute') as legacy")).rows;
    const before=await original(),sql=await rehearsalSQL();
    assert.equal(before[0].objects,12);
    assert.ok(sql.trim().endsWith('rollback;'));
    await assert.rejects(db.exec(sql),{code:'55000'});
    await db.exec('rollback');
    assert.deepEqual(await original(),before);
    const pin=require('node:crypto').createHash('sha256').update(protectedRows.join('\n')).digest('hex');
    await db.query("select set_config('refpro.preservation_sha256',$1,false)",[pin]);
    await db.exec(sql);
    assert.deepEqual(await original(),before);
  } finally {await db.close();}
});

test('manual transfer locks new profiles, preserves orphan files and rolls back an owner or revision conflict',async()=>{
  const db=new PGlite(),hash=s=>require('node:crypto').createHash('sha256').update(s).digest('hex');
  const read=f=>fs.readFileSync(require.resolve('../scripts/transfer18/'+f+'.sql'),'utf8');
  const set=(name,value)=>db.query('select set_config($1,$2,true)',[name,value]);
  const key=i=>'10000000-0000-4000-8000-'+String(i).padStart(12,'0');
  const candidates=[ids.a,ids.b,ids.pending], batch=hash('test batch');
  const previous={db:{games:[]},files:{}};
  const rows=[ids.admin,...candidates].map((id,i)=>({id,targetStatus:i===3?'blocked':'active',
    role:'beta',display_name:'Fixture '+i,permissions:{statistics:true},library:['DEB'],
    email:'fixture'+i+'@example.invalid',ws:{db:{games:[{id:i}]},files:{}},files:[]}));
  const pins=[];
  async function file(i,row) {
    const sha256=hash('fixture'+i),path=row.id+'/v17/'+sha256;
    await db.query("insert into storage.objects(id,bucket_id,name,owner_id,owner,metadata) values($1,'rp-documents',$2,$3,$3::text::uuid,$4)",[key(i),path,i<12?row.id:null,{size:31}]);
    row.files.push({path,sha256,size:31});
    if(i<9)pins.push([key(i),path,row.id,31].join('|'));
    else row.ws.files['game15:'+i]={hash:sha256,size:31};
  }
  try{
    await setup(db,{admin:ids.admin});
    await db.exec("alter table storage.objects add column id uuid, add column owner_id text, add column owner uuid; alter table auth.users add column deleted_at timestamptz;create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;");
    await db.exec(migration);
    for(let i=0;i<12;i++)await file(i,rows[0]);
    previous.files=structuredClone(rows[0].ws.files);
    await db.query('insert into rp17_private.workspaces(user_id,revision,snapshot) values($1,9,$2)',[ids.admin,previous]);
    await db.exec('begin');
    await set('refpro.transfer_ids',JSON.stringify(candidates.map((id,i)=>({id,hold:i===2}))));
    await set('refpro.transfer_sha256',batch);
    await db.exec(read('reserve'));
    await db.exec('commit');
    for(const row of rows.slice(1)){
      await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[row.id,row.email]);
      await db.query("insert into public.rp_users(id,email,role,status) values($1,$2,'referee','active')",[row.id,row.email]);
    }
    const blocked=async()=> (await db.query("select count(*)::int as n from public.rp_users where status='blocked'")).rows[0].n;
    assert.equal(await blocked(),3);
    for(const stmt of ["update public.rp_users set status='active'","update public.rp_users set role='admin'","delete from public.rp_users"])
      await assert.rejects(db.query(stmt+" where id=$1",[rows[3].id]),/Reserved account must remain blocked/);
    assert.equal(await blocked(),3);
    for (const f of fs.readdirSync(require('node:path').resolve(__dirname,'../supabase/migrations')).filter(f=>f.endsWith('.sql')&&!f.startsWith('202612090001')).sort())
      await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/'+f),'utf8'));
    await db.query("select set_config('refpro.preservation_sha256',$1,false)",[hash(pins.join('\n'))]);
    await db.exec(fs.readFileSync(require.resolve('../supabase/release/018-preserve-documents.sql'),'utf8'));
    for(const i of [12,13,14])await file(i,rows[i===14?3:0]);
    const imported=[12,13,14].map(i=>({user_id:rows[i===14?3:0].id,hash:hash('fixture'+i),bytes:31,object_id:key(i)}));
    const apply=async body=>{
      await db.exec('begin');
      await set('refpro.transfer_sha256',batch); await set('refpro.transfer_data',JSON.stringify(body));
      await db.exec(read('finalize'));await db.exec('commit');
    };
    const plan={rows,batch,admin:ids.admin,previous,revision:9,imported};
    for(const change of [{object_id:key(3)},{user_id:ids.a},{hash:hash('wrong')},{bytes:99}]){
      const invalid=structuredClone(plan);
      Object.assign(invalid.imported[2],change);
      await assert.rejects(apply(invalid),/Unexpected service import/);
      await db.exec('rollback');
      assert.equal(await blocked(),3);
    }
    const bad=structuredClone(plan);bad.rows[3].files[0].size++;
    for(const invalid of [bad,{...plan,revision:10}]){
      await assert.rejects(apply(invalid),/File verification failed|Operator revision conflict/);
      await db.exec('rollback');
      assert.equal(await blocked(),3);
      assert.equal((await db.query('select revision::int from rp17_private.workspaces')).rows[0].revision,9);
    }
    await apply(plan);
    assert.equal(await blocked(),1);
    const check=await db.query("select status='blocked' as held,public.rp18_preservation_ready() as pinned,(select count(*)::int from rp17_private.workspaces) as spaces,(select count(*)::int from storage.objects) as objects from public.rp_users where id=$1",[rows[3].id]);
    assert.deepEqual(check.rows,[{held:true,pinned:true,spaces:4,objects:15}]);
    await assert.rejects(apply(plan),{code:"42P07"});await db.exec('rollback');
  }finally{await db.close()}
});

test('private handover executes the combined transfer locally with simulated provider services',async()=>{
  const {fixture,id,encode}=await import('./transfer18-fixture.mjs');
  const {scripts}=await import('../scripts/transfer18/bundle.mjs');
  const {execute}=await import('../scripts/transfer18/host.mjs');
  const {live,sha,transferBatch}=await import('../scripts/transfer18/prepare.mjs');
  const db=new PGlite(),{input,pins}=fixture(),bundle=await scripts();
  const prior=JSON.parse(input.current[0]).tables;
  const store=new Map(input.archives[0]);
  const uid=id(0);
  let failed=false;
  try{
    await setup(db,{admin:uid});
    await db.exec(`alter table storage.objects add column id uuid, add column owner_id text, add column owner uuid;
      create role supabase_storage_admin;
      alter table auth.users add column deleted_at timestamptz, add column encrypted_password text;
      create table auth.identities(user_id uuid,provider text);
      create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;
      create function public.fixture_create() returns trigger language plpgsql as $$
        begin insert into public.rp_users(id,email,role,status) values(new.id,new.email,'referee','active');return new;end $$;
      create trigger fixture_new after insert on auth.users for each row execute function public.fixture_create();
      create view fixture_ssl as select pg_backend_pid() as pid,true as ssl,'TLSv1.3' as version;`);
    await db.exec(migration);
    // Pin the fixture's policy set (including the deliberately broad legacy policy).
    const [{rules}]=(await db.query("select encode(sha256(convert_to(jsonb_agg(to_jsonb(p) order by policyname)::text,'UTF8')),'hex') as rules from pg_policies p where schemaname='storage' and tablename='objects'")).rows;
    bundle.access=bundle.access.replace(/[a-f0-9]{64}/,rules);
    await db.query("insert into rp17_private.workspaces(user_id,revision,snapshot) values($1,1,$2)",[uid,prior['rp17_private.workspaces'][0].snapshot]);
    const write=async(path,bytes,native=true)=>db.query("insert into storage.objects(id,bucket_id,name,owner_id,owner,metadata) values($1,'rp-documents',$2,$3,$3::text::uuid,$4)",[id(100+[...store.keys()].indexOf(path)),path,native?path.split('/')[0]:null,{size:bytes.length}]);
    for(const [path,bytes] of store)await write(path,bytes);
    // PGlite runs in-process, so only substitute the connection view and DB driver interface.
    const wrap=async f=>{try{return await f()}catch(e){failed=e;throw e}};
    const sql=(parts,...args)=>wrap(async()=>{
      // The private host disables type discovery. Its driver cannot bind a
      // plain JS list as a PostgreSQL array. PGlite alone would accept it.
      assert.ok(args.every(value=>!Array.isArray(value)));
      const text=parts.reduce((s,x,i)=>s+(i?'$'+i:'')+x,'').replace('from pg_stat_ssl','from fixture_ssl');
      return (await db.query(text,args)).rows;
    });
    sql.json=x=>x;
    sql.unsafe=s=>wrap(async()=>s===bundle.access?(await db.query(s)).rows:db.exec(s));
    sql.end=async()=>{};
    sql.begin=async(mode,f)=>{
      await db.exec('begin '+(f?mode:''));
      try {const v=await (f||mode)(sql);await db.exec('commit');return v}
      catch(e){await db.exec('rollback');throw e}
    };
    const {destinationMatches}=await import('../scripts/transfer18/run.mjs');
    const {prepare}=await import('../scripts/transfer18/prepare.mjs');
    const plan=prepare(input,pins),pending=plan.objects.filter(x=>!x.existing);
    const matches=()=>destinationMatches(sql,plan.projection,plan.credentials,pending);
    assert.equal(await matches(),true);
    for(const [insert,args] of [
      ['insert into auth.users(id,email) values ($1,$2)',[plan.credentials[1].id,'different@example.invalid']],
      ['insert into auth.users(id,email) values ($1,$2)',[id(12),plan.credentials[2].email.toUpperCase()]],
      ["insert into storage.objects(bucket_id,name) values ('rp-documents',$1)",[pending[0].path]]
    ]){
      await db.exec('begin');
      try{
        await db.query(insert,args);
        assert.equal(await matches(),false);
      }finally{await db.exec('rollback')}
    }
    assert.equal(await matches(),true);
    const env={SUPABASE_URL:'https://'+live+'.supabase.co',SUPABASE_DB_URL:'postgres://postgres:example@db.'+live+'.supabase.co:5432/postgres',
      SUPABASE_SERVICE_ROLE_KEY:'fixture',SUPABASE_ANON_KEY:'test'};
    const send=(url,req)=>wrap(async()=>{
      if(url===env.SUPABASE_URL+'/auth/v1/settings')return Response.json({disable_signup:true,mailer_autoconfirm:false,external:{email:true}});
      if(url===env.SUPABASE_URL+'/auth/v1/admin/users'){
        const u=JSON.parse(req.body);
        await db.query('insert into auth.users(id,email,email_confirmed_at,encrypted_password) values($1,$2,now(),$3)',[u.id,u.email,u.password_hash]);
        await db.query("insert into auth.identities values($1,'email')",[u.id]);
        return Response.json({id:u.id,email:u.email,email_confirmed_at:'confirmed'});
      }
      const path=url.split('/rp-documents/')[1];
      if(req.method==='GET')return new Response(store.get(path));
      assert.ok(!store.has(path));
      assert.equal(req.headers.authorization,'Bearer fixture');
      assert.equal(req.headers['x-upsert'],'false');
      assert.equal((await db.query("select status::text from public.rp_users where id=$1",[id(3)])).rows[0].status,'blocked');
      store.set(path,req.body);
      await write(path,req.body,false);
      return Response.json({Id:id(100+store.size-1),Key:'rp-documents/'+path});
    });
    const {publication}=await import('../scripts/transfer18/publication.mjs');
    const {publicationFiles}=await import('../scripts/transfer18/publication-build.mjs');
    const files=await publicationFiles();
    const imprint='Fiktiver Betreiber · RefPro Test · alt@example.invalid';
    const fields={beta:files.beta,contact:files.contact,imprint:imprint.replace('alt@example.invalid','kontakt@ref-pro.de'),privacy:files.privacy};
    const copyDigest=sha((await db.query('select $1::text::jsonb::text as doc',[JSON.stringify(fields)])).rows[0].doc);
    const publish=publication(encode({project:JSON.parse(input.current[1]).project,tables:{
      'rp17_private.beta_settings':[{singleton:true,legal:{imprint}}]}}),files,copyDigest);
    const batch=transferBatch(pins);
    const gate={target:live,action:'transfer-only',publication:'approved-0.18.0',copyDigest,batch,scripts:sha(JSON.stringify(bundle)),start:Date.now()-1000,end:Date.now()+60000,
      sourceFrozen:true,targetFrozen:true,workersStopped:true,approved:true,restoreVerified:true,rollbackPinned:true};
    await db.exec("alter table storage.objects disable row level security");
    const denied=await execute(input,{env,pins,open:()=>sql,publish,copyDigest,send,readVerifiedGate:async()=>gate,scripts:bundle});
    await db.exec("alter table storage.objects enable row level security");
    assert.equal(denied.result,'stop_keep_frozen_reconcile');
    assert.equal((await db.query("select to_regclass('rp17_private.transfer_018') as t")).rows[0].t,null);
    const r=await execute(input,{env,pins,open:()=>sql,publish,copyDigest,send,readVerifiedGate:async()=>gate,scripts:bundle});
    if(failed)throw failed;
    assert.equal(r.result,'import_verified_keep_site_closed');
    assert.equal(store.size,15);
    assert.equal((await db.query("select count(*)::int as n from rp17_private.imported_documents_018 i join storage.objects o on o.id=i.object_id and o.name=i.user_id::text||'/v17/'||i.hash and o.owner is null and o.owner_id is null")).rows[0].n,3);
    const visibility=async(role,user)=>{
      await db.exec('begin');
      try{
        await db.query("select set_config('request.jwt.claim.sub',$1,true)",[user]);
        await db.exec('set local role '+role);
        const files=(await db.query("select name from storage.objects where bucket_id='rp-documents'")).rows;
        assert.ok(files.every(f=>f.name.startsWith(user+'/v17/')));
        assert.equal((await db.query("delete from storage.objects where bucket_id='rp-documents' returning name")).rows.length,0);
        assert.equal((await db.query("update storage.objects set metadata=null where bucket_id='rp-documents' returning name")).rows.length,0);
        return files.length;
      }finally{await db.exec('rollback')}
    };
    assert.equal(await visibility('anon',''),0);
    for(const [i,n] of [14,0,0,0].entries())assert.equal(await visibility('authenticated',id(i)),n);
    await db.exec("update storage.objects set created_at=now()-interval '48 hours'");
    assert.deepEqual((await db.query("select public.rp17_document_cleanup_claim(null) as q")).rows[0].q.paths,[]);
    assert.equal((await db.query("select count(*)::int as n from rp17_private.preserved_documents_018")).rows[0].n,9);
    assert.deepEqual((await db.query("select status::text from public.rp_users where id=$1",[id(3)])).rows,[{status:'blocked'}]);
    assert.deepEqual((await db.query("select to_regrole('rp18_import') as role,public.rp18_preservation_ready() as ok")).rows,[{role:null,ok:true}]);
  } finally {await db.close()}
});

test('0.18.1 library releases only its own unchanged drafts and never grants membership',async t=>{
  const {insertLibrary,publishInserted,checkManifest}=await import('../scripts/update181/library.mjs');
  assert.throws(()=>checkManifest([],[]));
  const db=new PGlite(); t.after(()=>db.close());
  await setup(db);
  await db.exec(migration);
  await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/202612140001_refpro_library.sql'),'utf8'));
  const drafts=Array.from({length:7},(_,i)=>({
    id:crypto.randomUUID(),content:{published:false,scope:i===6?'BEV':'DEB',title:'Fixture '+i,
    kind:i===0?'link':i<=3?'contact':'document'},pdf:i>3?Buffer.from('%PDF-1.4 fixture '+i):null
  }));
  const act=async id=>{
    await db.exec('reset role; set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
  };
  const rows=async()=> (await db.query('select public.rp17_library_list() as entries')).rows[0].entries;
  const file=async i=>(await db.query('select public.rp17_library_download($1) as data',[drafts[i].id])).rows[0].data;
  await db.transaction(tx=>insertLibrary(tx,[drafts[0]]));
  const {batch,inserted}=await db.transaction(tx=>insertLibrary(tx,drafts));
  assert.equal(inserted,6);
  await db.query('update rp17_private.library_entries set content=content where id=$1',[drafts[1].id]);
  const publish=()=>db.transaction(tx=>publishInserted(tx,drafts,batch));
  assert.equal(await publish(),5);
  assert.equal(await publish(),0);
  assert.equal((await db.query('select count(*)::int as n from rp17_private.library_access')).rows[0].n,0);
  await act(ids.a);
  assert.deepEqual(await rows(),[]);
  await act(ids.admin);
  assert.equal((await rows()).filter(r=>r.published===false).length,2);
  await db.query("select rp17_library_access_set($1,'DEB',true)",[ids.a]);
  await db.query("select rp17_library_access_set($1,'BEV',true)",[ids.b]);
  await act(ids.a);
  assert.deepEqual((await rows()).map(r=>r.scope),Array(4).fill('DEB'));
  assert.equal(await file(4),drafts[4].pdf.toString('base64'));
  assert.equal(await file(6),null);
  await act(ids.b);
  assert.deepEqual((await rows()).map(r=>r.scope),['BEV']);
  assert.equal(await file(6),drafts[6].pdf.toString('base64'));
  assert.equal(await file(4),null);
  await act(ids.pending);
  await assert.rejects(rows(),{code:'42501'});
  await assert.rejects(file(6),{code:'42501'});
});

test('production registration keeps invite-only and confirmation gates, standard roles, and both notification events', async () => {
  const db=new PGlite();
  const person='00000000-0000-4000-8000-000000000075';
  const other='00000000-0000-4000-8000-000000000076';
  const legal={imprint:'Fiktives Impressum',privacy:'Fiktiver Datenschutzhinweis. '.repeat(5),contact:'Fiktiver Betrieb',beta:'Fiktive Nutzungshinweise'};
  const load=path=>fs.readFileSync(require.resolve(path),'utf8');
  const role=async(name,uid='')=>{
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false)",[uid,name]);
    if(name)await db.exec('set role '+name);
  };
  const query=(sql,args=[])=>db.query(sql,args).then(result=>result.rows);
  const enroll=(id,email,invite)=>query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',
    [id,email,invite?{refpro_invite:invite,role:'admin'}:{}]);
  const registration=(mode,confirm=false)=>query('select rp19_registration($1,20,2,$2)',[mode,confirm]);
  const issue=()=>query("select rp19_invite('new-fixture@example.invalid','Test Name') token").then(rows=>rows[0].token);
  const claim=()=>query('select id,kind,email,attempt from rp19_account_mail_claim() order by kind');
  const activate=()=>query("select rp17_beta_user($1,'referee','active','{}',null,null)",[person]);
  try {
    await setup(db);
    await db.exec("create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;");
    for (const file of fs.readdirSync(require('node:path').resolve(__dirname,'../supabase/migrations')).filter(name=>name.endsWith('.sql')).sort())
      await db.exec(load('../supabase/migrations/'+file));
    await db.exec(`create schema cron;
      create table cron.job(active boolean,jobname text,database text,schedule text,command text);
      insert into cron.job values(true,'refpro-181-purge',current_database(),'0 22,23 * * *','select rp17_private.usage_purge()'),
      (true,'refpro-181-sealed-purge',current_database(),'37 * * * *','delete from rp17_private.refpro181_sealed where expiry <= now()');
      create table rp17_private.refpro181_sealed(digest text,sealed bytea,expiry timestamptz);
      alter table rp17_private.refpro181_sealed enable row level security;
      insert into rp17_private.refpro181_sealed select encode(sha256('sample'::bytea),'hex'),'sample'::bytea,now()+interval '1 day';`);
    for (const file of ['usage','results','history'])await db.exec(load('../supabase/release/0181-'+file+'.sql'));
    await db.exec('update rp17_private.result_control181 set enabled=true,reports=true');
    await query('update rp17_private.beta_settings set legal=$1 where singleton',[legal]);
    const {schemaDigest}=await import('../scripts/update181/release.mjs');
    const {registrationQuery}=await import('../scripts/update181/register-installation.mjs');
    const previous=await schemaDigest('enabled','disabled'),verifiedContract=await schemaDigest('enabled','enabled');
    await db.exec('begin;'+await registrationQuery({bootstrap:true,previous:null,verifiedContract:previous})+'commit;');
    const upgrade=await registrationQuery({previous,verifiedContract,calendar:true,upgradeAdministration:true});
    await db.exec('begin;'+upgrade+'commit;');
    const proof=async()=>Boolean((await query("select refpro_install_check($1,repeat('a',64)) value",[verifiedContract]))[0].value);
    assert.ok(await proof());
    assert.equal((await query("select rp17_beta_public()->>'registration' mode"))[0].mode,'closed');
    await assert.rejects(enroll(person,'new-fixture@example.invalid'),/geschlossen/);
    await role('authenticated',ids.a);
    await assert.rejects(registration('invite'),{code:'42501'});
    await assert.rejects(issue(),{code:'42501'});
    await assert.rejects(claim(),{code:'42501'});
    await role('authenticated',ids.admin);
    await assert.rejects(registration('invite'),/technische Freigabe/);
    await role('');
    await query("update rp17_private.beta_settings set operator_ready=true,legal=$1,registration='invite' where singleton",[legal]);
    assert.ok(await proof());
    await assert.rejects(enroll(person,'new-fixture@example.invalid'),/Einladung/);
    await role('authenticated',ids.admin);
    const revoked=await issue();
    const [listed]=await query("select rp17_beta_invites()->'pending' entries");
    assert.equal(listed.entries[0].name,'Test Name');
    assert.ok(!JSON.stringify(listed).includes(revoked));
    await query('select rp17_beta_revoke_invite($1)',[listed.entries[0].id]);
    const token=await issue();
    await role('');
    await assert.rejects(enroll(person,'new-fixture@example.invalid',revoked),/Einladung/);
    await assert.rejects(enroll(person,'wrong-fixture@example.invalid',token),/Einladung/);
    await enroll(person,'new-fixture@example.invalid',token);
    await assert.rejects(enroll(other,'new-fixture@example.invalid',token),/Einladung/);
    assert.deepEqual(await query('select role,status,display_name from public.rp_users where id=$1',[person]),
      [{role:'referee',status:'pending',display_name:'Test Name'}]);
    assert.deepEqual(await query('select raw_user_meta_data from auth.users where id=$1',[person]),[{raw_user_meta_data:{role:'admin'}}]);
    assert.deepEqual(await query('select role from rp17_private.beta_users where id=$1',[person]),[]);
    await role('authenticated',ids.admin);
    await assert.rejects(activate(),/noch nicht bestätigt/);
    await role('service_role');
    assert.deepEqual(await claim(),[]);
    await role('');
    await query('update auth.users set email_confirmed_at=now() where id=$1',[person]);
    assert.deepEqual(await query('select status from public.rp_users where id=$1',[person]),[{status:'pending'}]);
    await role('authenticated',ids.admin);
    await activate();
    await activate();
    await role('service_role');
    const due=await claim();
    assert.deepEqual(due,[
      {id:person,kind:'activated',email:'new-fixture@example.invalid',attempt:1},
      {id:person,kind:'registered',email:null,attempt:1}
    ]);
    assert.deepEqual(await claim(),[]);
    for(const row of due)await query("select rp19_account_mail_finish($1,$2,$3,'accepted')",[row.id,row.kind,row.attempt]);
    await role('authenticated',ids.admin);
    assert.deepEqual(await query('select rp17_approval_mail_status() status'),[{status:{sent:2,queued:0,failed:0}}]);
    await assert.rejects(registration('manual'),/bestätige/);
    await registration('manual',true);
    await role('');
    assert.ok(await proof());
    await enroll(other,'manual-fixture@example.invalid');
    assert.deepEqual(await query('select role,status from public.rp_users where id=$1',[other]),[{role:'referee',status:'pending'}]);
    await role('authenticated',ids.admin);
    await registration('closed');
    await role('');
    await assert.rejects(enroll('00000000-0000-4000-8000-000000000077','closed-fixture@example.invalid'),/geschlossen/);
  } finally { await db.close(); }
});
