// Assemble non-executable per-project templates. No write window or run proof.
import {readFile,realpath,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {ensure,live,beta,sha} from './prepare.mjs';
import {verifyPairing} from './pairing.mjs';
import {scripts} from './bundle.mjs';
const require=createRequire(import.meta.url),pgp=createRequire(new URL('../../tests/package.json',import.meta.url))('openpgp');
const root=await realpath(fileURLToPath(new URL('../../',import.meta.url)));
const base=await realpath(process.argv[2]),dir=await realpath(process.argv[3]);
for(const p of [base,dir])ensure(p!==root && !p.startsWith(root+'/'));
const read=(dir,name)=>readFile(join(dir,name),'utf8');
const out=(name,data)=>writeFile(join(dir,name),data,{mode:0o600,flag:'wx'});
const freezeSQL=await readFile(new URL('./frozen.sql',import.meta.url),'utf8');
const config=JSON.parse(await read(dir,'private-config.json'));
const {operator,scope,expires,...release}=config;
ensure(config.scripts===sha(JSON.stringify(await scripts())) && scope===sha(JSON.stringify(release)) &&
  config.operatorDigest===sha(operator) && operator===await read(base,'recipient.asc'));
await verifyPairing(JSON.parse(await read(dir,'verified-pair.json')),config,pgp);
for(const [i,mode] of ['production','beta'].entries()){
  const project=[live,beta][i];
  const query=await read(base,mode+'-db-read.sql');
  const sql=query.slice(0,query.lastIndexOf('\nselect octet_length(doc)'))+'\nselect doc from snap';
  ensure(query.includes('\nselect octet_length(doc)') && sql.startsWith('with app as (select') &&
    sql.includes("'project','"+project+"','environment','"+mode+"'") && !sql.includes(';') &&
    !/\b(insert|update|delete|alter|drop|copy|call|execute|set_config)\b/i.test(sql));
  const baseline=JSON.parse(await read(base,'RefPro-Bereit-1712-'+mode+'-database.json.pgp.json'));
  ensure(baseline.plainSHA256===config.hashes[i+1] && /^[a-f0-9]{64}$/.test(baseline.inventory));
  await out(mode+'-capture.json',JSON.stringify({project,operator,operatorDigest:config.operatorDigest,
     sql,freezeSQL,inventory:baseline.inventory,action:'encrypted-export-only',start:0,end:0}));
}
const result=await require('esbuild').build({entryPoints:[fileURLToPath(new URL('./cutoff-edge.mjs',import.meta.url))],
  write:false,bundle:true,platform:'node',format:'esm',target:'es2022'});
ensure(result.outputFiles.length===1);
await out('cutoff.mjs',result.outputFiles[0].contents);
