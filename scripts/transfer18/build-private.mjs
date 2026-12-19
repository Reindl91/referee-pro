// Outside the public tree only. Does not read backups, secrets or invoke any provider.
import {publicationFiles} from './publication-build.mjs';
import {scripts} from './bundle.mjs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {realpath,writeFile} from 'node:fs/promises';
import {dirname,basename,join} from 'node:path';
import {sha} from './prepare.mjs';
const require=createRequire(import.meta.url);
const {build}=require('esbuild');
const [output,...rest]=process.argv.slice(2);
if(!output || rest.length || !output.endsWith('.mjs'))throw Error('Provide one new private module path');
const root=await realpath(fileURLToPath(new URL('../../',import.meta.url)));
const dest=join(await realpath(dirname(output)),basename(output));
if(dest.startsWith(root+'/'))throw Error('Outside the repository only');
const sql=await scripts();
const result=await build({entryPoints:[fileURLToPath(new URL('./paired-start.mjs',import.meta.url))],
  write:false,bundle:true,banner:{js:"import {Buffer} from 'node:buffer';"},platform:'node',format:'esm',target:'es2022',define:{__REFPRO_SQL__:JSON.stringify(sql),__REFPRO_TEXTS__:JSON.stringify(await publicationFiles())}});
if(result.outputFiles.length!==1)throw Error('Unexpected artifact');
await writeFile(dest,result.outputFiles[0].contents,{flag:'wx',mode:0o600});
const module=await import(pathToFileURL(dest));
if(module.scriptDigest!==sha(JSON.stringify(sql)) || typeof module.pairedStart!=='function' || 'start' in module)throw Error('Artifact mismatch');
console.log('Private module assembled. No network entry point.');
