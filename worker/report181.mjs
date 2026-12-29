import {visiblePortalReport,visibleCompetition} from './portal190.mjs';
import '../assets/schedule-data17.js';

export function chooseOfficialSheet(choices, urgent, recent, now) {
  const link = RefProScheduleData.gameLink;
  const links = choices.map(link).filter(Boolean);
  const priority = new Set(urgent.map(link).filter(Boolean).map(item=>item.id));
  const attempted = new Map(recent.map(item=>[item.id,item.at ?? item.until-24*3600000]));
  const firstResult = links.find(item=>priority.has(item.id)&&!attempted.has(item.id));
  if(firstResult)return firstResult;
  const firstReport = links.find(item=>!attempted.has(item.id));
  const retry = links.filter(item=>priority.has(item.id)&&now-attempted.get(item.id)>=3600000)
    .sort((a,b)=>attempted.get(a.id)-attempted.get(b.id))[0];
  // Keep the existing hourly limit. Give new roster work and result retries
  // separate turns once every new result has received its first attempt.
  return Math.floor(now/3600000)%2===0 ? retry??firstReport : firstReport??retry;
}

// The score header of a completed game can include its decision.
const ended=/^Spiel beendet(?:\s*\((OT|SO|PS|GWS|PEN)\))?$/i;
const finalAt=lines=>lines.findIndex(line=>ended.test(line));

