globalThis.RefProCrew=(()=>{
  const key=name=>String(name||'').normalize('NFC').toLowerCase().replace(/ä/g,'ae').replace(/ö/g,'oe').replace(/ü/g,'ue').replace(/ß/g,'ss')
    .normalize('NFD').replace(/\p{M}/gu,'').replace(/[^\p{L}]+/gu,' ').trim().split(/\s+/).sort().join(' ');
  // A public report alone does not establish that the current user worked this game.
  function teammates(row,self,assignment=''){
    if(/coach|mentor|beobachter|supervisor|observer/i.test(assignment))return '';
    const expected=/^(?:lsr|lr|lsp|lm|linienrichter|linesman|linesperson|line|lines)\s*[12]?$/i.test(String(assignment||'').trim())?'LSR':
      /^(?:hsr|hauptschiedsrichter|hauptreferee|head referee|head|sr|schiedsrichter|referee|ref)\s*[12]?$/i.test(String(assignment||'').trim())?'HSR':'';

    const own=key(self);
    if(!own)return '';
    const people=RefProScheduleData.officials(row);
    const unique=new Set(people.map(p=>key(p.name)));
    if(!unique.has(own)||unique.size!==people.length)return '';
    if(expected && !people.some(p=>key(p.name)===own && p.role===expected))return '';
    return people.filter(p=>key(p.name)!==own).map(p=>p.role+' '+p.name).join('; ');
  }
  function ownRole(people,self){
    const identity=key(self);
    if(!identity)return '';
    const roles=[...new Set(people.filter(p=>key(p.name)===identity).map(p=>p.role))];
    return roles.length===1 ? roles[0] : '';
  }
  function calendar(description,self,includeOwnRole=false){
    const officials=[];
    for(const line of description.split(/\r?\n/)){
      const m=/^\s*(HSR|LR|LSR|Hauptschiedsrichter|Linienrichter)\s*[12]?\s*:\s*(.+)$/i.exec(line);
      if(!m)continue;
      for(const name of m[2].split(/[;\/]/))officials.push({role:m[1],name});
    }
    const members=new Map(), people=RefProScheduleData.officials({officials});
    for(const p of people){
      if(key(p.name)!==key(self))members.set(key(p.name),p.role+' '+p.name);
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
    const stats=new Map(),self=key(me),seen=new Set();
    for(const g of games){
      if(['Abgesagt','Abgelehnt','Verschoben','Angefragt'].includes(g.status))continue;
      const official = globalThis.RefProFees?.isDel2(g) ? '' : g.officialKey17 || g.officialId15 && 'deb-online.live:'+g.officialId15;
      const id=official||g.calendarUid||g.id;
      if(!id||seen.has(id))continue;
      const members=new Map();
      for(const p of parse(g.colleagues)){
        const k=key(p.name);
        if(!k||k===self)continue;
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
    const assigned=games.filter(g=>parse(g.colleagues).some(p=>key(p.name)!==key(db.profile.name)));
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
  return {key,teammates,ownRole,calendar,ranking,parse,panel,details,reset:()=>{filter=""},select:value=>{filter=value;render();document.querySelector('.rp181-crew')?.scrollIntoView()}};
})();
