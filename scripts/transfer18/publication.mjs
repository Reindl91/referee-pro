// The approved source is in the frozen, verified Beta snapshot. Never export its contents.
import {ensure,sha,beta} from './prepare.mjs';
const address='kontakt@ref-pro.de';
export function publication(bytes,copy,expected) {
  const snapshot=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  const rows=snapshot.tables['rp17_private.beta_settings'];
  ensure(snapshot.project===beta && rows?.length===1 && rows[0].singleton===true);
  const old=rows[0].legal.imprint;
  ensure(typeof old==='string' && old.length>40 && old.split('@').length===2);
  const imprint=old.replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i,address);
  const fields={imprint,contact:copy.contact,privacy:copy.privacy,beta:copy.beta};
  ensure(Object.values(fields).every(s=>typeof s==='string' && s.includes(address) &&
    !s.replaceAll(address,'').includes('@') &&
    !/Entwurf|Erhaltungsnachweis|Gültig ab|[a-f0-9]{64}|PRIVATE KEY|Betatest/i.test(s)));
  // jsonb key order for this fixed set of plain strings, UTF-8 byte length then name.
  const canonical='{'+['beta','contact','imprint','privacy'].map(k=>JSON.stringify(k)+': '+JSON.stringify(fields[k])).join(', ')+'}';
  ensure(canonical.length<23400 && sha(canonical)===expected);
  return async q=>{
    // Only the new, empty release row may be initialized.
    await q`select set_config('refpro.publication','approved-0.18.0',true),
      set_config('refpro.previous_digest',${sha('{}')},true),
      set_config('refpro.copy_digest',${expected},true),
      set_config('refpro.public_copy',${canonical},true)`;
    await q.unsafe(copy.sql);
    const [row]=await q`select registration='closed' and not operator_ready
      and legal->>'contact'=${fields.contact} and legal->>'imprint'=${imprint}
      and right(legal->>'privacy',length(${fields.privacy}::text))=${fields.privacy}
      and right(legal->>'beta',length(${fields.beta}::text))=${fields.beta} as ok
      from rp17_private.beta_settings where singleton`;
    ensure(row?.ok===true);
  };
}
