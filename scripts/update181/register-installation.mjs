// Only the independent database installer runs this transaction. No database
// credentials or signing authority belong in the repository or release workflow.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {schemaDigest} from './release.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const sql=file=>readFile(new URL('../../supabase/release/0181-'+file+'.sql',import.meta.url),'utf8');

export async function registrationQuery({bootstrap=false,previous,verifiedContract,calendar=false,upgradeAdministration=false}){
 if(typeof calendar!=='boolean'||typeof upgradeAdministration!=='boolean'||(bootstrap&&upgradeAdministration))
   throw Error('Unbestätigte Installationsoption');
 const contract=await schemaDigest('enabled',calendar?'enabled':'disabled');
 if(contract!==verifiedContract || (bootstrap ? previous!==null : typeof previous!=='string' || !/^[0-9a-f]{64}$/.test(previous)))
   throw Error('Unbestätigter Installationsstand');
 const definitions=(await Promise.all(['usage','history','installation'].map(sql))).join('\n');
 const administration=upgradeAdministration?await readFile(new URL('../../supabase/release/019-administration.sql',import.meta.url),'utf8'):'';
 const checks=[];
 for(const m of (definitions+'\n'+administration).matchAll(/create (?:or replace )?function (public|rp17_private)\.(\w+)\([^;]*?\bas (\$\w*\$)([\s\S]*?)\3;/gi)){
   const [,ns,name,,body]=m;
   checks.push(`(select count(*)=1 and bool_and(prosecdef and proowner='postgres'::regrole
    and proconfig=array['search_path=""'] and encode(sha256(convert_to(prosrc,'UTF8')),'hex')='${hash(body)}')
    from pg_proc where pronamespace='${ns}'::regnamespace and proname='${name}')`);
 }
 if(checks.length!==(upgradeAdministration?18:8))throw Error('Unerwartete SQL-Definitionen');
 const state=upgradeAdministration?definitions.match(/create function rp17_private\.installation_state181\(\)[\s\S]*?\$state\$;/)?.[0]:'';
 if(upgradeAdministration && !state)throw Error('Unbekannter Installationsnachweis');
 return `set local lock_timeout='3s';
 set local statement_timeout='15s';
 ${bootstrap ? await sql('installation') : ''}
 lock table rp17_private.installation181 in exclusive mode;
 ${upgradeAdministration?`do $preflight$
 begin
   if current_user<>'postgres' or not exists(select from rp17_private.installation181
     where singleton and contract='${previous}' and fingerprint=rp17_private.installation_state181()) then
     raise exception 'Unexpected predecessor or database drift';
   end if;
   if not exists(select from rp17_private.beta_settings where singleton and registration='closed' and not operator_ready) then
     raise exception 'Registration already configured';
   end if;
 end $preflight$;
 ${administration}
 ${state.replace('create function','create or replace function')}`:''}
 do $register$
 declare actual text;
 begin
   if current_user<>'postgres' or not (${checks.join(' and ')} )
    or not exists(select from rp17_private.refpro181_sealed where expiry>now() and digest=encode(sha256(sealed),'hex'))
    then raise exception 'Installation not verified'; end if;
   actual:=rp17_private.installation_state181();
   if actual is null then raise exception 'Production controls missing'; end if;
   ${bootstrap ? `insert into rp17_private.installation181(contract,fingerprint) values ('${contract}',actual);` :
   `update rp17_private.installation181 set contract='${contract}',fingerprint=actual,registered_at=statement_timestamp()
     where singleton and contract='${previous}'${upgradeAdministration?'':' and fingerprint=actual'};
    if not found then raise exception 'Unexpected predecessor or database drift'; end if;`}
   if public.refpro_install_check('${contract}',repeat('a',64)) is null
     then raise exception 'Installation verification failed'; end if;
 end $register$;
 notify pgrst,'reload schema';`;
}
