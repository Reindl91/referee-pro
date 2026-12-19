// Verification only. No credentials, writes, or remote connections.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';

const sha=value=>createHash('sha256').update(value).digest('hex');
const steps=[
  '202612100002_refpro_beta','202612100003_refpro_beta_invitations',
  '202612110001_refpro_018_activity','20261211083134_privacy_release',
  '20261211085904_closed_beta_retention','20261211094722_refpro_storage_preflight_content_length',
  '202612140001_refpro_library','202612140002_refpro_approval_mail',
  '202612150001_refpro_ddl_hook_grants','202612170001_retire_legacy_writes'
];

// Locate a single known-good version from provider metadata before any switch or rollback.
// If either side has moved since preflight, do not automatically select a replacement.
export function rollbackTargets(check,pages,workers) {
  const match=(items,expected,identify)=>{
    if (!/^[a-f0-9]{64}$/.test(expected ?? '')) throw Error('Missing rollback fingerprint');
    const hits=items.filter(item=>item?.id && sha(identify(item))===expected);
    if(hits.length!==1)throw Error('Missing or ambiguous rollback version');
    return hits[0];
  };
  if(check.SERVICE_STATE!=='matched')throw Error('Check the production service binding');
  const pagesTarget=match(pages.filter(d=>d.environment==='production' && d.latest_stage?.status==='success'),
    check.PAGES_CHECK,d=>d.id);
  const worker=match(workers.filter(w=>w.versions?.length),check.WORKER_CHECK,
    w=>w.id+'|'+JSON.stringify(w.versions));
  return {pages:pagesTarget.id,worker:worker.id,versions:structuredClone(worker.versions)};
}

// Shared, ordered migration sources. Never install the baseline twice.
export async function followupBlocks() {
  const sources=[...steps.map(id=>'migrations/'+id+'.sql'),'release/018-preserve-documents.sql'];
  const sql=[];
  for(const name of sources) {
    const raw=await readFile(new URL('../supabase/'+name,import.meta.url),'utf8');
    const block=raw.replace(/^begin;[ \t]*$/im,'').replace(/^commit;[ \t]*$/im,'');
    if(/^\s*(?:commit|rollback|begin|end transaction|start transaction)\s*;/im.test(block))
      throw Error('Unexpected transaction boundary in '+name);
    sql.push('-- '+name+' '+sha(raw)+'\n'+block);
  }
  return sql;
}

// Isolated rehearsal only. Never change its transaction boundary for live use.
export async function rehearsalSQL() {
  const sql=await followupBlocks();
  return [
    "begin; set local lock_timeout='5s';",
    "do $$ begin if to_regclass('rp17_private.workspaces') is null or to_regclass('rp17_private.beta_settings') is not null then raise exception 'Unexpected baseline'; end if; end $$;",
    ...sql,
    "do $$ begin if not public.rp18_preservation_ready() or (public.rp17_beta_public()->>'registration') is distinct from 'closed' then raise exception 'Release gate failed'; end if; end $$;",
    'rollback;'
  ].join('\n');
}
