// Server-only pre-import export. No database rows or object names in status output.
import {Buffer} from 'node:buffer';
import {live,beta,sha,ensure} from './prepare.mjs';
import {archive} from './archive.mjs';
import {documentOwner} from './ownership.mjs';

function member(name,bytes){
  const header=Buffer.alloc(512);
  const octal=(n,len)=>n.toString(8).padStart(len-1,'0')+'\0';
  header.write(name,0);
  header.write(octal(384,8),100);header.write(octal(0,8),108);header.write(octal(0,8),116);
  header.write(octal(bytes.length,12),124);header.write(octal(0,12),136);
  header.fill(32,148,156);header[156]=48;header.write('ustar\x0000',257);
  header.write(octal(header.reduce((n,x)=>n+x,0),7)+' ',148);
  return [header,bytes,Buffer.alloc((512-bytes.length%512)%512)];
}

async function protect(pgp,key,bytes,filename){
  const config={preferredCompressionAlgorithm:pgp.enums.compression.uncompressed,
    preferredSymmetricAlgorithm:pgp.enums.symmetric.aes256,aeadProtect:false};
  const sessionKey=await pgp.generateSessionKey({encryptionKeys:key,config});
  try{
    ensure(sessionKey.algorithm==='aes256');
    const message=await pgp.createMessage({binary:new Uint8Array(bytes),filename});
    const sealed=await pgp.encrypt({message,encryptionKeys:key,sessionKey,format:'binary',config});
    const packet=await pgp.readMessage({binaryMessage:sealed}),ids=packet.getEncryptionKeyIDs();
    ensure(ids.length===1 && ids[0].equals((await key.getEncryptionKey()).getKeyID()));
    const recovered=await pgp.decrypt({message:packet,sessionKeys:sessionKey,format:'binary'});
    try{ensure(sha(recovered.data)===sha(bytes))}finally{recovered.data.fill(0)}
    return {encrypted:sealed,clearDigest:sha(bytes),digest:sha(sealed)};
  }finally{sessionKey.data.fill(0)}
}

export async function exportCutoff({project,operator,operatorDigest,pgp,readSnapshot,readObject,
    stillFrozen,expectedInventory}){
  ensure([live,beta].includes(project) && sha(operator)===operatorDigest && await stillFrozen()===true);
  const key=await pgp.readKey({armoredKey:operator});
  ensure(!key.isPrivate());
  const env=project===live?'production':'beta';
  const db=await readSnapshot(),parts=[];
  let tar;
  try{
    const doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(db)),t=doc.tables;
    ensure(doc.project===project && doc.environment===env && doc.format==='RefPro-Snapshot-1' &&
      doc.catalog.functions.length && doc.catalog.columns.length && !t['auth.mfa_factors'].length &&
      t['auth.users'].length===(project===live?1:4) && !t['rp17_private.transfer_018'] &&
      t['storage.buckets'].some(b=>b.id==='rp-documents' && b.public===false));
    const objects=t['storage.objects'].filter(o=>o.bucket_id==='rp-documents')
      .sort((a,b)=>a.name<b.name?-1:1);
    ensure(objects.length===(project===live?12:3) && objects.length===t['storage.objects'].length);
    const rows=objects.map(o=>[o.id,o.name,o.metadata.size,documentOwner(project,o,t)].join('|'));
    ensure(sha(rows.join('\n'))===expectedInventory);
    const refs=new Set();
    for(const w of t['rp17_private.workspaces']){
      for(const f of Object.values(w.snapshot.files)){
        const path=w.user_id+'/v17/'+f.hash;
        ensure(objects.some(o=>o.name===path && o.metadata.size===f.size));
        refs.add(path);
      }
    }
    ensure(objects.filter(o=>!refs.has(o.name)).length===(project===live?9:0));
    const manifest={project,bucket:'rp-documents',objects:[]};
    for(const [index,o] of objects.entries()){
      ensure(o.owner===o.owner_id && t['auth.users'].some(u=>u.id===o.owner_id) &&
        t['rp17_private.workspaces'].some(w=>w.user_id===o.owner_id));
      const data=await readObject(o.name,o.metadata),hash=sha(data);
      ensure(data.length===o.metadata.size && o.name===o.owner_id+'/v17/'+hash);
      const archiveMember='objects/'+String(index+1).padStart(5,'0');
      parts.push(...member(archiveMember,data));
      manifest.objects.push({id:o.id,name:o.name,archiveMember,size:data.length,sha256:hash,
        owner_id:o.owner_id,metadata:o.metadata});
    }
    parts.push(...member('manifest.json',Buffer.from(JSON.stringify(manifest))),Buffer.alloc(1024));
    tar=Buffer.concat(parts);
    ensure(archive(tar,project,sha(tar),objects,t).size===objects.length);
    const again=await readSnapshot();
    try{ensure(sha(again)===sha(db))}finally{again.fill(0)}
    const database=await protect(pgp,key,db,env+'-database.json');
    const storage=await protect(pgp,key,tar,env+'-storage.tar');
    ensure(await stillFrozen()===true);
    return {database,storage};
  }finally{db.fill(0);tar?.fill(0);for(const b of parts)b.fill(0)}
}
