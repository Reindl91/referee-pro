// Consume the in-memory TAR format of the approved RefPro backup helper.
// No filesystem extraction, symlinks, extensions, alternate roots or extra files.
import {documentOwner} from './ownership.mjs';
import {sha,ensure,live,beta} from './prepare.mjs';
const utf8=new TextDecoder('utf-8',{fatal:true});
const field=(header,start,n)=>utf8.decode(header.subarray(start,start+n)).replace(/\0+$/,'').trim();
function octal(h,start,n){
  const value=field(h,start,n).replace(/\0+$/,'');
  ensure(/^[0-7]+$/.test(value));
  return Number.parseInt(value,8);
}
export function archive(bytes,project,expectedDigest,objects,tables){
  ensure(bytes instanceof Uint8Array && bytes.length%512===0 && bytes.length<=32*1024*1024 &&
    sha(bytes)===expectedDigest && [live,beta].includes(project));
  const members=new Map(),output=new Map();
  let pos=0;
  while(pos+512<=bytes.length){
    const header=bytes.subarray(pos,pos+512);
    if(!header.some(Boolean))break;
    const name=field(header,0,100), size=octal(header,124,12);
    ensure(header[156]===48 && !header.subarray(345,500).some(Boolean) &&
      /^(objects\/[0-9]{5}|manifest\.json)$/.test(name) && !members.has(name) &&
      header.reduce((sum,b,i)=>sum+(i>=148&&i<156?32:b),0)===octal(header,148,8));
    pos+=512;
    ensure(size>0 && pos+size<=bytes.length && members.size<=objects.length);
    members.set(name,bytes.subarray(pos,pos+size));
    pos+=Math.ceil(size/512)*512;
  }
  ensure(bytes.length-pos>=1024 && !bytes.subarray(pos).some(Boolean) && members.has('manifest.json'));
  const manifest=JSON.parse(utf8.decode(members.get('manifest.json')));
  members.delete('manifest.json');
  ensure(manifest.project===project && manifest.bucket==='rp-documents' &&
    manifest.objects.length===objects.length && members.size===objects.length);
  for(const entry of manifest.objects){
    const data=members.get(entry.archiveMember);
    const target=objects.find(o=>o.name===entry.name);
    ensure(data && !output.has(entry.name) && target && target.id===entry.id &&
      documentOwner(project,target,tables)===entry.owner_id &&
      entry.name===entry.owner_id+'/v17/'+entry.sha256 && target.metadata.size===data.length &&
      entry.size===data.length && sha(data)===entry.sha256);
    output.set(entry.name,data);
    members.delete(entry.archiveMember);
  }
  ensure(!members.size);
  return output;
}
export function unpack({current,reviewed,stage,tar},pins){
  const archives=[live,beta].map((project,i)=>{
    ensure(sha(current[i])===pins.current[i]);
    const snap=JSON.parse(utf8.decode(current[i]));
    ensure(snap.project===project);
    return archive(tar[i],project,pins.tar[i],snap.tables['storage.objects'].filter(x=>x.bucket_id==='rp-documents'),snap.tables);
  });
  return {current,reviewed,stage,archives};
}
