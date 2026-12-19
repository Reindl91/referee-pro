import {readFile} from 'node:fs/promises';
import {followupBlocks} from '../refpro-cutover18.mjs';
// Code only. Nothing here connects to either project or issues approval.
export async function scripts(){
  const read=name=>readFile(new URL('./'+name+'.sql',import.meta.url),'utf8');
  return {reserve:await read('reserve'),schema:(await followupBlocks()).join('\n'),
    access:await read('access'),finalize:await read('finalize')};
}
