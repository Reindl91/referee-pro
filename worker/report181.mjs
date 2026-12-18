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
  for(let k=j;k<lines.length-1;k++){
    const m=/^(?:[1-4]\.\s*)?(Schiedsrichter|Hauptschiedsrichter|Linienrichter)$/i.exec(lines[k]);
    if(m && /^[\p{L}\p{M} .’'-]{3,100}$/u.test(lines[k+1]) && !/^(?:Cheftrainer|Linienrichter|Schiedsrichter)/i.test(lines[k+1]))
      officials.push({role:m[1].toLowerCase()==='linienrichter'?'LSR':'HSR',name:lines[k+1]});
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
    date,time:after('Geplante Uhrzeit'),venue:after('Ort'),hs:+score[1],as:+score[2],periods,officials,
    finish:shootout?'SO':ot?'OT':'REG',overtime:ot,shootout});
}

export async function visibleSheet(page,link) {
  const target=RefProScheduleData.gameLink(link);
  if(!target) return null;
  await page.goto(target.url,{waitUntil:'domcontentloaded',timeout:15000});
  await page.waitForFunction(()=>document.body.innerText.includes('Spiel beendet'),{timeout:10000});
  await page.evaluate(()=>{
    const tab=[...document.querySelectorAll('button,a,li,span,div')].find(el=>el.textContent.trim()==='Spielbericht');
    tab?.click();
  });
  await page.waitForFunction(()=>document.body.innerText.includes('Geplantes Datum'),{timeout:8000});
  if(RefProScheduleData.gameLink(page.url())?.id!==target.id)return null;
  return readSheet(await page.evaluate(()=>document.body.innerText),target.url);
}
export async function browserSheet(env,link) {
  const {default:puppeteer}=await import('@cloudflare/puppeteer');
  const browser=await puppeteer.launch(env.BROWSER);
  try {
    const page=await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request',req=>{
      const u=new URL(req.url());
      const allow=u.protocol==='https:' && (u.hostname==='deb-online.live'||u.hostname==='api.hockeydata.net') &&
        ['document','script','fetch','xhr','stylesheet'].includes(req.resourceType());
      (allow?req.continue():req.abort()).catch(()=>{});
    });
    return await visibleSheet(page,link);
  } finally {await browser.close();}
}
