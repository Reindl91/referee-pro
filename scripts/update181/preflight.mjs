// Run inside the private operations environment. Output is a digest, never an archive or SQL content.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
const sql=async file=>readFile(new URL('../../supabase/release/'+file,import.meta.url),'utf8');
const ensure=v=>{if(!v)throw Error('Datenbankfreigabe fehlt oder Stand abweichend')};
export const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function requireOpenTarget(client){
  const {rows:[state]}=await client.query(await readFile(new URL('./access-check.sql',import.meta.url),'utf8'));
  ensure(['auth_unfrozen','workspace_unfrozen','active_check_granted','profile_granted'].every(key=>state?.[key]===true));
}
// Within the approved private update transaction only. Never replace an unrelated job.
export async function ensureScheduler(client){
  const {rows:[state]}=await client.query(`select installed_version is not null as installed,
    current_setting('cron.database_name',true)=current_database() as local_db,
    lower(coalesce(current_setting('cron.timezone',true),'gmt')) in ('utc','gmt','etc/utc') as utc
    from pg_catalog.pg_available_extensions where name='pg_cron'`);
  ensure(state?.local_db===true && state.utc===true);
  if(!state.installed)await client.query('create extension pg_cron');
  const {rows:[job]}=await client.query("select count(*) as n from cron.job where jobname='refpro-181-purge'");
  ensure(Number(job.n)===0);
}
export async function prepareUsage(client,expectedLegalHash,privacy,approvedHash){
  // Dedicated TLS connection, transaction and encrypted backup are managed by the caller.
  const {rows:[state]}=await client.query("select encode(sha256(convert_to(legal::text,'UTF8')),'hex') as digest,registration,legal->>'privacy' as previous from rp17_private.beta_settings where singleton for update");
  ensure(state.registration==='closed'&&state.digest===expectedLegalHash && hash(privacy)===approvedHash &&
    privacy.includes('14 Kalendertage') && privacy.includes('kontakt@ref-pro.de') && !privacy.includes('Gültig ab'));
  const {rows:[info]}=await client.query("select exists(select from pg_extension where extname='pg_cron') as cron, to_regclass('rp17_private.usage_day') is not null as installed");
  ensure(info.cron && !info.installed);
  const setup=await sql('0181-enable-usage.psql');
  const usage=await sql('0181-usage.sql');
  const install=setup.slice(setup.indexOf('do $$'),setup.lastIndexOf('commit;')).replace('\\ir 0181-usage.sql',()=>usage);
  ensure(install.includes('create table rp17_private.usage_day')&&install.includes('cron.schedule('));
  await client.query("set local refpro.usage_approved='0.18.1'");
  await client.query(install);
  const {rows:[job]}=await client.query("select count(*) as n from cron.job where active and jobname='refpro-181-purge' and database=current_database() and schedule='0 22,23 * * *' and command='select rp17_private.usage_purge()'");
  ensure(Number(job.n)===1);
  const updated=await client.query("update rp17_private.beta_settings set legal=jsonb_set(legal,'{privacy}',to_jsonb('Gültig ab '||to_char(clock_timestamp() at time zone 'Europe/Berlin','DD.MM.YYYY HH24:MI:SS')||E' Uhr (Europe/Berlin)\\n\\n'||$1::text)) where singleton and registration='closed' returning length(legal::text) as size",[privacy]);
  ensure(updated.rows.length===1&&updated.rows[0].size<=24000);
}

