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
const oldMimeTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const mimeTypes = [...oldMimeTypes, 'application/json', 'application/octet-stream',
  'image/gif', 'image/heic', 'image/heif', 'image/avif', 'image/bmp', 'image/tiff'];
const snapshot = async db => JSON.parse((await db.query(backup)).rows[0].refpro_backup);

async function setup(db, profiles = ids, bucketReady = true) {
  await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create schema storage;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table auth.users(id uuid primary key);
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
    await db.query('insert into auth.users values ($1)', [id]);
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
