-- Read-only. Export the single result row from the SQL Editor before changing Storage or running the migration.
with legacy_tables as (
  select c.oid, n.nspname as schema_name, c.relname as table_name,
         pg_get_userbyid(c.relowner) as owner_name,
         c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced, c.relacl::text as grants
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where (n.nspname = 'public' and c.relname in ('rp_users', 'rp_records', 'rp_content'))
     or (n.nspname = 'storage' and c.relname in ('buckets', 'objects'))
)
select jsonb_pretty(jsonb_build_object(
  'snapshot_version', 1,
  'captured_at_utc', to_char(statement_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'database', current_database(),
  'rp17_schema_exists', to_regnamespace('rp17_private') is not null,
  'row_counts', jsonb_build_object(
    'users', (select count(*) from public.rp_users),
    'active_admins', (select count(*) from public.rp_users where role::text = 'admin' and status::text = 'active'),
    'records', (select count(*) from public.rp_records),
    'content', (select count(*) from public.rp_content),
    'documents', (select count(*) from storage.objects where bucket_id = 'rp-documents')
  ),
  'rows', jsonb_build_object(
    'rp_users', coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.rp_users t), '[]'::jsonb),
    'rp_records', coalesce((select jsonb_agg(to_jsonb(t)) from public.rp_records t), '[]'::jsonb),
    'rp_content', coalesce((select jsonb_agg(to_jsonb(t)) from public.rp_content t), '[]'::jsonb)
  ),
  'bucket', (select to_jsonb(b) from storage.buckets b where id = 'rp-documents'),
  'document_paths', coalesce((
    select jsonb_agg(o.name order by o.name) from storage.objects o where bucket_id = 'rp-documents'
  ), '[]'::jsonb),
  'relations', (
    select jsonb_agg(
      jsonb_build_object('schema', t.schema_name, 'table', t.table_name, 'owner', t.owner_name,
        'rls_enabled', t.rls_enabled, 'rls_forced', t.rls_forced, 'grants', t.grants,
        'columns', (
          select jsonb_agg(jsonb_build_object(
            'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod),
            'not_null', a.attnotnull, 'default', pg_get_expr(d.adbin, d.adrelid), 'grants', a.attacl::text
          ) order by a.attnum)
          from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
          where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
        ),
        'constraints', coalesce((
          select jsonb_agg(jsonb_build_object('name', c.conname, 'definition', pg_get_constraintdef(c.oid))
            order by c.conname) from pg_constraint c where c.conrelid = t.oid
        ), '[]'::jsonb),
        'triggers', coalesce((
          select jsonb_agg(jsonb_build_object('name', g.tgname, 'definition', pg_get_triggerdef(g.oid), 'enabled', g.tgenabled)
            order by g.tgname) from pg_trigger g where g.tgrelid = t.oid and not g.tgisinternal
        ), '[]'::jsonb))
      order by t.schema_name, t.table_name
    ) from legacy_tables t
  ),
  'policies', coalesce((
    select jsonb_agg(to_jsonb(p) order by p.schemaname, p.tablename, p.policyname)
    from pg_policies p join legacy_tables t on t.schema_name = p.schemaname and t.table_name = p.tablename
  ), '[]'::jsonb),
  'legacy_rpc', coalesce((
    select jsonb_agg(jsonb_build_object('signature', p.oid::regprocedure::text, 'owner', pg_get_userbyid(p.proowner),
      'definition', pg_get_functiondef(p.oid), 'grants', p.proacl::text) order by p.oid::regprocedure::text)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'rp_save_record' and p.prokind = 'f'
  ), '[]'::jsonb)
)) as refpro_backup;
