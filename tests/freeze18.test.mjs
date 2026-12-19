import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
const load=name=>readFile(new URL('../scripts/transfer18/'+name+'.sql',import.meta.url),'utf8');
test('maintenance closes writes and uploads and can only be cancelled before the first reservation',async()=>{
  const db=new PGlite(),id='1'.repeat(64);
  try{
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create role authenticator;create role supabase_auth_admin;
      create schema storage;create schema auth;create schema rp17_private;
      create table storage.buckets(id text,public boolean);insert into storage.buckets values ('rp-documents',false);
      create table storage.objects(n int);grant usage on schema storage to anon,authenticated,service_role;
      grant insert on storage.objects to anon,authenticated,service_role;
      create function rp17_private.active_user() returns boolean language sql as $$select true$$;
      revoke all on function rp17_private.active_user() from public;
      grant execute on function rp17_private.active_user() to authenticated;
      alter table storage.objects enable row level security;
      create policy rp17_doc_owner_guard on storage.objects as restrictive for all to authenticated
        using((select rp17_private.active_user())) with check((select rp17_private.active_user()));
      create policy rp17_doc_anonymous_guard on storage.objects as restrictive for all to anon
        using(false) with check(n::text <> 'rp-documents');
      create policy test_insert on storage.objects for insert to authenticated with check(true);
      create policy rp17_doc_immutable_update on storage.objects as restrictive for update using(false);
      create policy rp17_doc_immutable_delete on storage.objects as restrictive for delete using(false);
      create table auth.users(id uuid); create table auth.identities(user_id uuid);
      create table public.rp_users(id uuid,status text); create table rp17_private.workspaces(n int);
      grant usage on schema auth to supabase_auth_admin; grant insert on auth.users to supabase_auth_admin;
      create function public.fake_write() returns void security definer language sql as $$insert into rp17_private.workspaces values(1)$$;`);
    const freeze=await load('freeze'),thaw=await load('thaw');
    const before=async()=>db.exec(`set local refpro.window_sha256='${id}';set local refpro.window_side='production'`);
    await db.exec('begin');await before();await db.exec(freeze);await db.exec('commit');
    assert.equal((await db.query(await load('frozen'),[id])).rows[0].ok,true);
    await db.exec('set session authorization authenticator');
    await assert.rejects(db.exec('select public.fake_write()'),{code:'55000'});
    await db.exec('set session authorization postgres;set session authorization supabase_auth_admin');
    await assert.rejects(db.exec('insert into auth.users values(gen_random_uuid())'),{code:'55000'});
    await db.exec('set session authorization postgres;set role authenticated');
    await assert.rejects(db.exec('select public.fake_write()'),{code:'55000'});
    await assert.rejects(db.exec('insert into storage.objects values(1)'),{code:'42501'});
    await db.exec('reset role;set role service_role;insert into storage.objects values(1);reset role');
    await db.exec('begin');await before();
    await db.exec("set local refpro.resume='cancel-before-import';create table rp17_private.transfer_018(id uuid)");
    await assert.rejects(db.exec(thaw),/already started/);
    await db.exec('rollback;begin');await before();await db.exec("set local refpro.resume='cancel-before-import'");
    await db.exec(thaw);await db.exec('commit');
    await db.exec('set role authenticated;insert into storage.objects values(2);select public.fake_write();reset role');
    const r=(await db.query('select count(*) as n from rp17_private.workspaces')).rows;
    assert.equal(r[0].n,1);
  }finally{await db.close()}
});
