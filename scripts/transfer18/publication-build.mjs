import {readFile} from 'node:fs/promises';
const read=name=>readFile(new URL('../../supabase/release/'+name,import.meta.url),'utf8');
export async function publicationFiles(){
  return {contact:(await read('texte/kontakt.txt')).trim(),privacy:(await read('texte/datenschutz.txt')).trim(),
    beta:(await read('texte/nutzung.txt')).trim(),sql:await read('018-publish-legal.sql')};
}
// Read-only independent digest of the exact approved public copy. Never return the imprint.
export async function digestQuery(){
  const {contact,privacy,beta}=await publicationFiles();
  const quote=s=>"'"+s.replaceAll("'","''")+"'";
  return `with prepared as (select jsonb_build_object(
    'imprint',regexp_replace(legal->>'imprint','[a-z0-9._%+-]+@[a-z0-9.-]+[.][a-z]{2,}','kontakt@ref-pro.de','i'),
    'contact',${quote(contact)},'beta',${quote(beta)},'privacy',${quote(privacy)}) as doc
    from rp17_private.beta_settings where singleton and length(legal->>'imprint')>40
    and length(legal->>'imprint')-length(replace(legal->>'imprint','@',''))=1)
    select encode(sha256(convert_to(doc::text,'UTF8')),'hex') as approved_digest
    from prepared where length(doc::text)<23400 and not exists
    (select from jsonb_each_text(doc) f where position('kontakt@ref-pro.de' in f.value)=0
      or position('@' in replace(f.value,'kontakt@ref-pro.de',''))>0)`;
}
