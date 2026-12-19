// Local build only. Store both outputs outside Git in the private work area.
import {readFile,writeFile,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {scripts} from './bundle.mjs';
import {ensure,live,beta,sha} from './prepare.mjs';
const require=createRequire(new URL('../../tests/package.json',import.meta.url));
const pgp=require('openpgp');
const lib=await readFile(join(require.resolve('openpgp'),'../../openpgp.min.js'),'utf8');
const src=async name=>readFile(new URL('./'+name,import.meta.url),'utf8');
const base=await realpath(process.argv[2]),dir=await realpath(process.argv[3]);
const root=await realpath(fileURLToPath(new URL('../../',import.meta.url)));
for(const p of [base,dir])ensure(p!==root && !p.startsWith(root+'/'));
const read=name=>readFile(join(base,name));
const json=async name=>JSON.parse(await read(name));
const out=(name,data)=>writeFile(join(dir,name),data,{mode:0o600,flag:'wx'});
const operator=(await read('recipient.asc')).toString();
ensure((await read('web/seal.cjs')).toString().includes("'"+sha(operator)+"'"));
const publicKey=await pgp.readKey({armoredKey:operator});
ensure(!publicKey.isPrivate());
const id=(await publicKey.getEncryptionKey()).getKeyID();
const archives=[],hashes=[];
for(const suffix of ['Staging.json','production-database.json','beta-database.json']){
  const name='RefPro-Bereit-1712-'+suffix+'.pgp';
  const proof=await json(name+'.json'),bytes=await read('delivery/'+name);
  ensure(proof.sha256===sha(bytes) && proof.bytes===bytes.length);
  const keys=(await pgp.readMessage({binaryMessage:bytes})).getEncryptionKeyIDs();
  ensure(keys.length===1 && keys[0].equals(id));
  archives.push(bytes.toString('base64'));hashes.push(proof.plainSHA256);
}
const sql=await scripts();
const inventory=(await json('live/retention-ref.json')).inventory;
ensure(inventory.files===9 && Number.isSafeInteger(inventory.bytes) && /^[a-f0-9]{64}$/.test(inventory.pin));
const release={live,beta,hashes,scripts:sha(JSON.stringify(sql)),operatorDigest:sha(operator),
  decision:sha(await read('generalprobe/selection.json')),approvalRecord:sha(await read('live/compare.json')),
  protected:inventory.pin,protectedBytes:inventory.bytes,run:randomBytes(24).toString('hex')};
const config={...release,scope:sha(JSON.stringify(release)),operator,expires:Date.now()+86400000};
const actions=`'use strict';
if(location.protocol!=='file:' || window!==window.top || !crypto.subtle)throw Error('Local only');
const by=id=>document.getElementById(id);
const config=${JSON.stringify(config)};
${(await src('pair-local.mjs')).replace('export async function','async function')}
${(await src('pairing.mjs')).replace('export async function','async function')}
${(await src('seal-browser.mjs')).replace('export async function','async function')}
const pull=async (file,max)=>{if(!file || file.size>max)throw Error();return new Uint8Array(await file.arrayBuffer())};
function save(bytes,name){
 const a=document.createElement('a'),url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
 a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),20000)
}
const run=async phase=>{
 const out=by('state');
 by('pair').disabled=by('send').disabled=true;
 let reason='Bitte die private ASC-Datei und das zugehörige Passwort prüfen.';
 try{
  out.textContent='Lokale Verarbeitung läuft …';
  const passphrase=by('pw').value;by('pw').value='';
  const armoredKey=new TextDecoder().decode(await pull(by('key').files[0],1048576));
  const key=await openpgp.readPrivateKey({armoredKey});
  if(key.isDecrypted()||!passphrase)throw Error();
  const privateKey=await openpgp.decryptKey({privateKey:key,passphrase});
  const archives=${JSON.stringify(archives)}.map(x=>Uint8Array.from(atob(x),c=>c.charCodeAt(0)));
  if(phase===1){
    reason='Zuordnung nicht bestätigt. Bitte nur diese Fehlermeldung mitteilen.';
    const ticket=await pairLocal({pgp:openpgp,config,privateKey,archives});
    await verifyPairing(ticket,config,openpgp);
    save(JSON.stringify(ticket),'RefPro-Startnachweis.json');
    out.textContent='Startnachweis erstellt. Schließe dieses Fenster. Übermittle nur RefPro-Startnachweis.json. Die Übernahme hat noch nicht begonnen.';
  }else{
    reason='Übergabe gestoppt. Prüfe Zeitfenster, Anforderung, Prüfsumme und vier Schlussarchive.';
    const fresh=[...by('fresh').files];
    if(fresh.length!==4 || fresh.reduce((n,f)=>n+f.size,0)>24*1024*1024)throw Error();
    for(const f of fresh)archives.push(await pull(f,24*1024*1024));
    const data=await sealReviewed({pgp:openpgp,privateKey,archives,challenge:await pull(by('request').files[0],8192),
      digest:by('digest').value.trim().toLowerCase(),stageHash:config.hashes[0],scriptDigest:config.scripts});
    save(data,'RefPro-018-Uebergabe.bin');
    out.textContent='Nur für den laufenden geschützten Zielprozess. Diese Datei niemals in den Chat hochladen.';
  }
 }catch{out.textContent=reason}
 finally{by('key').value='';by('pw').value='';by('pair').disabled=by('send').disabled=false}
};
by('pair').onclick=()=>run(1);by('send').onclick=()=>run(2);
by('pair').disabled=by('send').disabled=false;
by('state').textContent='Bereit. Heute zuerst nur den Startnachweis erstellen.';`;
const blocks=[lib.replace(/\/\/# sourceMappingURL=.*/g,''),actions].map(x=>x.replace(/\r\n?/g,'\n'));
const csp=blocks.map(s=>"'sha256-"+createHash('sha256').update(s).digest('base64')+"'").join(' ');
ensure(blocks.every(s=>!/<\/script/i.test(s)));
const html=`<!doctype html><html lang="de"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${csp}; style-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>RefPro 0.18.0 · Lokale Übergabe</title>
<style>body{margin:0;background:#f1f5f8;color:#112d42;font:16px/1.5 system-ui}main{max-width:35rem;background:#fff;margin:4vh auto;padding:clamp(16px,5vw,36px);border-radius:1rem;border-top:6px solid #006459}strong{color:#006459}h1{font-size:1.55rem;margin:.5rem 0}label{display:block;font-weight:600;margin:1rem 0}input,button{box-sizing:border-box;display:block;margin-top:.3rem;width:100%;padding:.75rem;border-radius:.5rem;border:1px solid #90a9bb}button{background:#006459;color:white;font:inherit;font-weight:bold;cursor:pointer}button:disabled{opacity:.55}summary{font-weight:bold;cursor:pointer}details{border-top:1px solid #c8d6df;padding-top:1rem;margin-top:1.5rem}#state{background:#edf5fc;padding:.8rem;border-radius:.5rem}</style>
<main><strong>RefPro 0.18.0 · Offline</strong><h1>Übernahme vorbereiten</h1>
<p>Öffne die gespeicherte HTML-Datei lokal und trenne die Internetverbindung. Schlüssel und Passwort bleiben auf diesem Gerät. Die verschlüsselten Vorlagen sind enthalten.</p>
<label>Private ASC-Datei<input id=key type=file accept=".asc"></label>
<label>Passwort der ASC-Datei<input id=pw type=password autocomplete=off></label>
<button id=pair disabled>Startnachweis erstellen</button>
<p id=state role=status>Bitte lokal in Edge oder Chrome öffnen. In einer Mailvorschau funktioniert diese Datei nicht.</p>
<p>Der Nachweis enthält eine Versionsnummer, eine Prüfsumme und deine Signatur. Er startet keine Übernahme.</p>
<details><summary>Erst im Wartungsfenster · Schlussarchive</summary>
<p>Nur mit der Anforderung aus dem Zielprojekt verwenden. Wähle oben erneut deine ASC-Datei und gib das Passwort ein.</p>
<label>Anforderung<input id=request type=file accept=".json"></label><label>Separat bestätigte SHA-256-Prüfsumme<input id=digest maxlength=64 autocomplete=off spellcheck=false></label>
<label>Vier neue Schlussarchive<input id=fresh type=file multiple accept=".pgp"></label>
<button id=send disabled>Übergabepaket lokal verschlüsseln</button></details></main>
${blocks.map(s=>'<script>'+s+'</script>').join('')}</html>`;
await out('RefPro-018-Start.html',html);
await out('private-config.json',JSON.stringify(config));
