import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';

const project = 'ltvfbktnretrccmqotbv';
const endpoint = `https://api.supabase.com/v1/projects/${project}/database`;
const {version} = JSON.parse(await readFile(new URL('../../version.json',import.meta.url), 'utf8'));
if (!['0.18.0-rc.6','0.18.0-rc.7','0.18.0-rc.8','0.18.0-rc.9','0.18.0-rc.10'].includes(version)) process.exit(0);
assert.equal(process.env.GITHUB_REF, 'refs/heads/test/refpro-0.17-isolated');
assert.equal(process.env.GITHUB_REPOSITORY, 'Reindl91/referee-pro');
const token = process.env.SUPABASE_ACCESS_TOKEN;
if (!token) throw new Error('SUPABASE_ACCESS_TOKEN is missing from the isolated environment.');

async function post(route, body) {
  const result = await fetch(endpoint + route, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(45_000),
    headers:{Authorization:`Bearer ${token}`, 'Content-Type':'application/json'},
    body:JSON.stringify(body)
  });
  if (!result.ok) throw new Error(`Isolated Supabase ${route} returned HTTP ${result.status}.`);
  return result.json();
}

// Only retry read-only verification requests on a temporary gateway error.
// Never automatically retry a migration write, or bypass a verification.
const read = async query => {
  for (let attempt=0; ; attempt++) {
    try {
      return await post('/query',{query,read_only:true,disable_statement_timeout:false});
    } catch (error) {
      if (attempt >= 2 || !/^Isolated Supabase \/query returned HTTP (502|503|504)\.$/.test(error.message)) throw error;
      const delay = 10000 * (attempt + 1);
      console.warn('Temporary isolated Supabase gateway error; retrying read-only verification.');
      await new Promise(resolve=>setTimeout(resolve,delay));
    }
  }
};
const marker = async () => (await read(`
  select to_regclass('rp17_private.library_entries') is not null as library,
    to_regclass('rp17_private.library_access') is not null as library_access,
    to_regclass('rp17_private.approval_mail') is not null as mail,
    exists(select 1 from pg_trigger where tgrelid='public.rp_users'::regclass
      and tgname='rp17_enqueue_approval_mail' and not tgisinternal) as mail_trigger
`))[0];

const preserved = [
  ['auth.users',"to_jsonb(t)-'updated_at'-'last_sign_in_at'"],
  ['public.rp_users'], ['public.rp_records'], ['public.rp_content'],
  ['rp17_private.beta_admissions'], ['rp17_private.beta_invites'],
  ['rp17_private.beta_settings'], ['rp17_private.beta_users',"to_jsonb(t)-'last_active'"],
  ['rp17_private.beta_feedback'], ['rp17_private.beta_deletion'],
  ['rp17_private.workspaces'], ['rp17_private.content'], ['rp17_private.document_cleanup'],
  ['storage.buckets','to_jsonb(t)',"t.id='rp-documents'"],
  ['storage.objects','to_jsonb(t)',"t.bucket_id='rp-documents'"]
];
const fingerprint = () => read(preserved.map(([table,json='to_jsonb(t)',filter='true']) => `
  select '${table}' as table_name,
    md5(coalesce(jsonb_agg(row_data order by row_data::text),'[]'::jsonb)::text) as digest
  from (select ${json} as row_data from ${table} t where ${filter}) s
`).join(' union all ') + ' order by table_name');

const migrations = [
  {
    name:'202612140001_refpro_library',
    sha256:'6f5409fca798ae5dce8e37627c7f261b7aff859e344a55353a4f8d29bee08744',
    fields:['library','library_access']
  },
  {
    name:'202612140002_refpro_approval_mail',
    sha256:'72603ab319e49db91f77bcd6c6b5d9db4a1f8050fda2caf77957dec11b3ef5fc',
    fields:['mail','mail_trigger']
  }
];
const before = await fingerprint();
assert.equal(before.length,preserved.length);
for (const {name,sha256,fields} of migrations) {
  const source = await readFile(new URL(`../../supabase/migrations/${name}.sql`,import.meta.url), 'utf8');
  assert.equal(createHash('sha256').update(source).digest('hex'), sha256);
  assert.match(source,/^begin;[\s\S]*\ncommit;\s*$/);
  const schema = await marker();
  if (fields.every(field => schema[field])) {
    console.log(`Already present in the test project: ${name}.`);
    continue;
  }
  if (!fields.every(field => schema[field] === false)) throw new Error(`Incomplete test schema for ${name}.`);
  const query = source.replace(/^begin;\s*/,'').replace(/\ncommit;\s*$/,'');
  await post('/migrations',{name,query});
  const updated = await marker();
  assert.ok(fields.every(field => updated[field]), `Test migration ${name} did not create its expected objects.`);
  console.log(`Applied in the test project: ${name}.`);
}

const after = await fingerprint();
const changed = after.filter((row,index) => row.table_name !== before[index]?.table_name || row.digest !== before[index]?.digest);
assert.equal(after.length,before.length);
assert.equal(changed.length,0,`Existing test data changed in: ${changed.map(r=>r.table_name).join(', ')}.`);
const permissions = (await read(`
  select
    (select count(*)=3 from pg_class where oid in ('rp17_private.library_entries'::regclass,
      'rp17_private.library_access'::regclass,'rp17_private.approval_mail'::regclass) and relrowsecurity) as rls,
    not has_function_privilege('anon','public.rp17_library_list()','EXECUTE') and
    not has_function_privilege('anon','public.rp17_library_access_list()','EXECUTE') and
    not has_function_privilege('authenticated','public.rp17_approval_mail_claim()','EXECUTE') and
    has_function_privilege('service_role','public.rp17_approval_mail_claim()','EXECUTE') and
    not has_table_privilege('authenticated','rp17_private.library_entries','SELECT') as access,
    exists(select from storage.buckets where id='rp-documents' and not public) as private_storage
`))[0];
assert.deepEqual(permissions,{rls:true,access:true,private_storage:true});
console.log(`Isolated migration verified. ${before.length} existing tables match, RLS is active and the bucket is private.`);
