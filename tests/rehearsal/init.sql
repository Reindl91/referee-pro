create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role authenticator noinherit login;
create role supabase_storage_admin login noinherit createrole;
create role supabase_auth_admin login noinherit;
grant anon, authenticated, service_role to authenticator,supabase_storage_admin;
create database src;
create database dst;