// For additive 0.18.1 changes only. No auth, game, workspace or Storage writes.
// vault stores ciphertext in private durable storage and must implement expiry.
export async function snapshotScope(client,pgp,operator,operatorDigest,vault){
  const key=await recipient(pgp,operator,operatorDigest);
  const {rows:[row]}=await client.query("select legal,registration from rp17_private.beta_settings where singleton and registration='closed' for update");
  ensure(row);
  await client.query('lock table rp17_private.library_entries in share row exclusive mode');
  const {rows:library}=await client.query("select id,content,encode(attachment,'base64') as pdf from rp17_private.library_entries order by id");
  const createdAt=new Date().toISOString();
  const payload=Buffer.from(JSON.stringify({format:'refpro-181-delta-1',createdAt,...row,library}));
  return seal(pgp,key,vault,payload,createdAt,'RefPro-0181-Bestand.json');
}
async function recipient(pgp,operator,operatorDigest){
  ensure(hash(operator)===operatorDigest);
  const key=await pgp.readKey({armoredKey:operator});
  ensure(!key.isPrivate());
  return key;
}
async function seal(pgp,key,vault,payload,createdAt,filename){
  const config={preferredSymmetricAlgorithm:pgp.enums.symmetric.aes256};
  let sessionKey;
  try{
    sessionKey=await pgp.generateSessionKey({encryptionKeys:key,config});
    ensure(sessionKey.algorithm==='aes256');
    const message=await pgp.createMessage({binary:payload,filename});
    const sealed=await pgp.encrypt({message,encryptionKeys:key,sessionKey,format:'binary',config});
    const digest=hash(sealed);
    const expiresAt=new Date(Date.parse(createdAt)+30*86400000).toISOString();
    await vault.putIfAbsent(digest,sealed,expiresAt);
    const stored=await vault.read(digest);
    ensure(hash(stored)===digest);
    const packet=await pgp.readMessage({binaryMessage:stored});
    const ids=packet.getEncryptionKeyIDs();
    ensure(ids.length===1 && ids[0].equals((await key.getEncryptionKey()).getKeyID()));
    const {data}=await pgp.decrypt({message:packet,sessionKeys:sessionKey,format:'binary'});
    try{ensure(hash(data)===hash(payload))}finally{data.fill(0)}
    return {digest,createdAt,expiresAt};
  }finally{payload.fill(0);sessionKey?.data.fill(0)}
}

// Only in the private operator runtime, after the protected job verified the live domain.
// Serialize raw JSONB inside PostgreSQL so big integers and numeric values survive a restore.
// Slow encryption/storage happens without blocking users. A concurrent write invalidates the receipt.
export async function activateBackfill({target,pgp,operator,operatorDigest,vault,approval,verifyRelease}){
  const {assertDatabase}=await import('./library.mjs');
  const {schemaDigest}=await import('./release.mjs');
  assertDatabase(target,'ricpnsfulcepzcseylnm');
  ensure(approval?.action==='start-0181' && approval.project==='ricpnsfulcepzcseylnm' &&
    /^[a-f0-9]{40}$/.test(approval.commit) && typeof approval.reports==='boolean' &&
    approval.expires>Date.now() && approval.expires<=Date.now()+900000 &&
    approval.schema===await schemaDigest('enabled',approval.easyref));
  const verify=async()=>{
    const live=await verifyRelease();
    ensure(live.version==='0.18.1' && live.domain==='ref-pro.de' && live.commit===approval.commit &&
      live.schema===approval.schema && live.ready===true && live.results===true &&
      (!approval.reports || live.reportVerified===true && live.crewAuthorized===true));
  };
  await verify();
  const key=await recipient(pgp,operator,operatorDigest);
  const rowsSql="select coalesce(jsonb_agg(to_jsonb(w) order by w.user_id),'[]'::jsonb) as records from rp17_private.workspaces w";
  const fingerprint="encode(sha256(convert_to(records::text,'UTF8')),'hex')";
  try{
    const createdAt=new Date().toISOString();
    const {rows:[state]}=await target.query(`select ${fingerprint} as digest,
      convert_to(jsonb_build_object('format','refpro181-workspaces-1','created',$1::text,'rows',records)::text,'UTF8') as payload
      from (${rowsSql}) s where jsonb_array_length(records)>0
      and exists(select from rp17_private.result_control181 where singleton and not enabled and not reports)`,[createdAt]);
    ensure(state?.payload instanceof Uint8Array);
    const receipt=await seal(pgp,key,vault,state.payload,createdAt,'RefPro-0181-Arbeitsbereiche.json');
    await verify();
    await target.query('begin');
    try{
      await target.query("set local lock_timeout='3s'");
      await target.query("set local statement_timeout='10s'");
      await requireOpenTarget(target);
      await target.query('lock table rp17_private.workspaces in share mode');
      const changed=await target.query(`update rp17_private.result_control181 set enabled=true,reports=$1
        where singleton and not enabled and not reports
        and exists(select from rp17_private.beta_settings where singleton and registration='closed')
        and (select ${fingerprint} from (${rowsSql}) s)=$2 returning enabled,reports`,[approval.reports,state.digest]);
      ensure(approval.expires>Date.now() && changed.rows.length===1 && changed.rows[0].enabled===true &&
        changed.rows[0].reports===approval.reports);
      await target.query('commit');
      return receipt;
    }catch{
      await target.query('rollback').catch(()=>{});
      throw Error();
    }
  }catch{throw Error('Nachholung privat prüfen. Keine automatische Wiederholung.')}
}
export async function applyPrivateUpdate({target,pgp,operator,operatorDigest,vault,approval,privacy,records}){
  const {schemaDigest}=await import('./release.mjs');
  const {assertDatabase,insertLibrary,requireCompleteLibrary}=await import('./library.mjs');
  assertDatabase(target,'ricpnsfulcepzcseylnm');
  requireCompleteLibrary(records);
  ensure(approval?.action==='install-0181' && approval.schema===await schemaDigest('enabled',approval.easyref) &&
    approval.project==='ricpnsfulcepzcseylnm' && approval.expires>Date.now() && approval.expires<=Date.now()+900000);
  ensure(approval.library===hash(JSON.stringify(records)) && records.every(r=>r.content.published===false));
  await target.query('begin');
  try{
    await target.query("set local lock_timeout='3s'");
    await target.query("set local idle_in_transaction_session_timeout='30s'");
    await requireOpenTarget(target);
    const receipt=await snapshotScope(target,pgp,operator,operatorDigest,vault);
    await ensureScheduler(target);
    await prepareUsage(target,approval.previous,privacy,approval.privacy);
    for(const file of ['0181-results.sql','0181-results-role.sql','0181-history.sql']){
      const additions=await sql(file);
      ensure(additions.startsWith('begin;') && additions.trimEnd().endsWith('commit;'));
      await target.query(additions.slice(6,additions.lastIndexOf('commit;')));
    }
    const result=await insertLibrary(target,records);
    ensure(approval.expires>Date.now());
    await target.query('commit');
    return {receipt,result,libraryReceipt:{batch:result.batch,inserted:result.inserted,
      schema:approval.schema,library:approval.library,project:approval.project}};
  } catch {
    await target.query('rollback').catch(()=>{});
    throw Error('Stand privat prüfen. Keine automatische Wiederholung.');
  }
}

