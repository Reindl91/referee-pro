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
      create table storage.objects(bucket_id text, name text, metadata jsonb, primary key(bucket_id,name));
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
