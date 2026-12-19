// Bound parameters only. Source and target are separate TLS connections in the operator environment.
// Never emit contacts or attachment contents. Caller controls the transaction and publication.
import {createHash} from 'node:crypto';
const digest=b=>createHash('sha256').update(b).digest('hex');
const check=b=>{if(!b)throw Error('Bibliotheksprüfung fehlgeschlagen')};
// Public association forms in their verified order. No contact data in this manifest.
const formDigests=[
  "9450adf5fa693a97f178fb5869c6f636756c3a07a1cfb94afad228b629351829",
  "a3670ba53cbdda9a073dcd567b2efa9e261f8128b176a00544b17c9b552ec4d6",
  "56a84a11a355104bdf12e5fd82515e31b2d284ed3d305108a99da79dfaf37fb2"
];
const titles=['SpD-Zusatzmeldung · DEB-Spielnotiz','5 + SpD-Zusatzmeldung · DEB-Spielnotiz','SpD-Zusatzmeldung · BEV-Spielnotiz'];
// Owner-confirmed 2026/27 sources. Only an aggregate digest belongs in the repository.
const approvedManifest='0de035cc3590868888e486b09aeb9ee3444a4c7d86b38b851f01c036f8f3cf5c';
export function checkManifest(pins,forms) {
  check(digest(JSON.stringify({season:'2026/27',pins,forms}))===approvedManifest);
}
export function requireCompleteLibrary(records){
  check(records.length===7 && new Set(records.map(r=>r.id)).size===7 && records.every(r=>r.content.published===false));
  const beta=records.filter(r=>!r.pdf && r.content.scope==='DEB');
  check(beta.length===4 && beta.filter(r=>r.content.kind==='contact').length===3 &&
    beta.filter(r=>r.content.kind==='link').length===1);
  formDigests.forEach((hash,i)=>{
    const row=records.find(r=>r.id==='60d60cc6-f165-49ce-a982-f6ea88a0400'+i);
    check(row?.pdf && digest(row.pdf)===hash && row.content.title===titles[i] && row.content.kind==='document' &&
      row.content.category==='Zusatzmeldungen' && row.content.scope===(i===2?'BEV':'DEB'));
  });
  return records;
}
export async function stageLibrary(source,pins,forms) {
  const {rows}=await source.query(`select id, content, encode(sha256(convert_to(content::text,'UTF8')),'hex') as digest
    from rp17_private.library_entries where content->>'scope'='DEB' and content->>'published'='true'
      and attachment is null and content->>'kind' in ('contact','link')`);
  check(pins.length===4 && new Set(pins.map(x=>x.id)).size===4);
  const records=pins.map(pin=>{
    const row=rows.find(r=>r.id===pin.id);
    check(row && row.digest===pin.digest && row.content.scope==='DEB' && row.content.published===true);
    const c=row.content;
    if(pin.type==='link'){
      const url=new URL(c.url);
      check(c.kind==='link' && url.origin==='https://survey.questionstar.com' && !url.username && !url.password && /spielnotiz/i.test(c.title));
    } else check(['confirmed','review'].includes(pin.type)&&c.kind==='contact' && /\d{6}/.test(String(c.mobile).replace(/\D/g,'')));
    return {id:pin.id,content:{...c,published:false},review:pin.type==='review',pdf:null};
  });
  for(const [i,{bytes,sha256}] of forms.entries()){
    check(i<3 && digest(bytes)===sha256 && bytes.length<=2097152 && bytes.subarray(0,5).toString()==='%PDF-' &&
      !/\/(JavaScript|JS\b|Launch|EmbeddedFile|OpenAction)/.test(bytes.toString('latin1')));
    records.push({id:'60d60cc6-f165-49ce-a982-f6ea88a0400'+i,review:true,pdf:bytes,
      content:{kind:'document',scope:i===2?'BEV':'DEB',category:'Zusatzmeldungen',published:false,
        title:titles[i],
        fileName:'Spielnotiz-'+i+'.pdf',note:'Spieldauer-Disziplinarstrafe · Zusatzmeldung'}});
  }
  return records;
}
export async function insertLibrary(target,records) {
  // Run inside a single transaction. Neither publishing nor granting access is an import side effect.
  await target.query('lock table rp17_private.library_entries in share row exclusive mode');
  let inserted=0, batch=null;
  for(const r of records){
    check(r.content.published===false && ['DEB','BEV'].includes(r.content.scope));
    const result=await target.query(`insert into rp17_private.library_entries(id,content,attachment)
      select $1::uuid,$2::jsonb,$3::bytea where not exists
      (select from rp17_private.library_entries where id=$1 or
        (content->>'kind'=$2::jsonb->>'kind' and (lower(trim(content->>'title'))=lower(trim($2::jsonb->>'title'))
         or (content->>'url'<>'' and content->>'url'=$2::jsonb->>'url')
         or (content->>'mobile'<>'' and regexp_replace(content->>'mobile','[^0-9]','','g')=regexp_replace($2::jsonb->>'mobile','[^0-9]','','g'))
         or attachment=$3))) on conflict(id) do nothing returning xmin::text as batch`,[r.id,JSON.stringify(r.content),r.pdf]);
    if(result.rows.length){
      batch??=result.rows[0].batch;
      check(batch===result.rows[0].batch);
    }
    inserted+=result.rows.length;
  }
  const {rows:[info]}=await target.query('select coalesce(sum(octet_length(attachment)),0) as total from rp17_private.library_entries');
  check(Number(info.total)<=20971520);
  return {inserted,skipped:records.length-inserted,batch};
}

