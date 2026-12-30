import '../assets/schedule-data17.js';

const data=RefProScheduleData;
function day(value) {
  const match=/(\d\d)[/.](\d\d)[/.](\d{4})\s*$/.exec(value||'');
  return match && data.day(match[1]+'.'+match[2]+'.'+match[3]);
}
function final(score,periods) {
  const pair=/^(\d{1,3}):(\d{1,3})$/;
  const goals=pair.exec(score?.replace(/\s/g,''));
  if(!goals)return null;
  const parts=(periods||'').replace(/^(?:OT|SO|PS|GWS|n\.\s*[VP]\.)\s*/i,'').replace(/[\s()]/g,'').split(/[,|]/);
  const penalty=/^(SO|PS|GWS|n\.\s*P\.)/i.test(periods)||parts.length===5;
  if(parts.length<3||parts.length>5||!parts.every(s=>pair.test(s)))return null;
  const sum=(i,n)=>parts.slice(0,n).reduce((a,p)=>a+Number(p.split(':')[i]),0);
  if(parts.length>3&&(sum(0,3)!==sum(1,3)||!['0:1','1:0'].includes(parts.at(-1))||
     parts.length===5&&parts[3]!=='0:0'))return null;
  if(parts.length===3&&/^(OT|SO|PS|GWS|n\.)/i.test(periods))return null;
  if([0,1].some(i=>sum(i,parts.length)!==Number(goals[i+1])))return null;
  return {hs:+goals[1],as:+goals[2],periods:parts.slice(0,3).join(' · '),
    overtime:parts.length>3&&!penalty?parts[3]:'',shootout:penalty?parts.at(-1):'',
    status:'Beendet',finish:penalty?'SO':parts.length>3?'OT':'REG'};
}
export function fixture(raw,division,completed){
  const {home,away,venue,id,time,test}=raw;
  const date=day(raw.date);
  const report=data.portalLink({id,division,test});
  if(!home||!away||!date||!report)return null;
  const awarded=/^(Result awarded|Wertung|gewertet)\b/i.test(raw.periods||'') && /^(\d{1,3})\s*:\s*(\d{1,3})$/.exec(raw.score);
  // A published fixture remains usable even if its period totals contradict
  // the final. Never synthesize missing goals or infer an overtime winner.
  const cancelled=/^(Cancelled|Canceled|Abgesagt)$/i.test(raw.score);
  const scoreOnly=/^\d{1,3}\s*:\s*\d{1,3}$/.test(raw.score);
  const result=cancelled?{status:'Abgesagt'}:completed?(awarded?{hs:+awarded[1],as:+awarded[2],status:'Beendet',finish:'Wertung'}:final(raw.score,raw.periods)||(scoreOnly?{status:'Beendet'}:null)):{status:'Geplant'};
  if(!result || !completed&&/\d\s*:\s*\d/.test(raw.score))return null;
  return {id,report,date,time,home,away,venue,city:venue?.includes(' - ')?venue.split(' - ')[0]:'',
    ...(test?{phase:'Vorbereitung'}:{}),...result};
}
export function parsePortalReport(raw,expected) {
  const link=data.gameLink(expected);
  if(!link||!raw||data.gameLink(raw.url)?.url!==data.portalLink(link)||raw.teams?.length!==2)return null;
  const [title,stamp,time]=(raw.top||'').split(/\s*·\s*/);
  if(!/^(?:(?:friendly|freundschaftsspiel|testspiel)\s+)?(?:final(?: score)?(?: after (?:shootout|overtime))?|endstand|spiel beendet)(?:\s*(?:\(?OT\)?|\(?SO\)?|n\.\s*[VP]\.))?$/i.test(title))return null;
  const date=day(stamp);
  if(!date)return null;
  const officials=[];
  let ambiguous=false;
  for(const [label,value] of raw.labels||[]){
    const field=label.trim().replace(/^\d\.\s*/,'').replace(/:\s*$/,'');
    const role=/^(?:referees?|(?:haupt)?schiedsrichter|hsr|sr)$/i.test(field)?'HSR':
      /^(?:linespersons?|linesmen|linesman|linienrichter|lsr|lr)$/i.test(field)?'LSR':'';
    if(!role)continue;
    // Grouped portal fields separate officials with commas. A bare pair
    // of surnames is not sufficient to identify either person.
    const individual=/^\d\.\s*/.test(label.trim());
    if(!individual&&/^[^\s,;\/]+\s*,\s*[^\s,;\/]+$/.test(value.trim())){ambiguous=true;continue;}
    for(const name of value.split(individual?/[;\/]/:/[,;\/]/).map(s=>s.trim()).filter(v=>v&&!/^[-–—]$/.test(v))){
      if(/^(?:trainer|head coach|coach|betreuer|team manager)\b/i.test(name))continue;
      officials.push({role,name});
    }
  }
  const people=data.officials({officials});
  const valid=!ambiguous&&people.length===officials.length&&['LSR','HSR'].every(r=>people.filter(p=>p.role===r).length<=2);
  const score=raw.score||raw.main?.split('\n').find(s=>/^\d+\s*:\s*\d+$/.test(s));
  const result=final(score,raw.periods);
  if(!result&&(!valid||people.length<2))return null;
  const row=data.row({id:link.id,report:link.url,home:raw.teams[0],away:raw.teams[1],date,time,
    venue:raw.info,officials:valid&&people.length>=2?people:[],...result});
  return result?row:row&&{...row,rosterOnly:true};
}