function readOfficials(lines,start){
  const officials=[];
  for(let k=start;k<lines.length;k++){
    const m=/^(?:[1-4]\.\s*)?(Schiedsrichter|Hauptschiedsrichter|Linienrichter|HSR|LSR|LR|Referee|Head Referee|Linesman|Linesperson)(?:\s*#?\s*[1-4]\.?)?(?:\s*:\s*(.*))?$/i.exec(lines[k]);
    if(!m)continue;
    const person=(m[2]??lines[k+1]??'').trim();
    if(/^(?:[1-4]\.\s*)?(?:Schiedsrichter|Hauptschiedsrichter|Linienrichter|Referee|Head Referee|Linesman|Linesperson|HSR|LSR|LR|Cheftrainer|Trainer|Head Coach|Coach|Betreuer|Teammanager|Assistent|Zeitnehmer|Torhüter|Mannschaftsführer|Team Offizielle|Zuschauer|Spielort|Ort|Geplante[sr]?)\b/i.test(person))continue;
    if(/^[\p{L}\p{M} ,.’'-]{3,100}$/u.test(person) && !/^(?:Cheftrainer|Linienrichter|Schiedsrichter|Hauptschiedsrichter|HSR|LSR|LR|Geplante[sr]?|Spielort|Zuschauer)\b/i.test(person))
      officials.push({role:/^(?:linienrichter|linesman|linesperson|lsr|lr)$/i.test(m[1])?'LSR':'HSR',name:person.normalize('NFC')});
  }
  const validated=RefProScheduleData.officials({officials});
  // A repeated or conflicting name, unknown role or malformed label cannot prove identity.
  if(validated.length!==officials.length)return [];
  return validated;
}

// A completed, explicitly linked report may have no usable period table.
// This projection supplies no score. An archive match needs independent results.
export function readRoster(text,link){
  const report=RefProScheduleData.gameLink(link);
  if(!report || typeof text!=='string' || text.length>200000)return null;
  const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  const end=finalAt(lines), d=lines.indexOf('Geplantes Datum',end);
  if(end<2 || d<end+2 || lines.filter(x=>ended.test(x)).length!==1 || lines.lastIndexOf('Geplantes Datum')!==d)return null;
  const officials=readOfficials(lines,end+2);
  if(officials.length<2)return null;
  const place=lines.findIndex((s,i)=>i>end && /^(Ort|Spielort|Eishalle)$/.test(s));
  const venue=place>=0 && !/^(?:Geplante|[1-4]\.|Zuschauer)/i.test(lines[place+1]||'')?lines[place+1]:'';
  const row=RefProScheduleData.row({id:report.id,report:report.url,venue,home:lines[end-1],away:lines[end+1],
    date:lines[d+1]?.replace(/\.(\d\d)$/,'.20$1'),officials});
  return row && {...row,rosterOnly:true};
}

// Only parse the visible, completed match sheet. No widget credentials or private APIs.
export function readSheet(text,link) {
  const report=RefProScheduleData.gameLink(link);
  if(!report || typeof text!=='string' || text.length>200000) return null;
  const lines=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const i=finalAt(lines), j=lines.indexOf('Spielstand',i);
  const score=/^(\d{1,3})\s*:\s*(\d{1,3})$/.exec(lines[i-2]);
  if(i<2 || !score || j<i || lines.filter(x=>ended.test(x)).length!==1) return null;
  const after=label=>{const at=lines.indexOf(label,j);return at<0?'':lines[at+1]};
  const date=after('Geplantes Datum')?.replace(/\.(\d\d)$/,'.20$1');
  const officials=readOfficials(lines,j);
  const periods=lines.slice(j+1,j+4).map(s=>s.replace(/\s/g,''));
  if(periods.length!==3 || periods.some(s=>!/^\d+:\d+$/.test(s))) return null;
  const total=side=>periods.reduce((n,s)=>n+Number(s.split(':')[side]),0);
  const extra=lines[j+4]?.replace(/\s/g,'');
  const decision=ended.exec(lines[i])[1]?.toUpperCase();
  const penalties=decision && decision!=='OT';
  let ot=extra && /^\d+:\d+$/.test(extra) && extra!=='0:0' ? extra : '';
  const ps=lines[j+5]?.replace(/\s/g,'');
  let shootout=ps && /^\d+:\d+$/.test(ps) && ps!=='0:0'?ps:'';
  if(penalties && !shootout && ot){shootout=ot;ot=''}
  if(penalties && !shootout || decision==='OT' && (!ot || shootout))return null;
  if((ot||shootout) && (total(0)!==total(1) || ot && shootout || !/^(?:1:0|0:1)$/.test(ot||shootout)))return null;
  if([0,1].some(side=>total(side)+Number((ot||'0:0').split(':')[side])+Number((shootout||'0:0').split(':')[side])!==Number(score[side+1])))return null;
  return RefProScheduleData.row({id:report.id,report:report.url,home:lines[i-1],away:lines[i+1],status:'Beendet',
    date,time:after('Geplante Uhrzeit'),venue:after('Ort') || after('Spielort') || after('Eishalle'),hs:+score[1],as:+score[2],periods,officials,
    finish:shootout?'SO':ot?'OT':'REG',overtime:ot,shootout});
}

export async function visibleSheet(page,link,allowRoster=false) {
  const target=RefProScheduleData.gameLink(link);
  if(!target) return null;
  const response=await page.goto(target.url,{waitUntil:'domcontentloaded',timeout:15000});
  if(!response?.ok() || response.url()!==target.url)return null;
  await page.waitForFunction(()=>document.body.innerText.includes('Spiel beendet'),{timeout:10000});
  await page.evaluate(()=>{
    const tab=[...document.querySelectorAll('button,a,li,span,div')].find(el=>el.textContent.trim()==='Spielbericht');
    tab?.click();
  });
  await page.waitForFunction(()=>document.body.innerText.includes('Geplantes Datum'),{timeout:8000});
  // Roster cells can mount after the score. Do not start a second request.
  await page.waitForFunction(()=>/(Schiedsrichter|Linienrichter|HSR|LSR|Linesman|Referee)/i.test(document.body.innerText),{timeout:1800}).catch(()=>{});
  if(RefProScheduleData.gameLink(page.url())?.id!==target.id)return null;
  const text=await page.evaluate(()=>{
    // The widget lays out score cells inline. innerText alone combines e.g.
    // "2 : 1" and "0 : 1" into "2 : 10 : 1", losing the period boundary.
    const lines=document.body.innerText.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    const end=lines.findIndex(line=>/^Spiel beendet(?:\s*\((?:OT|SO|PS|GWS|PEN)\))?$/i.test(line)),date=lines.indexOf('Geplantes Datum',end);
    if(end<2||date<end+2)return '';
    const compact=x=>x.replace(/\s/g,'');
    const headings=[...document.querySelectorAll('div')].filter(el=>
      el.getClientRects().length && el.textContent.trim()==='Spielstand');
    const scores=[];
    for(const heading of headings){
      const cells=[...heading.parentElement.children].filter(el=>el.getClientRects().length);
      if(cells[0]!==heading)continue;
      const values=cells.slice(1).map(el=>compact(el.innerText));
      if(values.length<3||values.length>5||!values.every(v=>/^\d{1,3}:\d{1,3}$/.test(v)))continue;
      const raw=compact(lines.slice(end+2,date).join(''));
      if(raw.includes('Spielstand'+values.join('')))scores.push(values);
    }

    const output=lines.slice(end-2,end+2);
    if(scores.length===1)output.push('Spielstand',...scores[0]);
    else {
      const j=lines.indexOf('Spielstand',end);
      if(!scores.length && j>end && j<date)output.push(...lines.slice(j,Math.min(date,j+6)));
    }
    // Only the fields used for this assignment leave the page context.
    // Prefer actual label/value siblings. innerText drops empty cells and
    // can otherwise associate a referee slot with the following trainer.
    const roles=/^(?:[1-4]\.\s*)?(?:Schiedsrichter|Hauptschiedsrichter|Linienrichter|HSR|LSR|LR|Referee|Head Referee|Linesman|Linesperson)(?:\s*#?\s*[1-4]\.?)?$/i;
    const slots=[];
    for(const n of document.querySelectorAll('div,td,span,th')){
      if(!n.getClientRects().length || !roles.test(n.innerText.trim()))continue;
      const cells=n.parentElement.children;
      if(cells.length!==2 || cells[0]!==n)continue;
      const name=cells[1].getClientRects().length?cells[1].innerText.trim():'';
      if(name && !/[\n\r]/.test(name) && !roles.test(name))slots.push(n.innerText.trim()+': '+name);
    }
    for(let i=end+2;i<lines.length;i++){
      const field=/^(Geplantes Datum|Geplante Uhrzeit|Ort|Spielort|Eishalle|(?:[1-4]\.\s*)?(?:Schiedsrichter|Hauptschiedsrichter|Linienrichter|HSR|LSR|LR|Referee|Head Referee|Linesman|Linesperson)(?:\s*#?\s*[1-4]\.?)?)(?:\s*:\s*(.*))?$/i.exec(lines[i]);
      if(!field || slots.length && roles.test(field[1]))continue;
      const value=field[2]??lines[i+1];
      if(value && !roles.test(value))output.push(field[1],value);
    }
    output.push(...slots);
    return output.join('\n');
  });
  return readSheet(text,target.url) || (allowRoster ? readRoster(text,target.url) : null);
}
export function browserSheet(env,link) {
  const url=RefProScheduleData.reportHref(link);
  if(!url)throw Error('report');
  return withPage(env,url,page=>url.includes('?hl_div=')?visiblePortalReport(page,link):visibleSheet(page,link,true));
}
export function browserCompetition(env,target) {
  const division=new URL(target).searchParams.get('divisionId');
  if(!/^\d{1,15}$/.test(division))throw Error('division');
  return withPage(env,'https://deb-online.live/?hl_div='+division,page=>visibleCompetition(page,target));
}
async function withPage(env,link,read) {
  const {default:puppeteer}=await import('@cloudflare/puppeteer');
  const browser=await puppeteer.launch(env.BROWSER);
  try {
    const page=await browser.newPage();
    let denied=false;
    page.on('response',res=>{
      if([401,403,429].includes(res.status()))denied=true;
    });
    await page.setRequestInterception(true);
    page.on('request',req=>{
      const u=new URL(req.url());
      const allow=!denied && ['GET','OPTIONS'].includes(req.method()) && !u.port && !u.username && !u.password && u.protocol==='https:' && (!req.isNavigationRequest() || req.url()===link) && (u.hostname==='deb-online.live'||u.hostname==='api.hockeydata.net') &&
        ['document','script','fetch','xhr','stylesheet'].includes(req.resourceType());
      (allow?req.continue():req.abort()).catch(()=>{});
    });
    try{return await read(page)}
    finally{if(denied)throw Error('REPORT_DENIED')}
  } finally {await browser.close();}
}