// Called in the protected post-release transaction. Even an edit followed by
// a manual reversion changes xmin. Never republish an operator-hidden entry.
export async function publishInserted(target,records,batch) {
  check(typeof batch==='string' && /^[1-9]\d{0,9}$/.test(batch));
  let published=0;
  for(const r of records){
    check(r.content.published===false && ['DEB','BEV'].includes(r.content.scope));
    const result=await target.query(`update rp17_private.library_entries
      set content=jsonb_set(content,'{published}','true'::jsonb)
      where id=$1::uuid and xmin::text=$2 and content=$3::jsonb
        and attachment is not distinct from $4::bytea
        and content->>'scope' in ('DEB','BEV') and content->'published'='false'::jsonb
      returning 1`,[r.id,batch,JSON.stringify(r.content),r.pdf]);
    published+=result.rows.length;
  }
  return published;
}

// No embedded database keys or source rows. Connections must be dedicated clients, not a pool.
export function assertDatabase(client,ref){
  const options=client.connectionParameters;
  check(options && options.database==='postgres' && client.connection?.stream?.authorized===true &&
    options.ssl && options.ssl.rejectUnauthorized!==false &&
    (options.host==='db.'+ref+'.supabase.co' || (options.host?.endsWith('.pooler.supabase.com') &&
     options.user?.endsWith('.'+ref) && Number(options.port)===5432)));
}
export async function readDrafts(source,privateDir) {
  assertDatabase(source,'ltvfbktnretrccmqotbv');
  const {readFile}=await import('node:fs/promises');
  const {join}=await import('node:path');
  const read=file=>readFile(join(privateDir,file));
  const pins=JSON.parse(await read('verified-source.json'));
  const hashes=JSON.parse(await read('form-pins.json'));
  checkManifest(pins,hashes);
  const forms=await Promise.all(hashes.map(async (sha256,i)=>({bytes:await read('form'+i+'.pdf'),sha256})));
  let records;
  await source.query('begin read only');
  try {records=await stageLibrary(source,pins,forms)}
  finally {await source.query('rollback')}
  return requireCompleteLibrary(records).map(r=>({...r,review:false}));
}
