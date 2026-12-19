// File-only step. Neither account IDs nor project data are returned.
export async function pairLocal({pgp,config,privateKey,archives}){
  const check=x=>{if(!x)throw Error('Closed')};
  const utf8=new TextEncoder(),decode=new TextDecoder('utf-8',{fatal:true});
  const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');
  const digest=x=>hash(utf8.encode(JSON.stringify(x)));
  check(archives.length===3);
  const pub=await pgp.readKey({armoredKey:config.operator});
  check(!pub.isPrivate() && privateKey.getFingerprint()===pub.getFingerprint());
  const values=[];
  for(const [index,binaryMessage] of archives.entries()){
    const message=await pgp.readMessage({binaryMessage});
    const {data}=await pgp.decrypt({message,decryptionKeys:privateKey,format:'binary'});
    try{
      check(await hash(data)===config.hashes[index]);
      values.push(JSON.parse(decode.decode(data)));
    }finally{data.fill(0)}
  }
  const [stage,prod,beta]=values;
  check(stage.schema===1 && stage.purpose==='staging-only-no-write-approval' &&
    JSON.stringify(stage.source)===JSON.stringify(config.hashes.slice(1)) &&
    stage.rows.length===4 && stage.decision===config.decision &&
    stage.approvalRecord===config.approvalRecord && stage.protected?.pin===config.protected &&
    stage.protected.files===9 && stage.protected.bytes===config.protectedBytes &&
    prod.project===config.live && beta.project===config.beta);
  const ids=stage.rows.map(row=>row.id);
  check(new Set(ids).size===4 && ids[0]===prod.tables['auth.users'][0].id);
  for(const [i,row] of stage.rows.entries()){
    const {id,ws,files}=row;
    check(await digest({id,ws,files})===row.batch && row.targetStatus===(i===3?'blocked':'active'));
    if(i)check(beta.tables['public.rp_users'].some(x=>x.id===id && x.status===row.targetStatus));
  }
  const commitment=await digest(['RefPro-018-accounts',config.scope,ids.slice(1),ids[3]]);
  const message=await pgp.createMessage({binary:utf8.encode('RefPro-018-pair-only-v1:'+config.scope+':'+commitment)});
  const signature=await pgp.sign({message,signingKeys:privateKey,detached:true});
  return {version:1,commitment,signature};
}
