-- RefPro 0.17. Run the entire file only with the 0.17 clients offline.
-- Restore bucket settings separately in the Storage Dashboard after success.
begin;
set local lock_timeout = '10s';

do $$
begin
  if to_regclass('rp17_private.workspaces') is null or to_regclass('rp17_private.content') is null then
    raise exception 'RefPro 0.17: Die zugehörigen Tabellen fehlen. Diese Rollback-Datei setzt die mitgelieferte Migration voraus.';
  end if;
end;
$$;

-- Wait for any in-flight database write before deciding whether rollback is safe.
lock table rp17_private.workspaces, rp17_private.content, storage.objects in access exclusive mode;

do $$
begin
  if exists (select 1 from rp17_private.workspaces)
    or exists (select 1 from rp17_private.content)
    or exists (select 1 from storage.objects where bucket_id = 'rp-documents' and split_part(name, '/', 2) = 'v17') then
    raise exception 'RefPro 0.17: Rollback abgebrochen. Es gibt bereits 0.17-Datensätze, Inhalte oder Dateien.';
  end if;
end;
$$;

drop policy rp17_doc_owner_guard on storage.objects;
drop policy rp17_doc_anonymous_guard on storage.objects;
drop policy rp17_doc_read on storage.objects;
drop policy rp17_doc_upload on storage.objects;
drop policy rp17_doc_immutable_update on storage.objects;
drop policy rp17_doc_immutable_delete on storage.objects;

drop policy rp17_users_self on public.rp_users;
drop policy rp17_users_anon on public.rp_users;
drop policy rp17_users_no_insert on public.rp_users;
drop policy rp17_users_no_update on public.rp_users;
drop policy rp17_users_no_delete on public.rp_users;
drop policy rp17_legacy_records_owner on public.rp_records;
drop policy rp17_legacy_records_anon on public.rp_records;

drop trigger rp17_guard_profile_changes on public.rp_users;
drop trigger rp17_guard_users_truncate on public.rp_users;
drop trigger rp17_guard_legacy_writes on public.rp_records;
drop trigger rp17_guard_records_truncate on public.rp_records;

drop function public.rp17_profile(), public.rp17_pull(), public.rp17_push(bigint,jsonb),
  public.rp17_get_content(), public.rp17_publish(bigint,jsonb), public.rp17_admin_users(uuid),
  public.rp17_admin_set_status(uuid,text), public.rp17_admin_status();
drop function rp17_private.active_user(), rp17_private.active_admin(), rp17_private.guard_legacy_truncate(),
  rp17_private.guard_profile_changes(), rp17_private.guard_legacy_writes();

drop table rp17_private.workspaces, rp17_private.content;
drop schema rp17_private restrict;

commit;
