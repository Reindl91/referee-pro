import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {publication} from '../scripts/transfer18/publication.mjs';
import {digestQuery,publicationFiles} from '../scripts/transfer18/publication-build.mjs';
import {beta} from '../scripts/transfer18/prepare.mjs';
test('operator imprint is preserved, pinned and only published to an empty closed target',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`create schema rp17_private;
    create table rp17_private.beta_settings(singleton bool,registration text,operator_ready bool,legal jsonb);
    insert into rp17_private.beta_settings values(true,'closed',false,'{}');`);
    const imprint='Fiktives Impressum\nBeispielstraße 18\nKontakt alt@example.invalid';
    const old={imprint};
    await db.query('update rp17_private.beta_settings set legal=$1',[old]);
    const [{approved_digest}]=(await db.query(await digestQuery())).rows;
    const source=Buffer.from(JSON.stringify({project:beta,tables:{'rp17_private.beta_settings':[{singleton:true,legal:old}]}}));
    const files=await publicationFiles();
    assert.throws(()=>publication(source,{...files,privacy:files.privacy+' abweichend'},approved_digest));
    const publish=publication(source,files,approved_digest);
    const apply=()=>db.transaction(async tx=>{
      const q=async(strings,...args)=>(await tx.query(strings.reduce((s,v,i)=>s+(i?'$'+i:'')+v,''),args)).rows;
      q.unsafe=s=>tx.exec(s);
      await publish(q);
    });
    await assert.rejects(apply,{code:'55000'});
    await db.exec("update rp17_private.beta_settings set legal='{}'");
    await apply();
    await assert.rejects(apply,{code:'55000'});
    const [{legal}]=(await db.query('select legal from rp17_private.beta_settings')).rows;
    assert.equal(legal.imprint,imprint.replace('alt@example.invalid','kontakt@ref-pro.de'));
    assert.match(legal.privacy,/^Gültig ab/);
    assert.ok(Object.values(legal).every(x=>x.includes('kontakt@ref-pro.de')));
  }finally{await db.close()}
});