// Separate from the installation and from account grants. Re-read the pinned
// source in the private environment and verify the actual deployed release.
export async function publishApprovedLibrary({target,source,privateDir,libraryReceipt,commit,verifyRelease}){
  const {assertDatabase,readDrafts,publishInserted}=await import('./library.mjs');
  const {schemaDigest}=await import('./release.mjs');
  assertDatabase(target,'ricpnsfulcepzcseylnm');
  ensure(libraryReceipt?.project==='ricpnsfulcepzcseylnm' && /^[a-f0-9]{40}$/.test(commit) &&
    libraryReceipt.schema===await schemaDigest('enabled','disabled'));
  if(libraryReceipt.inserted===0 && libraryReceipt.batch===null)return {published:0,retained:7};
  ensure(Number.isInteger(libraryReceipt.inserted) && libraryReceipt.inserted>0 && libraryReceipt.inserted<=7);
  const records=await readDrafts(source,privateDir);
  ensure(records.every(r=>r.review===false) && hash(JSON.stringify(records))===libraryReceipt.library);
  const live=await verifyRelease();
  ensure(live.domain==='ref-pro.de' && live.version==='0.18.1' && live.commit===commit &&
    live.schema===libraryReceipt.schema && live.ready===true && live.results===true);
  await target.query('begin');
  try{
    await target.query("set local lock_timeout='3s'");
    await target.query("set local statement_timeout='10s'");
    await requireOpenTarget(target);
    const state=await target.query("select 1 from rp17_private.beta_settings where singleton and registration='closed' for share");
    ensure(state.rows.length===1);
    await target.query('lock table rp17_private.library_entries in share row exclusive mode');
    const published=await publishInserted(target,records,libraryReceipt.batch);
    ensure(published<=libraryReceipt.inserted);
    await target.query('commit');
    return {published,retained:records.length-published};
  }catch{
    await target.query('rollback').catch(()=>{});
    throw Error('Bibliotheksstatus privat prüfen. Keine automatische Wiederholung.');
  }
}
