-- Private parameter supplied in a release transaction after review of association permissions.
-- Execute in the same session as SELECT pg_temp.restore181($1::jsonb). No persistent RPC.
create or replace function pg_temp.restore181(items jsonb) returns int language plpgsql as $$
declare item jsonb; inserted int:=0; c jsonb;
begin
 lock table rp17_private.library_entries in share row exclusive mode;
 for item in select value from jsonb_array_elements(items) loop
   c:=item->'content';
   if c is null or item->>'id' is null or (c->>'scope') is distinct from 'DEB' or
      c->'published' is distinct from 'true'::jsonb or coalesce(c->>'kind','') not in ('contact','link') or
      coalesce(trim(c->>'title'),'')='' or (c->>'kind'='link' and coalesce(c->>'url','') !~ '^https://[^/@[:space:]]+/') then
     raise exception 'Unverified library item';
   end if;
   if exists(select from rp17_private.library_entries where id=(item->>'id')::uuid or
     lower(trim(content->>'title'))=lower(trim(c->>'title')) or content->>'url'=c->>'url' or
     content->>'email'=c->>'email' or content->>'phone'=c->>'phone') then continue; end if;
   insert into rp17_private.library_entries(id,content) values((item->>'id')::uuid,c);
   inserted:=inserted+1;
 end loop;
 return inserted;
end $$;