async function consent(page){
  await page.evaluate(()=>{
    const reject=[...document.querySelectorAll('.show-cookie-box button,.show-cookie-box a')].find(
      n=>n.getClientRects().length&&/^(Nur essenzielle Cookies akzeptieren|Accept only essential cookies)$/i.test(n.innerText.trim()));
    reject?.click();
  });
}

export async function visiblePortalReport(page,expected) {
  const url=data.reportHref(expected);
  const res=await page.goto(url,{waitUntil:'domcontentloaded',timeout:15000});
  if(!res?.ok()||res.url()!==url)return null;
  await page.waitForFunction(()=>document.querySelector('.hl-body .hl-hero .hl-hero-main strong'),{timeout:10000});
  await consent(page);
  await page.waitForFunction(()=>[...document.querySelectorAll('.hl-body .hl-block h3')].some(
    h=>/^(officials|offizielle|schiedsrichter)$/i.test(h.innerText.trim()) &&
      [...(h.closest('.hl-block')?.querySelectorAll('p b')||[])].some(label=>
        label.parentElement.innerText.trim().length>label.innerText.trim().length)),{timeout:5000}).catch(()=>{});
  return parsePortalReport(await page.evaluate(function report(){
    const body=document.querySelector('.hl-body'),hero=body?.querySelector('.hl-hero');
    if(!hero)return null;
    const blocks=[...body.querySelectorAll('.hl-block')].filter(s=>s.getClientRects().length&&
      /^(officials|offizielle|schiedsrichter)$/i.test(s.querySelector('.hl-head h3')?.textContent?.trim()));
    return {
      url:location.href,top:hero.querySelector('.hl-hero-top')?.innerText,
      teams:[...hero.querySelectorAll('.hl-hero-team .hl-long')].map(n=>n.textContent.trim()),
      score:hero.querySelector('.hl-hero-main strong')?.innerText,
      periods:hero.querySelector('.hl-hero-per')?.innerText,
      info:hero.querySelector('.hl-hero-info')?.innerText?.split(' · ')[0],
      labels:blocks.flatMap(s=>[...s.querySelectorAll('p b')].filter(n=>n.getClientRects().length)
        .map(n=>{
          const parent=n.parentElement;
          const range=document.createRange();
          range.setStartAfter(n);
          range.setEndAfter(parent.lastChild);
          const value=parent.querySelectorAll('b').length===1
            ? range.toString().trim()
            : n.nextSibling?.nodeType===3?n.nextSibling.textContent.trim():'';
          return [n.textContent.trim(),value];
        }))
    };
  }),expected);
}

