// Build only. No live access or deployment from the repository.
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('./beta-db-preflight.mjs',import.meta.url),'utf8');
const candidate=source.replace('Beta only','Production metadata only')
  .replaceAll('ltvfbktnretrccmqotbv','ricpnsfulcepzcseylnm')
  .replaceAll(/\bbeta\b/g,'production')
  .replace('rp17_private.production_settings','rp17_private.beta_settings')
  .replace("to_regclass('rp17_private.beta_settings') is not null as beta_layer",
    "to_regclass('rp17_private.beta_settings') is null as baseline")
  .replace("'beta_layer'","'baseline'").replace('beta_read_ok_','production_read_ok_');
if(!candidate.includes("to_regclass('rp17_private.beta_settings') is null as baseline") ||
   candidate.includes('ltvfbktnretrccmqotbv') || !candidate.includes("begin('read only'") ||
   !candidate.includes("const deadline=0;") || !candidate.includes("const proofDigest='';"))
  throw Error('Review the read-only probe before deployment.');
process.stdout.write(candidate);
