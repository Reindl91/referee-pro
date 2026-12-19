import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {createHmac} from 'node:crypto';
import {sha,live,beta} from '../scripts/transfer18/prepare.mjs';
import {downloadEndpoint} from '../scripts/transfer18/download.mjs';
const windowId=sha('example'),signature='-----BEGIN PGP SIGNATURE-----fixture';
const tag=ref=>createHmac('sha256',signature).update('RefPro-018-export-v1:'+ref+':'+windowId).digest('hex');
test('download uses a project-specific proof and requires independent freeze evidence',async()=>{
 const config={windowId,proofDigest:sha(tag(live)),project:live,action:'encrypted-export-only',start:40,end:8000,
  sourceFrozen:true,targetFrozen:true,workersStopped:true,rollbackPinned:true};
 const env={SUPABASE_URL:'https://'+live+'.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'test',
  SUPABASE_DB_URL:'postgres://postgres:example@db.'+live+'.supabase.co:5432/postgres'};
 let attempts=0;
 const build=overrides=>downloadEndpoint({config:{...config,...overrides},env,clock:()=>100,open(){attempts++;throw Error()}});
 const endpoint=build({});
 const req=(body,origin='null')=>new Request('https://example.invalid',{method:'POST',headers:{origin,'content-length':'64'},body});
 for(const r of [req(tag(beta)),req(tag(live),'https://other.invalid'),req('1'.repeat(64))])assert.equal((await endpoint(r)).status,403);
 for(const wrong of [{targetFrozen:false},{end:50},{end:700000}])assert.equal((await build(wrong)(req(tag(live)))).status,403);
 assert.equal(attempts,0);
 await endpoint(req(tag(live)));await endpoint(req(tag(live)));
 assert.equal(attempts,1);
});
test('local downloader checks all bytes before offering each ciphertext, with no private credentials',async()=>{
 const js=await readFile(new URL('../scripts/transfer18/download-browser.js',import.meta.url),'utf8');
 for(const broken of [false,true]){
  const win={};win.top=win;
  const links=[];
  const nodes={run:{},state:{},proof:{files:[new File([JSON.stringify({version:1,signature})],'proof.json')]},files:{append:a=>links.push(a.download)}};
  const fetch=async(url,opts)=>{
   const ref=new URL(url).hostname.split('.')[0];
   assert.ok([live,beta].includes(ref));
   if(!opts.body)return new Response(windowId);
   assert.equal(opts.body,tag(ref));
   const parts=['db'+ref,'tar'+ref];
   return new Response(parts.join(''),{headers:{'x-rp-size':String(parts[0].length),'x-rp-db':sha(parts[0]),
    'x-rp-files':broken && ref===beta?sha('bad'):sha(parts[1])}});
  };
  runInNewContext(js,{window:win,location:{protocol:'file:'},crypto,TextEncoder,AbortSignal,Uint8Array,Blob,URL,fetch,
    document:{getElementById:id=>nodes[id],createElement:()=>({})}});
  await nodes.run.onclick();
  assert.equal(links.length,broken?3:4);
  assert.match(nodes.state.textContent,broken?/Unvollständig/:/Vier Prüfsummen/);
 }
});
