import {createHash, randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

// Only fixed operation labels/statuses are safe to print in CI; never print response bodies.

const project = 'ltvfbktnretrccmqotbv';
const supabase = `https://${project}.supabase.co`;
const preview = 'https://test-refpro-0-17-isolated.ref-pro-7k9.pages.dev';
const {GITHUB_REF:ref,GITHUB_REPOSITORY:repo,SUPABASE_ACCESS_TOKEN:management,CLOUDFLARE_API_TOKEN:cloudflare} = process.env;
const workerSettings = 'https://api.cloudflare.com/client/v4/accounts/592509232ed4ce691b426ea1194d67bf/workers/scripts/refpro-api-test';
const rpc = '/rest/v1/rpc/';
const storage = '/storage/v1/object/';
const bucket = 'rp-documents/';
const workspace = fileList=>({db:{},files:fileList});
const fixtures = [randomUUID(),randomUUID()].map(id=>({id,email:`refpro-storage-${id}@example.invalid`}));
const ctx={};
runInNewContext(await readFile(new URL('../../assets/config17.js',import.meta.url),'utf8'),ctx);
const publicKey=ctx.RefProConfig.publishableKey;

let lastOperation = 'initialization';
const safeLabel = value => /^(?:initialization|(?:Isolated|Synthetic fixture|Pages Storage cleanup)[A-Za-z0-9 _]*)$/.test(value) ? value : 'unknown operation';
class SmokeRequestError extends Error {
  constructor(label,status,detail) {
    super(`${safeLabel(label)}: ${status}.`);
    this.diagnostic = `${safeLabel(label)}: ${status}${detail ? ' ('+detail+')' : ''}`;
  }
}
const safeWorkerCode = data => {
  const known = ['BETA_DELETION','PROFILE_RESPONSE','PROFILE_TIMEOUT','PROFILE_TRANSPORT','PROFILE_UPSTREAM','PROFILE_RATE','PROFILE_REDIRECT','PAGES_BINDING_MISSING','PAGES_BINDING_FAILED'];
  if (known.includes(data?.code)) return data.code;
  const messages = new Map([
    ['Die serverseitige Datei- und Kontolöschung ist noch nicht eingerichtet.','STORAGE_BINDING_UNAVAILABLE'],
    ['Die Liste zur Dateilöschung ist ungültig.','INVALID_CLEANUP_BATCH'],
    ['Bitte melde dich erneut an.','AUTH_REQUIRED'],
    ['Dein Konto ist nicht freigeschaltet.','ACCOUNT_NOT_ACTIVE'],
    ['Die Löschung konnte noch nicht abgeschlossen werden.','DELETION_INCOMPLETE']
  ]);
  return messages.get(data?.message) ?? 'unclassified response';
};
async function request(url, headers, label, {body,method=body===undefined?'GET':'POST',allow=[]}={}) {
  lastOperation = label;
  const payload = typeof body==='object' && !ArrayBuffer.isView(body);
  let response;
  try {
    response = await fetch(url,{
      method,headers:{...(payload && {'Content-Type':'application/json'}),...headers},
      body:payload?JSON.stringify(body):body,redirect:'error',signal:AbortSignal.timeout(20_000)
    });
  } catch (error) {
    const kind = ['TypeError','TimeoutError','AbortError','NetworkError'].includes(error?.name) ? error.name : 'transport error';
    throw new SmokeRequestError(label,kind);
  }
  if (!response.ok && !allow.includes(response.status)) {
    let detail;
    if (url.startsWith(preview+'/api/') && response.headers.get('content-type')?.includes('application/json')) {
      detail = safeWorkerCode(await response.json().catch(()=>null));
    } else await response.body?.cancel();
    throw new SmokeRequestError(label,'HTTP '+response.status,detail);
  }
  return response;
}
const post = (url,headers,label,body) => request(url,headers,label,{body}).then(async r=>{
  try { return await r.json(); }
  catch { throw new SmokeRequestError(label,'invalid JSON response'); }
});
const supHeaders = (token,key=publicKey) => ({apikey:key,Authorization:'Bearer '+token});
const managementHeaders = {Authorization:'Bearer '+management};
const cloudHeaders = {Authorization:'Bearer '+cloudflare};

function verifyServiceKey(key) {
  try {
    const claims=JSON.parse(Buffer.from(key.split('.')[1],'base64url'));
    if (claims.ref===project && claims.role==='service_role') return key;
  } catch { /* Reject missing, masked and cross-project keys. */ }
  throw Error('A server key scoped to the isolated project is unavailable.');
}

async function serviceKey() {
  if (process.env.SUPABASE_BETA_STORAGE_KEY) return verifyServiceKey(process.env.SUPABASE_BETA_STORAGE_KEY);
  const response = await request(`https://api.supabase.com/v1/projects/${project}/api-keys?reveal=true`,managementHeaders,'Isolated API key access');
  const keys = await response.json();
  return verifyServiceKey(Array.isArray(keys) ? keys.find(item=>item.name==='service_role')?.api_key : null);
}

async function ensureWorkerKey(key) {
  const settings = () => request(workerSettings+'/settings',cloudHeaders,'Isolated Worker settings').then(r=>r.json()).then(data=>data.result.bindings);
  const before = await settings();
  if (!before.some(binding=>binding.name==='SUPABASE_URL' && binding.text===supabase)) throw Error('Unexpected isolated Worker project.');
  if (!before.some(binding=>binding.name==='SUPABASE_BETA_STORAGE_KEY' && binding.type==='secret_text')) {
    const result = await request(workerSettings+'/secrets',cloudHeaders,'Isolated Worker Storage binding',
      {method:'PUT',body:{name:'SUPABASE_BETA_STORAGE_KEY',type:'secret_text',text:key}});
    await result.body?.cancel();
  }
  if (!(await settings()).some(binding=>binding.name==='SUPABASE_BETA_STORAGE_KEY' && binding.type==='secret_text'))
    throw Error('Isolated Worker Storage binding was not confirmed.');
}

const sql = query=>post(`https://api.supabase.com/v1/projects/${project}/database/query`,managementHeaders,'Isolated SQL fixture',{query});
const ids = fixtures.map(({id})=>`'${id}'`).join(',');
async function createFixtures() {
  // The settings update, synthetic inserts and restoration form one atomic SQL block.
  const test = await sql(`
    create temporary table storage_smoke_login(id uuid,email text,password text) on commit drop;
    do $$ declare login text; email_address text; identifier uuid; code text;
    declare saved rp17_private.beta_settings%rowtype;
    begin
      select * into saved from rp17_private.beta_settings where singleton for update;
      if public.rp17_beta_public()->>'registration' <> 'closed' then
        raise exception 'Fixture smoke runs only while external registration is closed.';
      end if;
      update rp17_private.beta_settings set registration='invite',operator_ready=true,
        legal='{"privacy":"Synthetic fixture privacy","imprint":"Synthetic fixture imprint","contact":"Synthetic fixture contact","beta":"Synthetic fixture rules"}' where singleton;
      for identifier in select unnest(array[${ids}]::uuid[]) loop
        email_address:='refpro-storage-'||identifier::text||'@example.invalid';
        login:='Rp7!a'||encode(extensions.gen_random_bytes(18),'hex');
        code:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
        insert into rp17_private.beta_invites(token_hash,email,expires)
          values(sha256(convert_to(code,'UTF8')),email_address,now()+interval '20 minutes');
        -- Match a real GoTrue email account without opening registration outside this transaction.
        insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,
          confirmation_token,recovery_token,email_change_token_new,email_change,email_change_token_current,
          reauthentication_token,phone_change,phone_change_token,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
          values('00000000-0000-0000-0000-000000000000',identifier,'authenticated','authenticated',
            email_address,extensions.crypt(login,extensions.gen_salt('bf')),now(),
            '','','','','','','','',jsonb_build_object('provider','email','providers',jsonb_build_array('email')),
            jsonb_build_object('refpro_invite',code),now(),now());
        insert into auth.identities(provider_id,user_id,identity_data,provider,created_at,updated_at,last_sign_in_at)
          values(identifier::text,identifier,jsonb_build_object('sub',identifier::text,'email',email_address,
            'email_verified',true,'phone_verified',false),'email',now(),now(),now());
        update public.rp_users set status='active' where id=identifier;
        insert into storage_smoke_login values(identifier,email_address,login);
      end loop;
      update public.rp_users set role='admin' where id='${fixtures[1].id}';
      update rp17_private.beta_settings set registration=saved.registration,operator_ready=saved.operator_ready,legal=saved.legal where singleton;
    end $$;
    select id,email,password from storage_smoke_login;
  `);
  if (!Array.isArray(test) || test.length!==2) throw Error('Isolated SQL did not return both fixture sessions.');
  console.log('Isolated synthetic accounts and email identities created.');
  for (const fixture of fixtures) {
    const login = test.find(item=>item.id===fixture.id && item.email===fixture.email);
    if (!login || typeof login.password!=='string') throw Error('Fixture identity mismatch.');
    const {access_token:token} = await post(supabase+'/auth/v1/token?grant_type=password',{apikey:publicKey},
      'Isolated synthetic sign-in',{email:fixture.email,password:login.password});
    if (typeof token!=='string') throw Error('No isolated synthetic access token.');
    console.log('Isolated synthetic sign-in verified.');
    fixture.headers=supHeaders(token);
    fixture.call=(name,body={})=>post(supabase+rpc+name,fixture.headers,'Isolated RPC '+name,body);
  }
  if ((await fixtures[0].call('rp17_profile')).role!=='beta' || (await fixtures[1].call('rp17_profile')).role!=='admin')
    throw Error('Fixture roles were not isolated.');
}

async function phase() {
  const bytes = Buffer.from('%PDF-1.4\n% Synthetic RefPro Storage probe\n%%EOF','utf8');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const file={hash,type:'application/pdf',size:bytes.length,format:'blob'};
  for (const item of fixtures) item.path=item.id+'/v17/'+hash;
  let key, fixtureStarted = false, primaryFailure;
  let primaryOperation;
  try {
    key=await serviceKey();
    await ensureWorkerKey(key);
    console.log('Isolated Storage service binding verified.');
    fixtureStarted = true;
    await createFixtures();
    const [pilot,admin] = fixtures;
    const upload = item=>request(supabase+storage+bucket+item.path,{...item.headers,'Content-Type':'application/pdf','Cache-Control':'max-age=0'},
      'Isolated authenticated PDF upload',{method:'POST',body:bytes});
    const stored = async (item,path=item.path,fresh=false)=>{
      const url = supabase+storage+'authenticated/'+bucket+path+(fresh?'?cacheNonce='+randomUUID():'');
      const r=await request(url,item.headers,'Isolated authenticated file read',{allow:[400,401,403,404]});
      // Consume the bytes so a real private download, not just its headers, is exercised.
      if (r.ok) {
        const downloaded=Buffer.from(await r.arrayBuffer());
        if (!downloaded.equals(bytes)) throw Error('Live Storage ownership returned unexpected bytes.');
      } else await r.body?.cancel();
      return r.ok;
    };
    const objectPresent = async item => {
      const result=await sql(`select exists(select 1 from storage.objects where bucket_id='rp-documents' and name='${item.path}') as present`);
      if (typeof result?.[0]?.present!=='boolean') throw Error('Live Storage ownership metadata query failed.');
      return result[0].present;
    };
    async function verifyRemoval(removed,kept) {
      // Independently verify deletion at the origin and ensure the other account is unaffected.
      if (await objectPresent(removed) || !await objectPresent(kept) ||
          await stored(removed,removed.path,true) || !await stored(kept,kept.path,true))
        throw Error('Last reference was not removed without affecting another account.');
      console.log('Live Storage origin deletion and other account preservation verified.');
      // CDN invalidation is asynchronous. Do not ignore a previously warmed URL.
      const deadline=Date.now()+90_000;
      while (await stored(removed)) {
        if (Date.now()>=deadline) throw Error('Last reference remains accessible through the original cached URL.');
        await new Promise(resolve=>setTimeout(resolve,3000));
      }
      console.log('Live Storage original cached URL no longer accessible.');
    }
    const push = (item,revision,files) => item.call('rp17_push',{p_revision:revision,p_snapshot:workspace(files)}).then(data=>{
      if (data.conflict || data.revision!==revision+1) throw Error('Unexpected synthetic workspace revision.');
    });
    const prune = ()=>post(preview+'/api/refpro/documents/cleanup',{Authorization:pilot.headers.Authorization},'Pages Storage cleanup',{});
    await upload(pilot);
    await upload(admin);
    console.log('Live authenticated PDF uploads verified for both isolated accounts.');
    await push(pilot,0,{first:file,second:file});
    await push(admin,0,{keep:file});
    if (await stored(pilot,admin.path) || !await stored(pilot)) throw Error('Live Storage ownership check failed.');
    console.log('Live private file ownership verified.');
    await push(pilot,1,{second:file});
    const retained = await prune();
    if (retained?.done!==true) throw Error('A remaining reference cleanup did not complete.');
    console.log('Live cleanup with a remaining reference completed.');
    if (!await stored(pilot)) throw Error('A remaining reference did not protect the file.');
    await push(pilot,2,{});
    const cleared = await prune();
    if (cleared?.done!==true) throw Error('Last reference cleanup did not complete.');
    await verifyRemoval(pilot,admin);
    console.log('Live Storage verified: upload, ownership, shared references and deletion.');
    await upload(pilot);
    await push(pilot,3,{one:file});
    if (!await stored(pilot,pilot.path,true)) throw Error('Account deletion fixture file is not accessible before deletion.');
    // This RPC RETURNS void (HTTP 204), so deliberately do not parse JSON.
    const requested = await request(supabase+rpc+'rp17_beta_deletion',pilot.headers,'Isolated deletion request',{body:{}});
    if (requested.status!==204) throw Error('Account deletion request did not return HTTP 204.');
    const pending = await sql(`select exists(select 1 from rp17_private.beta_deletion where id='${pilot.id}' and requested_by='${pilot.id}') as pending`);
    if (pending?.[0]?.pending!==true) throw Error('Account deletion request was not recorded.');
    console.log('Live account deletion request recorded.');
    const deletion = await post(preview+'/api/refpro/beta/deletion',{Authorization:admin.headers.Authorization},
      'Isolated account deletion',{account:pilot.id,confirmation:'LÖSCHEN'});
    if (deletion.done!==true) throw Error('Account deletion or separation was not verified.');
    await verifyRemoval(pilot,admin);
    const profile = await request(supabase+rpc+'rp17_profile',pilot.headers,'Isolated removed account probe',{body:{},allow:[401,403]});
    if (profile.ok && profile.status!==204 && await profile.json()) throw Error('Removed account profile still exists.');
    const accounts=await sql(`select exists(select 1 from auth.users where id='${pilot.id}') as removed_auth,
      exists(select 1 from public.rp_users where id='${pilot.id}') as removed_profile,
      exists(select 1 from rp17_private.workspaces where user_id='${pilot.id}') as removed_workspace,
      exists(select 1 from auth.users where id='${admin.id}') as kept_auth`);
    if (accounts?.[0]?.removed_auth!==false || accounts[0].removed_profile!==false || accounts[0].removed_workspace!==false || accounts[0].kept_auth!==true)
      throw Error('Account deletion or separation was not verified.');
    if ((await admin.call('rp17_profile'))?.role!=='admin') throw Error('Account deletion affected the other account.');
    console.log('Live account deletion verified: Auth, profile, workspace and Storage removed, worker cache-removal step completed; other account preserved.');
  } catch (error) {
    primaryFailure = error;
    primaryOperation = lastOperation;
    throw error;
  } finally {
    if (fixtureStarted) {
      try {
      // Only generated fixture paths and both generated identities are eligible for cleanup.
      await request(supabase+storage+'rp-documents',supHeaders(key,key),'Synthetic fixture Storage cleanup',
        {method:'DELETE',body:{prefixes:fixtures.map(item=>item.path)}});
      for (const {id,email} of fixtures) {
        const exists = await sql(`select id from auth.users where id='${id}' and email='${email}'`);
        if (!exists.length) continue;
        await sql(`
          begin;
          delete from rp17_private.beta_audit where actor='${id}' or subject='${id}';
          delete from rp17_private.beta_invites where email='${email}';
          delete from public.rp_users where id='${id}' and exists(select 1 from auth.users where id='${id}' and email='${email}');
          delete from auth.users where id='${id}' and email='${email}';
          commit;
        `);
      }
      } catch (cleanupError) {
        console.error('Synthetic fixture cleanup failed; inspect isolated test data.');
        if (!primaryFailure) throw cleanupError;
      } finally {
        if (primaryFailure) lastOperation = primaryOperation;
      }
    }
  }
}

if (repo !== 'Reindl91/referee-pro' || ref !== 'refs/heads/test/refpro-0.17-isolated' || ctx.RefProConfig.supabase!==supabase) {
  throw Error('Live Storage fixtures are restricted to the isolated RefPro test branch.');
}
if (!management || !cloudflare) throw Error('Isolated provider credentials are unavailable.');
try {
  const state = await post(supabase+rpc+'rp17_beta_public',{apikey:publicKey},
    'Isolated public registration status',{});
  if (state?.registration==='invite') {
    // The pilot is live. Do not write synthetic legal notices, accounts or invitations.
    // The closed-mode fixture transaction independently retains its original guard.
    console.log('LIVE_STORAGE_DEFERRED: Pilot registration is open; no synthetic accounts or files were created. Repeat the full live Storage smoke during a closed maintenance window.');
  } else if (state?.registration==='closed') {
    await phase();
  } else throw Error('Unexpected isolated registration status.');
}
catch (error) {
  // Errors from JSON/network parsers may include response payloads. Print only our fixed diagnostic labels.
  const message = String(error?.message ?? '');
  const fixed = /^(?:(?:Isolated|Synthetic fixture|Pages Storage cleanup)[A-Za-z0-9 _]+: HTTP [0-9]+\.|(?:A server key|Unexpected isolated|Fixture identity|No isolated|Live Storage ownership|A remaining reference|Last reference|Account deletion|Removed account)[A-Za-z0-9 .'-]+)$/;
  const diagnostic = error instanceof SmokeRequestError ? error.diagnostic : fixed.test(message) ? message : 'The isolated Storage test could not be completed.';
  console.error('TEST_GATE_LIVE_STORAGE: '+diagnostic+' [last operation: '+safeLabel(lastOperation)+']');
  process.exitCode = 1;
}
