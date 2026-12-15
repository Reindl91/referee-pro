begin;
create table if not exists rp17_private.library_entries (
  id uuid primary key default gen_random_uuid(),
  content jsonb not null check (jsonb_typeof(content)='object' and octet_length(content::text) <= 8192),
  attachment bytea check (octet_length(attachment) <= 2097152)
);
alter table rp17_private.library_entries enable row level security;
revoke all on rp17_private.library_entries from public, anon, authenticated;

create table if not exists rp17_private.library_access (
  user_id uuid not null references auth.users(id) on delete cascade,
  association text not null check (association in ('DEB','BEV')),
  primary key(user_id,association)
);
alter table rp17_private.library_access enable row level security;
revoke all on rp17_private.library_access from public,anon,authenticated;

create or replace function rp17_private.library_visible(p_content jsonb)
returns boolean language sql stable security definer set search_path='' as $$
  select rp17_private.active_user() and
    (rp17_private.active_admin() or (p_content->>'published'='true' and
      (p_content->>'scope'='all' or exists (select 1 from rp17_private.library_access r
        where r.user_id=auth.uid() and r.association=p_content->>'scope'
      ))));
$$;
revoke all on function rp17_private.library_visible(jsonb) from public, anon, authenticated;

create or replace function public.rp17_library_list()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not rp17_private.active_user() then raise exception 'Zugriff verweigert.' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(content || jsonb_build_object('id',id,'hasFile',attachment is not null)
    order by content->>'position',content->>'title',id)
    from rp17_private.library_entries where rp17_private.library_visible(content)), '[]');
end;
$$;

create or replace function public.rp17_library_download(p_id uuid)
returns text language plpgsql stable security definer set search_path='' as $$
begin
  if not rp17_private.active_user() then raise exception 'Zugriff verweigert.' using errcode='42501'; end if;
  return (select encode(attachment,'base64') from rp17_private.library_entries
    where id=p_id and rp17_private.library_visible(content));
end;
$$;

create or replace function public.rp17_library_save(p_id uuid, p_content jsonb, p_attachment text)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved uuid; pdf bytea;
begin
  if not rp17_private.active_admin() then raise exception 'Administration erforderlich.' using errcode='42501'; end if;
  if jsonb_typeof(p_content) is distinct from 'object' or octet_length(p_content::text)>8192 or
     coalesce(btrim(p_content->>'title'),'')='' or
     coalesce(p_content->>'kind','') not in ('link','contact','document') or
     coalesce(p_content->>'scope','') not in ('all','DEB','BEV') or
     jsonb_typeof(p_content->'published') is distinct from 'boolean' or
     (p_content->>'kind'='link' and coalesce(p_content->>'url','') !~ '^https://[^/@[:space:]]+([/?#]|$)') then
    raise exception 'Ungültiger Eintrag.' using errcode='22023';
  end if;
  if p_attachment is not null then
    if length(p_attachment)>2796204 or p_content->>'kind'<>'document' then
      raise exception 'Nur PDF-Dateien bis 2 MiB.' using errcode='22023';
    end if;
    pdf:=decode(p_attachment,'base64');
    if octet_length(pdf)>2097152 or substring(pdf from 1 for 5)<>decode('255044462d','hex') then
      raise exception 'Nur PDF-Dateien bis 2 MiB.' using errcode='22023';
    end if;
  end if;
  if pdf is not null then
    lock table rp17_private.library_entries in share row exclusive mode;
    if octet_length(pdf) + (select coalesce(sum(octet_length(attachment)),0) from rp17_private.library_entries
        where id is distinct from p_id) > 20971520 then
      raise exception 'Die zentrale Bibliothek hat ihr PDF-Kontingent erreicht.' using errcode='22023';
    end if;
  end if;
  if p_id is null then
    if p_content->>'kind'='document' and pdf is null then raise exception 'PDF fehlt.' using errcode='22023'; end if;
    insert into rp17_private.library_entries(content,attachment) values(p_content,pdf) returning id into saved;
  else
    update rp17_private.library_entries set content=p_content,
      attachment=case when p_content->>'kind'='document' then coalesce(pdf,attachment) end
      where id=p_id and (p_content->>'kind'<>'document' or pdf is not null or attachment is not null) returning id into saved;
    if saved is null then raise exception 'Eintrag oder PDF fehlt.' using errcode='22023'; end if;
  end if;
  return saved;
end;
$$;

create or replace function public.rp17_library_remove(p_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not rp17_private.active_admin() then raise exception 'Administration erforderlich.' using errcode='42501'; end if;
  delete from rp17_private.library_entries where id=p_id;
end;
$$;

create or replace function public.rp17_library_access_list()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not rp17_private.active_admin() then raise exception 'Administration erforderlich.' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'name',coalesce(nullif(u.display_name,''),u.email),
    'deb',exists(select 1 from rp17_private.library_access a where a.user_id=u.id and a.association='DEB'),
    'bev',exists(select 1 from rp17_private.library_access a where a.user_id=u.id and a.association='BEV'))
    order by u.display_name,u.email) from public.rp_users u where u.status::text='active' and u.role::text<>'admin'),'[]');
end;
$$;

create or replace function public.rp17_library_access_set(p_user uuid,p_association text,p_enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not rp17_private.active_admin() then raise exception 'Administration erforderlich.' using errcode='42501'; end if;
  if p_user is null or p_enabled is null or p_association is null or p_association not in ('DEB','BEV') then
    raise exception 'Ungültige Verbandsfreigabe.' using errcode='22023';
  end if;
  if p_enabled then
    insert into rp17_private.library_access(user_id,association)
      select id,p_association from public.rp_users where id=p_user and status::text='active' on conflict do nothing;
  else
    delete from rp17_private.library_access where user_id=p_user and association=p_association;
  end if;
end;
$$;

revoke all on function public.rp17_library_access_list(),public.rp17_library_access_set(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.rp17_library_access_list(),public.rp17_library_access_set(uuid,text,boolean) to authenticated;

revoke all on function public.rp17_library_list(),public.rp17_library_download(uuid),
  public.rp17_library_save(uuid,jsonb,text),public.rp17_library_remove(uuid) from public,anon,authenticated;
grant execute on function public.rp17_library_list(),public.rp17_library_download(uuid),
  public.rp17_library_save(uuid,jsonb,text),public.rp17_library_remove(uuid) to authenticated;
commit;
