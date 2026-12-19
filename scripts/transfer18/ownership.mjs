// Shared by the private offline reader and the server. Keep this function
// standalone so it can also be embedded in the network-free HTML build.
export function documentOwner(project,object,tables={}){
  const invalid=()=>{throw Error('Document assignment mismatch')};
  const match=/^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/v17\/([a-f0-9]{64})$/.exec(object.name);
  if(!match || object.bucket_id!=='rp-documents')invalid();
  const [,user,hash]=match;
  const records=tables['rp17_private.imported_documents_018']??[];
  const receipt=records.filter(r=>r.object_id===object.id);
  if(!receipt.length && object.owner_id===user && object.owner===user)return user;
  if(project!=='ricpnsfulcepzcseylnm' || object.owner!==null || object.owner_id!==null ||
     !object.id || records.length>3 || receipt.length!==1)invalid();
  const row=receipt[0],reservations=tables['rp17_private.transfer_018']??[];
  const held=reservations.filter(r=>r.hold===true);
  if(reservations.length!==3 || held.length!==1 || !/^[a-f0-9]{64}$/.test(row.batch) ||
     !reservations.every(r=>r.batch===row.batch) ||
     row.user_id!==user || row.hash!==hash || !Number.isSafeInteger(row.bytes) ||
     row.bytes<=0 || row.bytes!==object.metadata.size ||
     !tables['rp17_private.workspaces']?.some(w=>w.user_id===user) ||
     !tables['auth.users']?.some(u=>u.id===user) ||
     tables['rp17_private.preserved_documents_018']?.some(p=>p.object_id===object.id ||
       (p.user_id===user && p.hash===hash)))invalid();
  const byUser=records.filter(r=>r.user_id===user);
  if(held[0].id===user ? byUser.length!==1 :
    (byUser.length>2 || reservations.some(r=>r.id===user)))invalid();
  return user;
}
