import '../assets/schedule-data17.js';

// Only parse the visible, completed match sheet. No widget credentials or private APIs.
export function readSheet(text,link) {
  const report=RefProScheduleData.gameLink(link);
  if(!report || typeof text!=='string' || text.length>200000) return null;
  const lines=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const i=lines.indexOf('Spiel beendet'), j=lines.indexOf('Spielstand',i);
  const score=/^(\d{1,3})\s*:\s*(\d{1,3})$/.exec(lines[i-2]);
  if(i<2 || !score || j<i) return null;
  const after=label=>{const at=lines.indexOf(label,j);return at<0?'':lines[at+1]};
  const date=after('Geplantes Datum')?.replace(/\.(\d\d)$/,'.20$1');
  const officials=[];
  for(let k=j;k<lines.length;k++){
    const m=/^(?:[1-4]\.\s*)?(Schiedsrichter|Hauptschiedsrichter|Linienrichter|HSR|LSR|LR)(?:\s+[1-4])?(?:\s*:\s*(.*))?$/i.exec(lines[k]);
    if(!m)continue;
    const person=(m[2]||lines[k+1]||'').trim();
    if(/^[\p{L}\p{M} ,.’'-]{3,100}$/u.test(person) && !/^(?:Cheftrainer|Linienrichter|Schiedsrichter|Hauptschiedsrichter|HSR|LSR|LR|Geplante[sr]?|Spielort|Zuschauer)\b/i.test(person))
      officials.push({role:/^(?:linienrichter|lsr|lr)$/i.test(m[1])?'LSR':'HSR',name:person.normalize('NFC')});
  }
  const periods=lines.slice(j+1,j+4).map(s=>s.replace(/\s/g,''));
  if(periods.length!==3 || periods.some(s=>!/^\d+:\d+$/.test(s))) return null;
  const total=side=>periods.reduce((n,s)=>n+Number(s.split(':')[side]),0);
  const extra=lines[j+4]?.replace(/\s/g,'');
  const ot=extra && /^\d+:\d+$/.test(extra) && extra!=='0:0' ? extra : '';
  const ps=lines[j+5]?.replace(/\s/g,'');
  const shootout=ps && /^\d+:\d+$/.test(ps) && ps!=='0:0'?ps:'';
  if([0,1].some(side=>total(side)+Number((ot||'0:0').split(':')[side])+Number((shootout||'0:0').split(':')[side])!==Number(score[side+1])))return null;
  return RefProScheduleData.row({id:report.id,report:report.url,home:lines[i-1],away:lines[i+1],status:'Beendet',
    date,time:after('Geplante Uhrzeit'),venue:after('Ort') || after('Spielort') || after('Eishalle'),hs:+score[1],as:+score[2],periods,officials,
    finish:shootout?'SO':ot?'OT':'REG',overtime:ot,shootout});
}

export async function visibleSheet(page,link) {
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
  if(RefProScheduleData.gameLink(page.url())?.id!==target.id)return null;
  const text=await page.evaluate(()=>{
    // The widget lays out score cells inline. innerText alone combines e.g.
    // "2 : 1" and "0 : 1" into "2 : 10 : 1", losing the period boundary.
    const lines=document.body.innerText.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    const end=lines.indexOf('Spiel beendet'),date=lines.indexOf('Geplantes Datum',end);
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
    if(scores.length>1)return '';
    const output=lines.slice(end-2,end+2);
    if(scores.length===1)output.push('Spielstand',...scores[0]);
    else {
      const j=lines.indexOf('Spielstand',end);
      if(j<end||j>=date)return '';
      output.push(...lines.slice(j,Math.min(date,j+6)));
    }
    // Only the fields used for this assignment leave the page context.
    for(let i=date;i<lines.length;i++){
      const field=/^(Geplantes Datum|Geplante Uhrzeit|Ort|Spielort|Eishalle|(?:[1-4]\.\s*)?(?:Schiedsrichter|Hauptschiedsrichter|Linienrichter|HSR|LSR|LR)(?:\s+[1-4])?)(?:\s*:\s*(.*))?$/i.exec(lines[i]);
      if(field && (field[2] || lines[i+1]))output.push(field[1],field[2] || lines[i+1]);
    }
    return output.join('\n');
  });
  return readSheet(text,target.url);
}
export async function browserSheet(env,link) {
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
    try{return await visibleSheet(page,link)}
    finally{if(denied)throw Error('REPORT_DENIED')}
  } finally {await browser.close();}
}
