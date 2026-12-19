// Reproducible demo only. Never fetch a submitted URL or ship any fixture in the release build.
import {readFile} from 'node:fs/promises';
import '../../assets/schedule-data17.js';
import {legacyFixtures} from '../../worker/legacy-schedule.mjs';

const read=async file=>JSON.parse(await readFile(new URL('../../'+file,import.meta.url)));
export async function examples(){
  const {sources}=await read('worker/deb-sources17.json');
  const reports=[];
  for(const [file,i,results] of [['bev-21620-links',0,false],['bev-21620-links',1,true],
    ['22653-schedule',-1,false],['22653-results',0,true]]){
    const fixture=await read('tests/fixtures/deb-live-'+file+'.json');
    const raw=fixture.games.at(i);
    const source=sources.find(s=>new URL(s.url).searchParams.get('divisionId')===String(fixture.divisionId));
    const [row]=legacyFixtures({games:[raw]},source,[],results);
    if(!row||row.report!==raw.source||row.officials)throw Error('Unexpected public fixture');
    reports.push(row);
  }
  return reports;
}
