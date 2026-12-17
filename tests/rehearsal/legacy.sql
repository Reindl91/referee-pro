create type public.ref_role as enum('admin','referee');
create type public.ref_status as enum('pending','active','blocked');
create table public.rp_users(id uuid primary key references auth.users on delete cascade, email text, display_name text, role ref_role, status ref_status, created_at timestamptz not null default now());
create table public.rp_records(user_id uuid, payload jsonb, deleted boolean, updated_at timestamptz);
create table public.rp_content(payload jsonb, updated_at timestamptz);
alter table public.rp_users enable row level security;
alter table public.rp_records enable row level security;
grant select on public.rp_users to authenticated;
grant usage on schema storage to authenticated,anon,service_role;
grant all on storage.objects,storage.buckets to authenticated,anon,service_role;
create function public.ensure_ref_profile() returns trigger language plpgsql security definer set search_path='' as $$
begin insert into public.rp_users(id,email,role,status) values(new.id,new.email,'referee','blocked');return new;end $$;
create trigger profile_seed after insert on auth.users for each row execute function public.ensure_ref_profile();
create function public.rp_save_record(uuid) returns integer language sql security definer as $$select 1$$;
grant execute on function public.rp_save_record(uuid) to anon,authenticated;