async function choose(page,selector,pattern) {
  return page.evaluate(([selector,pattern])=>{
    const button=[...document.querySelectorAll(selector)].find(b=>b.getClientRects().length&&new RegExp(pattern,'i').test(b.textContent.trim()));
    if(!button||button.disabled)return false;
    if(button.getAttribute('aria-pressed')!=='true')button.click();
    return true;
  },[selector,pattern]);
}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function list(page,division,friendly,completed) {
  const tab=friendly?'tests':'games';
  if(!await choose(page,'.hl-tabs button',friendly?'^(Friendlies|Testspiele|Freundschaftsspiele)$':'^(Games|Spiele|Spielplan)$')){
    if(friendly)return [];
    throw Error('games');
  }
  await page.waitForFunction(tab=>new URL(location.href).searchParams.get('hl_tab')===tab&&
    document.querySelector('.hl-body .hl-seg button'),{timeout:8000},tab);
  const mode=completed?'^(Results|Ergebnisse)$':'^(Upcoming|Anstehend|Nächste Spiele|Kommende Spiele)$';
  const selector='.hl-body .hl-seg button';
  if(!await choose(page,selector,mode))throw Error('mode');
  if(friendly&&!await choose(page,selector,'^(Teams in this group|Teams dieser Gruppe|Teams in dieser Gruppe|Mannschaften dieser Gruppe)$'))return [];
  await pause(450);
  for(let i=0;i<40;i++){
    if(!await choose(page,'.hl-body button','^(Show more|Mehr anzeigen|Mehr laden)'))break;
    if(i===39)throw Error('truncated');
    await pause(100);
  }
  const raw=await page.evaluate(function grab(){
    let date='';
    const games=[];
    for(const n of document.querySelectorAll('.hl-body .hl-games .hl-day,.hl-body .hl-games .hl-game')){
      if(!n.getClientRects().length)continue;
      if(n.classList.contains('hl-day')){date=n.textContent.trim();continue}
      const v=k=>n.querySelector(k)?.textContent?.trim()||'';
      const a=n.querySelector('a.hl-game-s');
      games.push({test:n.getAttribute('data-test'),date,time:v('.hl-game-t'),
        home:v('.hl-game-h .hl-long'),away:v('.hl-game-a .hl-long'),
        score:v('.hl-score'),periods:v('.hl-per'),venue:v('.hl-game-l>span')||v('.hl-game-l'),
        id:a?.dataset.go==='game'?a.dataset.id:''});
    }
    return games;
  });
  const here=new URL(page.url());
  if(here.searchParams.get('hl_div')!==division||here.searchParams.get('hl_tab')!==tab)throw Error('context');
  return raw.map(r=>friendly!==!!r.test?null:fixture(r,division,completed));
}
export async function visibleCompetition(page,target) {
  const division=new URL(target).searchParams.get('divisionId');
  if(!/^\d{1,15}$/.test(division))throw Error('division');
  const url='https://deb-online.live/?hl_div='+division;
  const res=await page.goto(url,{waitUntil:'domcontentloaded',timeout:15000});
  if(!res?.ok()||res.url()!==url)throw Error('navigation');
  await page.waitForFunction(()=>document.querySelector('.hl-divs button[data-div]')&&document.querySelector('.hl-tabs button'),{timeout:10000});
  await consent(page);
  const verified=await page.evaluate(id=>[...document.querySelectorAll('.hl-divs button[data-div]')].some(b=>b.dataset.div===id)&&
    document.querySelector('.hl-season-pick')?.innerText.match(/\d{4}\/\d{2}/)?.[0],division);
  if(verified!=='2026/27')throw Error('season');
  const scheduled=await list(page,division,false,false);
  const results=await list(page,division,false,true);
  const friendly=await list(page,division,true,true);
  const upcoming=await list(page,division,true,false);
  if(!scheduled.length&&!results.length)throw Error('empty');
  return {success:true,portal:true,divisionId:division,games:[...scheduled,...results,...friendly,...upcoming]};
}
