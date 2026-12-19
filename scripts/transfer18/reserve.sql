-- Manual, after the freeze and verified backups. Apply inside a transaction
-- with refpro.transfer_sha256 and refpro.transfer_ids bound locally.
do $$
begin
 if current_setting('refpro.transfer_sha256',true) is null
    or current_setting('refpro.transfer_sha256') !~ '^[a-f0-9]{64}$'
    or to_regclass('rp17_private.beta_settings') is not null
    or (select count(*) from auth.users)<>1
    or (select count(*) from public.rp_users where role='admin' and status='active')<>1
    or (select count(*) from rp17_private.workspaces)<>1 then
   raise exception 'Unexpected production baseline';
 end if;
end $$;
create table rp17_private.transfer_018 (
 id uuid primary key, batch text not null, hold boolean not null,
 unique(id,batch)
);
alter table rp17_private.transfer_018 enable row level security;
revoke all on rp17_private.transfer_018 from public,anon,authenticated,service_role;
insert into rp17_private.transfer_018
 select x.id, current_setting('refpro.transfer_sha256'), x.hold
 from jsonb_to_recordset(current_setting('refpro.transfer_ids')::jsonb) as x(id uuid,hold boolean);
do $$
begin
 if (select count(*) from rp17_private.transfer_018)<>3
    or (select count(*) from rp17_private.transfer_018 where hold)<>1
    or exists(select from rp17_private.transfer_018 join auth.users using(id)) then
   raise exception 'Account selection changed';
 end if;
end $$;
create function rp17_private.reserve_018() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from rp17_private.transfer_018 where id=new.id) then
   raise exception 'Unexpected signup during transfer';
 end if;
 new.status := 'blocked';
 new.role := 'referee';
 return new;
end $$;
revoke all on function rp17_private.reserve_018() from public,anon,authenticated,service_role;
create trigger zz_reserve_018 before insert on public.rp_users
 for each row execute function rp17_private.reserve_018();

-- The hold must also survive ordinary admin updates and interrupted transfers.
-- This guard is removed only inside the successful final transaction.
create function rp17_private.hold_018() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 if exists(select from rp17_private.transfer_018 where id=old.id and hold)
    and (tg_op='DELETE' or new.id is distinct from old.id
         or new.status is distinct from 'blocked' or new.role is distinct from 'referee') then
   raise exception 'Reserved account must remain blocked';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function rp17_private.hold_018() from public,anon,authenticated,service_role;
create trigger zz_hold_018 after update or delete on public.rp_users
 for each row execute function rp17_private.hold_018();
