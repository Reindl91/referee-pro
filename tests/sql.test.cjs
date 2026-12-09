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

test('applies the migration, isolates accounts and protects status and versioned writes', async () => {
  const db = new PGlite();
  try {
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
      create table storage.buckets(id text primary key, public boolean not null);
      create table storage.objects(bucket_id text, name text, metadata jsonb, primary key(bucket_id,name));
      create function storage.foldername(text) returns text[] language sql immutable as $$
        select string_to_array($1, '/') [1:array_length(string_to_array($1,'/'),1)-1]
      $$;
      insert into storage.buckets values ('rp-documents',false),('other',false);
      grant usage on schema auth,storage to anon,authenticated;
      grant all on public.rp_users,public.rp_records,storage.objects to anon,authenticated;
      alter table storage.objects enable row level security;
      create policy fixture_legacy_open on storage.objects for all to public using(true) with check (true);
      create policy fixture_records_open on public.rp_records for all to public using(true) with check(true);
      create function public.fixture_legacy_insert(p_user uuid)
        returns void language sql security definer as $$
           insert into public.rp_records(user_id,payload) values (p_user,'{}')
        $$;
    `.replace("string_to_array($1, '/') [", "(string_to_array($1, '/'))["));
    for (const [label, id] of Object.entries(ids)) {
      await db.query('insert into auth.users values ($1)', [id]);
      await db.query('insert into public.rp_users(id,email,role,status) values($1,$2,$3,$4)',
        [id, label + '@example.invalid', label === 'admin' ? 'admin' : 'referee', label === 'pending' ? 'pending' : 'active']);
    }
    await db.exec(fs.readFileSync(require.resolve('../supabase/migrations/202612090001_refpro_017.sql'), 'utf8'));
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
    await assert.rejects(out('rp17_admin_users()'), {code: '42501'});
    await assert.rejects(db.query("update public.rp_users set role='admin' where id=$1", [ids.a]), {code: '42501'});
    await assert.rejects(out('fixture_legacy_insert($1)', [ids.b]), {code: '42501'});
    await out('fixture_legacy_insert($1)', [ids.a]);
    await act(ids.b);
    assert.equal((await out('rp17_pull()')).revision, 0);
    assert.equal((await db.query('select * from storage.objects where name=$1', [object])).rows.length, 0);
    assert.equal((await db.query('select * from public.rp_records')).rows.length, 0);
    assert.deepEqual(await out('rp17_push(0,$1)', [b]), {conflict: false, revision: 1});
    await act(ids.pending);
    assert.equal((await out('rp17_profile()')).status, 'pending');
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
  } finally { await db.close(); }
});
