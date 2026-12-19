import {sha,beta,live} from '../scripts/transfer18/prepare.mjs';
export const encode=x=>Buffer.from(JSON.stringify(x));
export const id=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
export function fixture({mime='application/pdf',limit=25}={}){
  const accounts=[id(1),id(2),id(3)],archives=[new Map(),new Map()];
  const rows=[id(0),...accounts].map((id,i)=>({id,ws:{db:{games:[]},files:{}},files:[],targetStatus:i===3?'blocked':'active'}));
  const inventory=[];
  const datasets=[live,beta].map((project,i)=>{
    const tables={'storage.buckets':[{id:'rp-documents',public:false,file_size_limit:52428800,allowed_mime_types:['application/pdf']}],
      'auth.users':[],'storage.objects':[],'public.rp_users':[],'auth.identities':[],'auth.mfa_factors':[],
      'rp17_private.workspaces':[],'rp17_private.beta_users':[],'rp17_private.library_access':[],
      'rp17_private.beta_deletion':[],'rp17_private.document_cleanup':[]};
    for (const [j,row] of rows.entries()){
      if(!i && j)continue;
      const uid=i&&!j?id(99):row.id,email='fixture'+j+'@example.invalid';
      tables['auth.users'].push({id:uid,email,email_confirmed_at:'confirmed',encrypted_password:'$2b$10$'+'a'.repeat(53)});
      tables['auth.identities'].push({user_id:uid,provider:'email'});
      tables['public.rp_users'].push({id:uid,email,status:row.targetStatus});
      tables['rp17_private.workspaces'].push({user_id:uid,snapshot:row.ws,revision:1});
      tables['rp17_private.beta_users'].push({id:uid,role:j?'beta':'admin',sync_state:'ok',storage_mib:limit,permissions:{}});
    }
    for(let n=0;n<(i?3:12);n++){
      const target=i&&n===2?3:0,owner=i&&!target?id(99):id(target);
      const bytes=Buffer.from([n,i,99]),hash=sha(bytes),path=owner+'/v17/'+hash;
      archives[i].set(path,bytes);
      if(!i && n<9)inventory.push([id(100+n),path,owner,bytes.length].join('|'));
      else rows[target].ws.files['game15:'+i+'-'+n]={hash,size:bytes.length};
      rows[target].files.push({path:id(target)+'/v17/'+hash,sha256:hash,size:bytes.length});
      tables['storage.objects'].push({owner_id:owner,owner,name:path,metadata:{size:bytes.length,mimetype:mime},bucket_id:'rp-documents'});
    }
    return encode({project,environment:i?'beta':'production',tables,format:'RefPro-Snapshot-1'});
  });
  for (const r of rows)r.batch=sha(encode({id:r.id,ws:r.ws,files:r.files}));
  const pins={tar:[sha('fixture tar 1'),sha('fixture tar 2')],accounts,blocked:id(3),choices:81,betaFinance:17,decision:sha('fixture'),approvalRecord:sha('proof'),
    protected:sha(inventory.join('\n')),current:datasets.map(sha)};
  const stage=encode({...pins,source:pins.current,rows,purpose:'staging-only-no-write-approval',schema:1,
    adminBefore:{revision:1,hash:sha(encode(JSON.parse(datasets[0]).tables["rp17_private.workspaces"][0].snapshot))}});
  pins.stage=sha(stage);
  return {input:{stage,current:datasets.slice(),reviewed:datasets,archives},pins};
}
