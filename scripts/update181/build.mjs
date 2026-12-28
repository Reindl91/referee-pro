import {stageProduction} from '../refpro-production-artifact.mjs';
import {readFile,writeFile,readdir,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const hash=data=>createHash('sha256').update(data).digest('hex');
export async function buildConfig(env,request=fetch){
 const must=x=>{if(!x)throw Error('Live-Konfiguration unvollständig')};
 const result=await request('https://ref-pro-7k9.pages.dev/assets/config17.js',{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});
 must(result.ok);
 let config;
 const text=await result.text();
 try{
 config=JSON.parse(text.slice(text.indexOf('{'),text.lastIndexOf('}')+1));
 }catch{throw Error("Ungültiges Konfigurationsformat") }
 must(config.releaseSite===true && config.supabase==='https://ricpnsfulcepzcseylnm.supabase.co' &&
   config.api==='/api/refpro/' && config.clubLogos===true && /^sb_publishable_[a-zA-Z0-9_-]+$/.test(config.publishableKey));
 if(env.REFPRO_PUBLISHABLE)must(env.REFPRO_PUBLISHABLE===config.publishableKey);
 return config.publishableKey;
}
export async function build(output,{demo=false,publishable,statistics=false,easyref=false,commit}={}){
  const version=demo?'0.18.1-rc.4':'0.19.0';
  if(commit && !demo && !/^[a-f0-9]{40}$/.test(commit))throw Error('Commit fehlt');
  const assetVersion=commit&&!demo?version+'-'+commit.slice(0,12):version;
  const root=await stageProduction(output,demo?'sb_publishable_demo':publishable,{debLogos:true});
  const pages=join(root,'pages');
  const files=(await readdir(pages,{recursive:true})).sort();
  const allow=new Set(JSON.parse(await readFile(new URL('./files.json',import.meta.url))));
  const sums={};
  for(const name of files){
    const path=join(pages,name),stat=await lstat(path);
    if(stat.isDirectory())continue;
    if(!stat.isFile()||!allow.delete(name))throw Error('Unexpected file type');
    if(demo&&(name.startsWith('functions/')||name.startsWith('_')))continue;
    if(!name.endsWith('.png')){
      let text=await readFile(path,'utf8');
      if(['index.html','admin/index.html','assets/admin17.js','assets/beta17.js','assets/profile18.js','sw.js','sw-recovery.html','version.json'].includes(name)){
        text=text.replaceAll('0.18.0',version);
        if(name.endsWith('index.html'))text=text.replace(/((?:release18|profile18|reports17|clubs17|config17|app17|assignments17|features17|auth17|fees17|easyref17|setup17|time19|schedule-data17|schedule17|history-match17|history-review17|official17|statistics18|library17|import-core17|import-workbook17|import17|game-link17|admin17|beta-admin17|beta17|home181|crew181)\.(?:css|js)\?v=)[\w.-]+/g,(_match,prefix)=>prefix+assetVersion);
      }
      if(name==='version.json' && commit && !demo){
        text=JSON.stringify({...JSON.parse(text),commit})+'\n';
      }
      if(name==='assets/config17.js'){
        const config=JSON.parse(text.slice(text.indexOf('{'),text.lastIndexOf('}')+1));
        // Production publication requires a healthy, independently approved results worker.
        config.linkLookup181=true;
        config.officialOnline=true;
        config.easyRefOnline=easyref===true && !demo;
        if(statistics||demo)config.usage181=true;
        if(demo)Object.assign(config,{supabase:'https://demo.invalid',authStorageKey:'refpro-demo181',api:'/v181/api/'});
        text='globalThis.RefProConfig = Object.freeze('+JSON.stringify(config,null,2)+');\n';
        if(demo){
          const {examples}=await import('./reports.mjs');
          text+='globalThis.demoReports='+JSON.stringify(await examples())+';\n';
          text+=await readFile(new URL('./demo.js',import.meta.url),'utf8');
        }
      }
      if(name==='sw.js')text=text.replace('-17-logos-1','-17-logos-1-results-9-calendar-1'+(commit&&!demo?'-'+commit.slice(0,12):''));
      if(demo&&name==='sw.js')text=text.replaceAll('refpro-shell-','rp181-demo-shell-');
      if(/sb_secret_[a-zA-Z0-9_-]{12,}|BEGIN (?:PGP )?PRIVATE KEY|REFPRO_API_TEST|ltvfbktnretrccmqotbv/.test(text))throw Error('Invalid output '+name);
      await writeFile(path,text);
    }
    sums[name]=hash(await readFile(path));
  }
  if(allow.size)throw Error('Missing release assets');
  const manifest=JSON.stringify({version,statistics:statistics||demo,sums});
  await writeFile(join(root,'manifest-sha256.json'),manifest);
  return {version,pages,sums,digest:hash(manifest)};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const demo=process.argv[3]==='demo';
  const r=await build(process.argv[2],{demo,commit:process.env.GITHUB_SHA,publishable:!demo&&process.env.GITHUB_ACTIONS==='true'?await buildConfig(process.env):process.env.REFPRO_PUBLISHABLE,statistics:process.env.STATISTICS==='enabled',easyref:process.env.REFPRO_EASYREF==='enabled'});
  console.log(r.version,r.digest);
  if(process.env.GITHUB_OUTPUT)await (await import('node:fs/promises')).appendFile(process.env.GITHUB_OUTPUT,'digest='+r.digest+'\n');
}
