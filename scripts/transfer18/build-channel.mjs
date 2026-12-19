import {readFile,realpath,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const dir=await realpath(process.argv[2]);
const root=await realpath(fileURLToPath(new URL('../../',import.meta.url)));
if(dir===root || dir.startsWith(root+'/'))throw Error('Private directory required');
const js=(await readFile(new URL('./channel-browser.js',import.meta.url),'utf8')).replace(/\r\n?/g,'\n');
const digest=createHash('sha256').update(js).digest('base64');
const html=`<!doctype html><html lang="de"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; connect-src wss://ricpnsfulcepzcseylnm.supabase.co/functions/v1/rp18-live-channel; form-action 'none'; object-src 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>RefPro 0.18.0 · Übergabe</title>
<style>body{margin:0;background:#f1f5f8;color:#112d42;font:16px/1.5 system-ui}main{max-width:38rem;background:#fff;margin:3vh auto;padding:2rem;border-top:6px solid #00614f;border-radius:1rem}button{background:#005949;color:white;border:0;border-radius:.5rem;padding:.75rem;font:inherit}button:disabled{opacity:.5}input,code{display:block;max-width:100%;margin:.8rem 0}code{overflow-wrap:anywhere;user-select:all;font-size:1rem}#status{padding:1rem;background:#edf5fa}</style>
<main><strong>RefPro 0.18.0 · Online</strong><h1>Geschützte Übergabe</h1>
<p>Nur im vereinbarten Wartungsfenster öffnen. Dieses Fenster benötigt eine Verbindung zum Produktionsprojekt. Keinen Schlüssel und kein Passwort hier eingeben.</p>
<p>Öffne zuerst das getrennte lokale Startwerkzeug und bereite dort die vier Schlussarchive vor. Das Startwerkzeug hat keinen Netzwerkzugriff. Nach dem Verbindungsaufbau bleiben höchstens 80 Sekunden für die Übergabe.</p>
<label>1. Signierter Startnachweis<input type=file id=proof accept=".json"></label>
<button id=connect disabled>Verbindung aufbauen</button>
<p id=status role=status>Nur lokal in Edge oder Chrome öffnen.</p>
<a id=download hidden download="RefPro-Anforderung.json">Anforderung speichern</a>
<code id=hash></code><strong id=left></strong>
<p>2. Speichere die Anforderung. Übernimm sie und die gesamte Prüfsumme im lokalen Startwerkzeug. Erstelle dort das verschlüsselte Übergabepaket.</p>
<label>3. Nur RefPro-018-Uebergabe.bin<input type=file id=packet accept=".bin"></label>
<button id=send disabled>Verschlüsselt ans Zielprojekt übergeben</button></main><script>${js}</script></html>`;
await writeFile(join(dir,'RefPro-018-Kanal.html'),html,{mode:0o600,flag:'wx'});
