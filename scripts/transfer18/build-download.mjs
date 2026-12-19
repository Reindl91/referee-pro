import {readFile,realpath,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {live,beta} from './prepare.mjs';
const dir=await realpath(process.argv[2]);
const root=await realpath(fileURLToPath(new URL('../../',import.meta.url)));
if(dir===root || dir.startsWith(root+'/'))throw Error('Private directory required');
const js=(await readFile(new URL('./download-browser.js',import.meta.url),'utf8')).replace(/\r\n?/g,'\n');
const digest=createHash('sha256').update(js).digest('base64');
const origins=[live,beta].map(x=>'https://'+x+'.supabase.co/functions/v1/rp18-final-download').join(' ');
const html=`<!doctype html><html lang="de"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; connect-src ${origins}; form-action 'none'; object-src 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>RefPro 0.18.0 · Schlusssicherung</title>
<style>body{margin:0;background:#f1f5f8;color:#112d42;font:16px/1.5 system-ui}main{max-width:38rem;background:#fff;margin:3vh auto;padding:2rem;border-top:6px solid #00614f;border-radius:1rem}button{background:#005949;color:white;border:0;border-radius:.5rem;padding:.75rem;font:inherit}button:disabled{opacity:.5}input,code,a{display:block;max-width:100%;margin:.8rem 0}code{overflow-wrap:anywhere;user-select:all;font-size:.84rem}#state{padding:1rem;background:#edf5fa}</style>
<main><strong>RefPro 0.18.0 · Online</strong><h1>Schlusssicherung</h1>
<p>Öffne diese Datei lokal. Erst auf das Startsignal klicken. Die verschlüsselten Archive werden direkt aus beiden Projekten geladen. Das Werkzeug benötigt weder deinen privaten Schlüssel noch dein Passwort.</p>
<label>Wähle RefPro-Startnachweis.json<input type=file id=proof accept=".json"></label>
<button id=run disabled>Schlusssicherung abrufen</button>
<p id=state role=status>Nur lokal in Edge oder Chrome öffnen.</p><section id=files></section>
<p>Die Zeichenfolge unter jeder Datei ist ihre SHA-256-Prüfsumme. Bewahre die Dateien geschützt auf. Sende keine Archive im Chat.</p></main><script>${js}</script></html>`;
const bundle=await createRequire(import.meta.url)('esbuild').build({entryPoints:[fileURLToPath(new URL('./download.mjs',import.meta.url))],platform:'node',bundle:true,format:'esm',write:false});
await writeFile(join(dir,'download.mjs'),bundle.outputFiles[0].contents,{mode:0o600,flag:'wx'});
await writeFile(join(dir,'RefPro-018-Schlussabzug.html'),html,{mode:0o600,flag:'wx'});
// The Edge runtime's Node crypto adapter rejects the operator RSA public key.
// Package the pinned WebCrypto distribution with both private Edge entrypoints.
const requireTest=createRequire(new URL('../../tests/package.json',import.meta.url));
const pgp=await readFile(join(requireTest.resolve('openpgp'),'../../openpgp.min.mjs'));
if(!pgp.toString('utf8',0,80).includes('OpenPGP.js v6.3.3 '))throw Error('Unexpected OpenPGP build');
await writeFile(join(dir,'pgp.mjs'),pgp,{mode:0o600,flag:'wx'});
