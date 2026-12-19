// Build outside the repository. Only the three previously encrypted inputs
// are embedded. No secret key, database connection, network or mail.
import {readFile,writeFile,realpath} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {sha,ensure} from './prepare.mjs';
import {scripts} from './bundle.mjs';
const require=createRequire(new URL('../../tests/package.json',import.meta.url));
const root=await realpath(fileURLToPath(new URL('../../',import.meta.url)));
const base=await realpath(resolve(process.argv[2]));
const dest=await realpath(resolve(process.argv[3]));
for(const folder of [base,dest])ensure(folder!==root && !folder.startsWith(root+'/'));
const pgp=require('openpgp');
const lib=await readFile(join(require.resolve('openpgp'),'../../openpgp.min.js'),'utf8');
const read=name=>readFile(join(base,name));
const operator=await read('recipient.asc');
ensure((await read('web/seal.cjs')).toString().includes("'"+sha(operator)+"'"));
const publicKey=await pgp.readKey({armoredKey:operator.toString()});
ensure(!publicKey.isPrivate());
const id=(await publicKey.getEncryptionKey()).getKeyID();
const archives=[],pins=[];
for(const suffix of ['Staging.json','production-database.json','beta-database.json']){
  const name='RefPro-Bereit-1712-'+suffix+'.pgp';
  const proof=JSON.parse(await read(name+'.json')),bytes=await read('delivery/'+name);
  ensure(proof.sha256===sha(bytes) && proof.bytes===bytes.length);
  const keys=(await pgp.readMessage({binaryMessage:bytes})).getEncryptionKeyIDs();
  ensure(keys.length===1 && keys[0].equals(id));
  archives.push(bytes.toString('base64'));pins.push(proof.plainSHA256);
}
const code=(await readFile(new URL('./seal-browser.mjs',import.meta.url),'utf8')).replace('export async function','async function');
const js=`'use strict';
if(location.protocol!=='file:' || window!==window.top || !crypto.subtle) throw Error('Offline');
const by=id=>document.getElementById(id);by('run').disabled=false;
${code}
by('run').onclick=async()=>{
  by('run').disabled=true;
  const out=by('state');
  try{
    out.textContent='Prüfe Übergabe und Empfänger …';
    const file=by('request').files[0],local=by('key').files[0];
    if(!file || file.size>8192 || !local || local.size>1048576)throw Error();
    const challenge=new Uint8Array(await file.arrayBuffer());
    const digest=by('digest').value.trim().toLowerCase();
    if(!/^[a-f0-9]{64}$/.test(digest))throw Error();
    const fresh=[...by('fresh').files];
    if(fresh.length!==4 || fresh.reduce((n,f)=>n+f.size,0)>24*1024*1024)throw Error();
    const passphrase=by('pw').value;
    by('pw').value='';
    const key=await openpgp.readPrivateKey({armoredKey:await local.text()});
    if(key.isDecrypted() || !passphrase)throw Error();
    const privateKey=await openpgp.decryptKey({privateKey:key,passphrase});
    const archives=${JSON.stringify(archives)}.map(x=>Uint8Array.from(atob(x),c=>c.charCodeAt(0)));
    for(const f of fresh)archives.push(new Uint8Array(await f.arrayBuffer()));
    const data=await sealReviewed({pgp:openpgp,challenge,digest,archives,privateKey,
      stageHash:'${pins[0]}',scriptDigest:'${sha(JSON.stringify(await scripts()))}'});
    const url=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}));
    const a=document.createElement('a');a.download='RefPro-018-Uebergabe.bin';a.href=url;
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),20000);
    out.textContent='Übergabedatei erstellt. Nur im geprüften privaten Ziellauf verwenden. Danach dieses Fenster schließen.';
  }catch{out.textContent='Übergabe gestoppt. Prüfe Zeitfenster, Anforderungsdatei, Prüfsumme und lokale Schlüsseldatei.';}
  finally{by('pw').value='';by('key').value='';by('run').disabled=false}
};`;
const scriptsText=[lib.replace(/\/\/# sourceMappingURL=.*/g,''),js].map(s=>s.replace(/\r\n?/g,'\n'));
const csp=scriptsText.map(s=>"'sha256-"+createHash('sha256').update(s).digest('base64')+"'").join(' ');
const html=`<!doctype html><html lang="de"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${csp}; style-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>RefPro · Private Übergabe</title>
<style>body{font:17px/1.5 system-ui;color:#172c41;background:#f2f6fa}main{max-width:37rem;margin:5vh auto;background:white;padding:2rem;border-radius:1rem}label{display:block;font-weight:600;margin:1.2rem 0}input,button{box-sizing:border-box;display:block;padding:.7rem;width:100%;margin-top:.3rem;border:1px solid #7998a8;border-radius:.5rem}button{background:#005e58;color:white;font:inherit;cursor:pointer}button:disabled{opacity:.55}</style>
<main><strong>RefPro 0.18.0 · Offline</strong><h1>Private Übergabe</h1>
<p>Öffne diese Datei lokal. Verwende ausschließlich die Anforderung des laufenden Produktionsprojekts und die dort separat angezeigte Prüfsumme. Die drei verschlüsselten Vorlagen sind enthalten.</p>
<label>1. Anforderung des Zielprojekts<input type=file id=request accept=".json"></label>
<label>2. SHA-256 aus der geschützten Projektansicht<input id=digest autocomplete=off spellcheck=false maxlength=64></label>
<label>3. Vier neue Schlussarchive nach Schreibstopp<input type=file multiple id=fresh accept=".pgp"></label>
<label>4. Private ASC-Datei vom eigenen PC<input type=file id=key accept=".asc"></label>
<label>5. Lokales Passwort<input type=password id=pw autocomplete=off></label>
<button id=run disabled>Verschlüsselte Übergabedatei erstellen</button>
<p role=status id=state>Dieses Werkzeug überträgt keine Daten. Gib Schlüssel, Passwort und Paket niemals in den Chat ein.</p></main>
${scriptsText.map(s=>'<script>'+s+'</script>').join('')}</html>`;
ensure(!scriptsText.some(s=>/<\/script/i.test(s)));
await writeFile(join(dest,'RefPro-018-Uebergabe.html'),html,{mode:0o600,flag:'wx'});
console.log('Private offline build complete. Three encrypted inputs matched.');
