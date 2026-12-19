-- Manual, private publication transaction only. Not part of the schema migrations.
-- Supply the four reviewed fields and the two independently approved SHA-256
-- digests (canonical jsonb::text) via local, bound session parameters.
-- Must run inside the same explicit transaction as the local settings.
do $$
declare
  copy jsonb := current_setting('refpro.public_copy',true)::jsonb;
  previous jsonb;
  stamp text;
begin
  select legal into strict previous from rp17_private.beta_settings
    where singleton and registration='closed' for update;
  if current_setting('refpro.publication',true) is distinct from 'approved-0.18.0'
    or copy is null or jsonb_typeof(copy)<>'object'
    or encode(sha256(convert_to(previous::text,'UTF8')),'hex') is distinct from current_setting('refpro.previous_digest',true)
    or encode(sha256(convert_to(copy::text,'UTF8')),'hex') is distinct from current_setting('refpro.copy_digest',true)
    or (copy - array['imprint','privacy','beta','contact'])<>'{}'::jsonb
    or exists (select from unnest(array['imprint','privacy','beta','contact']) k
      where jsonb_typeof(copy->k) is distinct from 'string' or length(trim(copy->>k))<5)
    or exists (select from jsonb_each_text(copy) field
      where position('kontakt@ref-pro.de' in field.value)=0
         or position('@' in replace(field.value,'kontakt@ref-pro.de',''))>0)
    or copy::text ~* 'Entwurf|Erhaltungsnachweis|Gültig ab|[a-f0-9]{64}|PRIVATE KEY|Betatest'
  then raise exception 'Release copy or approval invalid' using errcode='55000'; end if;
  stamp := 'Gültig ab ' || to_char(clock_timestamp() at time zone 'Europe/Berlin','DD.MM.YYYY HH24:MI:SS') || ' Uhr (Europe/Berlin)';
  copy := copy || jsonb_build_object('privacy',stamp||E'\n\n'||(copy->>'privacy'),'beta',stamp||E'\n\n'||(copy->>'beta'));
  if length(copy::text)>24000 then raise exception 'Release copy too long'; end if;
  update rp17_private.beta_settings set legal=copy where singleton and registration='closed';
end $$;
