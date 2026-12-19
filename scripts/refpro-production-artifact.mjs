import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildMailTemplates} from '../supabase/mail/templates.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const base='https://ref-pro.de/';
const project='https://ricpnsfulcepzcseylnm.supabase.co';
const paths=['_headers','_routes.json','admin','apple-touch-icon.png','assets','backup.html','data','functions',
  'icon-192.png','icon-512.png','icon-1024.png','icon.png','index.html','manifest.json','sw.js','sw-recovery.html','version.json'];
const versionFiles=['index.html','admin/index.html','assets/admin17.js','assets/beta17.js','assets/profile18.js','sw.js','sw-recovery.html','version.json'];

export async function stageProduction(output,publishable,{debLogos=false}={}) {
  if (!/^sb_publishable_[a-zA-Z0-9_-]+$/.test(publishable ?? ''))
    throw new Error('Provide only the Supabase production publishable key.');
  const folder=resolve(output);
  if (folder===root || folder.startsWith(root+'/'))
    throw new Error('Choose a new private staging directory outside the repository.');
  await mkdir(folder,{mode:0o700});
  const pages=join(folder,'pages');
  await mkdir(pages);
  for (const path of paths) await cp(join(root,path),join(pages,path),{recursive:true,errorOnExist:true,force:false});
  for (const path of versionFiles) {
    const file=join(pages,path);
    const original=await readFile(file,'utf8');
    if (!original.includes('0.18.0-rc.10')) throw new Error('Unexpected base version in '+path);
    await writeFile(file,original.replaceAll('0.18.0-rc.10','0.18.0'));
  }
  await writeFile(join(pages,'assets/config17.js'),
    'globalThis.RefProConfig = Object.freeze('+JSON.stringify({supabase:project,publishableKey:publishable,
      releaseSite:true,easyRefOnline:false,officialOnline:false,clubLogos:debLogos===true,ruleDownloads:false,externalModel:false,
      api:'/api/refpro/',authStorageKey:'refpro-auth-v17'},null,2)+');\n');
  // Only the licensed logo release changes these cache keys. No user storage is cleared.
  if (debLogos===true) {
    for (const [file,oldKey,newKey] of [
      ['index.html','config17.js?v=isolated-test-1','config17.js?v=018-logos-1'],
      ['admin/index.html','config17.js?v=isolated-test-1','config17.js?v=018-logos-1'],
      ['sw.js','refpro-shell-${BUILD}-17','refpro-shell-${BUILD}-17-logos-1']
    ]) {
      const path=join(pages,file), text=await readFile(path,'utf8');
      if(text.split(oldKey).length!==2)throw new Error('Unexpected cache key in '+file);
      await writeFile(path,text.replace(oldKey,newKey));
    }
  }
  const binding=join(pages,'functions/api/refpro/[[path]].js');
  await writeFile(binding,(await readFile(binding,'utf8')).replaceAll('REFPRO_API_TEST','REFPRO_API'));
  // Keep the operator decision separate from deployment and activation.
  const gate={site_url:base,uri_allow_list:base+','+base+'index.html',external_email_enabled:true,
    mailer_autoconfirm:false,disable_signup:true};
  await writeFile(join(folder,'auth-preview-only.json'),JSON.stringify({...gate,...buildMailTemplates(base)},null,2),{mode:0o600});
  return folder;
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  if (process.argv.length!==3) throw new Error('Usage: node scripts/refpro-production-artifact.mjs <new private directory>');
  await stageProduction(process.argv[2],process.env.REFPRO_PRODUCTION_PUBLISHABLE_KEY,{debLogos:process.env.RP18_LOGOS_APPROVED==='true'});
  console.log('Prepared a local Pages bundle and disabled-signup Auth configuration.');
}
