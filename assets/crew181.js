globalThis.RefProCrew=(()=>{
  const key=name=>String(name||'').normalize('NFC').toLowerCase().replace(/ä/g,'ae').replace(/ö/g,'oe').replace(/ü/g,'ue').replace(/ß/g,'ss')
    .normalize('NFD').replace(/\p{M}/gu,'').replace(/[^\p{L}]+/gu,' ').trim().split(/\s+/).sort().join(' ');
  const words=name=>String(name||'').trim().split(/\s+/).filter(Boolean);
  function nameParts(name){
    const value=String(name||'').trim();
    const parts=words(value.replace(/,/g,' '));
    if(!parts.length)return {surname:'',given:''};
    // An explicit comma, or a trailing initial, indicates surname-first.
    const reverse=value.includes(',') || parts.length>1 && /^\p{L}\.$/u.test(parts.at(-1)) ||
      parts.length===2 && /^[\p{Lu}\p{M}-]+$/u.test(parts[0]) && !/^[\p{Lu}\p{M}-]+$/u.test(parts[1]);
    const surname=reverse?parts[0]:parts.at(-1);
    const given=reverse?parts.slice(1).join(' '):parts.slice(0,-1).join(' ');
    return {surname:key(surname),given:key(given),display:surname,short:!given||words(key(given)).every(v=>v.length===1)};
  }
  function samePerson(left,right){
    if(!key(left)||!key(right))return false;
    if(key(left)===key(right))return true;
    const a=nameParts(left),b=nameParts(right);
    if(!a.surname||a.surname!==b.surname)return false;
    if(!a.given||!b.given)return true;
    // Do not merge two different full first names or contradictory initials.
    return (a.short||b.short) && a.given[0]===b.given[0];
  }
  function expectedRole(assignment){
    return /^(?:lsr|lr|lsp|lm|linienrichter|linesman|linesperson|line|lines)\s*[12]?$/i.test(String(assignment||'').trim())?'LSR':
      /^(?:hsr|hauptschiedsrichter|hauptreferee|head referee|head|sr|schiedsrichter|referee|ref)\s*[12]?$/i.test(String(assignment||'').trim())?'HSR':'';
  }
  function ownOfficial(row,self,assignment=''){
    if(!key(self)||/coach|mentor|beobachter|supervisor|observer/i.test(assignment))return null;
    const people=RefProScheduleData.officials(row);
    if(new Set(people.map(p=>key(p.name))).size!==people.length)return null;
    const exact=people.filter(p=>key(p.name)===key(self));
    const matches=exact.length&&!nameParts(self).short?exact:people.filter(p=>samePerson(p.name,self));
    if(matches.length!==1)return null;
    const expected=expectedRole(assignment);
    return !expected||matches[0].role===expected?matches[0]:null;
  }
  // The match identity, date and teams must be verified by the caller.
  function teammates(row,self,assignment=''){
    const own=ownOfficial(row,self,assignment);
    if(!own)return '';
    return RefProScheduleData.officials(row).filter(p=>key(p.name)!==key(own.name)).map(p=>p.role+' '+p.name).join('; ');
  }
  function ownRole(people,self){
    return ownOfficial({officials:people},self)?.role||'';
  }
  function calendar(description,self,includeOwnRole=false){
    const officials=[];
    for(const line of description.split(/\r?\n/)){
      const m=/^\s*(HSR|LR|LSR|Hauptschiedsrichter|Linienrichter)\s*[12]?\s*:\s*(.+)$/i.exec(line);
      if(!m)continue;
      for(const name of m[2].split(/[;\/]/))officials.push({role:m[1],name});
    }
    const members=new Map(), people=RefProScheduleData.officials({officials});
    const own=ownOfficial({officials:people},self);
    for(const p of people){
      if(key(p.name)!==key(own?.name))members.set(key(p.name),p.role+' '+p.name);
    }
    const role=includeOwnRole && ownRole(people,self);
    return {...(members.size?{colleagues:[...members.values()].join('; ')}:{}),...(role?{assignmentRole17:role}:{})};
  }
  function parse(value){
    if(typeof value!=='string')return [];
    return value.split(/[;\n/]| +& +|,(?=\s*(?:HSR|LSR|LR)\b)/i).flatMap(part=>{
      const match=part.trim().match(/^(?:(HSR|LR|LSR|Hauptschiedsrichter|Linienrichter)\s*:?\s+)?(.+?)(?:\s+\((HSR|LR|LSR)\))?$/i);
      if(!match)return [];
      const name=match[2].normalize('NFC').trim().replace(/^([^,]+),\s*([^,]+)$/,'$2 $1').replace(/\s+/g,' ');
      if(!/^\p{L}[\p{L} .’'-]{1,89}$/u.test(name)||/^(offen|unbekannt|tba|nn|n\.n\.)$/i.test(name))return [];
      const type=match[1]||match[3];
      return [{name,role:type?(/^h/i.test(type)?'HSR':'LSR'):'offen'}];
    });
  }
  function ranking(games,me,role=''){
    const stats=new Map(),seen=new Set();
    const identities=[...new Map(games.flatMap(g=>parse(g.colleagues)).map(p=>[key(p.name),p.name])).values()];
    const canonical=name=>{
      const part=nameParts(name);
      if(!part.short)return name;
      const full=identities.filter(v=>!nameParts(v).short&&samePerson(v,name));
      if(full.length===1)return full[0];
      if(full.length>1)return name;
      const candidates=identities.filter(v=>nameParts(v).given&&samePerson(v,name));
      return !part.given&&candidates.length===1?candidates[0]:name;
    };
    for(const g of games){
      if(['Abgesagt','Abgelehnt','Verschoben','Angefragt'].includes(g.status))continue;
      const official = globalThis.RefProFees?.isDel2(g) ? '' : g.officialKey17 || g.officialId15 && 'deb-online.live:'+g.officialId15;
      const id=official||g.calendarUid||g.id;
      if(!id||seen.has(id))continue;
      const members=new Map();
      for(const p of parse(g.colleagues)){
        if(samePerson(p.name,me))continue;
        p.name=canonical(p.name);
        const k=key(p.name);
        if(!k)continue;
        if(!members.has(k)||members.get(k).role==='offen')members.set(k,p);
      }
      if(members.size)seen.add(id);
      for(const [k,p] of members){
        if(role&&role!==p.role)continue;
        const row=stats.get(k)||{name:p.name,count:0,HSR:0,LSR:0,offen:0,games:[]};
        row.count++;row[p.role]++;row.games.push({game:g,role:p.role});stats.set(k,row);
      }
    }
    return [...stats.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'de'));
  }
  let filter='';
  function details(index){
    const row=ranking(RefProStatistics.completed(),db.profile.name,filter)[index];
    if(!row)return;
    const entries=row.games.slice().sort((a,b)=>String(b.game.date).localeCompare(String(a.game.date)));
    show(`<h2>${esc(row.name)}</h2><p>Gemeinsame Einsätze · ${row.count}</p>`+
      entries.map(({game:g,role})=>`<button class="menu19" onclick="RP17Features.gameDetails(${esc(JSON.stringify(g.id))})">
        <b>${esc(role)}</b><span>${esc([g.home,g.away].filter(Boolean).join(' – ')||g.venue||g.city||'Spiel')}
        <small>${esc([date(g.date),g.league,g.officialRole181||g.role].filter(Boolean).join(' · '))}</small></span><span>›</span></button>`).join('')+
      '<button class="secondary" onclick="closeModal()">Schließen</button>');
  }
  function panel(done){
    const games=done.map(x=>x.game);
    const rows=ranking(games,db.profile.name,filter);
    const assigned=games.filter(g=>parse(g.colleagues).some(p=>!samePerson(p.name,db.profile.name)));
    const options=[['','Alle Funktionen'],['HSR','Hauptschiedsrichter'],['LSR','Linienrichter'],['offen','Ohne Funktion']];
    return `<section class="rp181-crew pair19" id="crew19"><div class="card"><h2>Gemeinsame Einsätze</h2>
      <label>Funktion des Kollegen<select onchange="RefProCrew.select(this.value)">${options.map(([id,text])=>'<option value="'+id+'" '+(id===filter?'selected':'')+'>'+text+'</option>').join('')}</select></label>
      ${rows.length?rows.map((r,i)=>`<button class="rank19" onclick="RefProCrew.details(${i})">
        <span class="initial19">${esc(r.name.split(/\s+/).slice(0,2).map(p=>p[0]).join(''))}</span>
        <span>${esc(r.name)}<small>${[r.HSR?'HSR '+r.HSR:'',r.LSR?'LSR '+r.LSR:'',r.offen?'ohne Angabe '+r.offen:''].filter(Boolean).join(' · ')}</small></span>
        <strong>${r.count}</strong></button>`).join(''):'<p>Noch keine passenden Einsätze.</p>'}
      </div><div class="card"><h2>Vollständigkeit</h2>
      ${RefProShell.progress('Spiele mit Kollegen',assigned.length,games.length)}
      <p class="muted">Jeder gemeinsame Einsatz zählt einmal. Wähle einen Namen, um die Spiele zu sehen.</p>
      <button class="stat-link" onclick="RefProShell.past()">Spielberichte ansehen ›</button></div></section>`;
  }
  return {key,samePerson,ownOfficial,teammates,ownRole,calendar,ranking,parse,panel,details,reset:()=>{filter=""},select:value=>{filter=value;render();document.querySelector('.rp181-crew')?.scrollIntoView()}};
})();
