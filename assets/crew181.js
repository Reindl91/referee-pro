globalThis.RefProCrew=(()=>{
  const key=name=>String(name||'').normalize('NFC').toLowerCase().replace(/ä/g,'ae').replace(/ö/g,'oe').replace(/ü/g,'ue').replace(/ß/g,'ss')
    .normalize('NFD').replace(/\p{M}/gu,'').replace(/[^\p{L}]+/gu,' ').trim().split(/\s+/).sort().join(' ');
  const words=name=>String(name||'').trim().split(/\s+/).filter(Boolean);
  // Common given names are orientation hints, not identity keys. Unknown names
  // are resolved against the existing personal game pool below.
  const givenHints=new Set(('alex alexander alexandra alexandros alexis andreas andre andré andy anton ben benjamin bernhard christian christoph christopher daniel david dominik felix florian frank franz hannes hans heinrich jan jannik jens johann johannes jonas josef julian kai kevin klaus lars leon luca lukas manuel marco marc mark markus martin matthias matthaeus maximilian max michael moritz nico niklas oliver patrick paul peter philipp ralf rene rené robert ruben sebastian simon stefan stephan thomas tim tobias tom viktor yannick').split(' ').map(key));
  function nameParts(name,known=new Set()){
    const value=String(name||'').trim();
    const parts=words(value.replace(/,/g,' '));
    if(!parts.length)return {surname:'',given:''};
    // An explicit comma, or a trailing initial, indicates surname-first.
    const first=key(parts[0]),last=key(parts.at(-1));
    const leadingInitial=parts.length>1 && /^\p{L}\.?$/u.test(parts[0]);
    const reverse=value.includes(',') || parts.length>1 && /^\p{L}\.?$/u.test(parts.at(-1)) ||
      parts.length===2 && !leadingInitial && (
        /^[\p{Lu}\p{M}-]+$/u.test(parts[0]) && !/^[\p{Lu}\p{M}-]+$/u.test(parts[1]) && !givenHints.has(first) ||
        known.has(first) && !known.has(last) ||
        givenHints.has(last) && !givenHints.has(first) && !known.has(last)
      );
    const surname=reverse?parts[0]:parts.at(-1);
    const given=reverse?parts.slice(1).join(' '):parts.slice(0,-1).join(' ');
    return {surname:key(surname),given:key(given),display:surname,fullDisplay:[given,surname].filter(Boolean).join(' '),short:!given||words(key(given)).every(v=>v.length===1)};
  }
  const surnameKey=name=>nameParts(name).surname;
  function samePerson(left,right){
    if(key(left)&&key(left)===key(right))return true; // verified full-name order variants
    const surname=surnameKey(left);
    return !!surname && surname===surnameKey(right);
  }
  // Self-exclusion is different from the statistical grouping key:
  // a known different first name can establish that a colleague is not oneself.
  function sameKnownPerson(left,right,resolve=nameParts){
    if(key(left)&&key(left)===key(right))return true;
    const a=resolve(left),b=resolve(right);
    if(!a.surname||a.surname!==b.surname)return false;
    if(!a.given||!b.given)return true;
    return (a.short||b.short)&&a.given[0]===b.given[0];
  }
  function expectedRole(assignment){
    return /^(?:lsr|lr|lsp|lm|linienrichter|linesman|linesperson|line|lines)\s*[12]?$/i.test(String(assignment||'').trim())?'LSR':
      /^(?:hsr|hauptschiedsrichter|hauptreferee|head referee|head|sr|schiedsrichter|referee|ref)\s*[12]?$/i.test(String(assignment||'').trim())?'HSR':'';
  }
  function ownOfficial(row,self,assignment=''){
    if(!key(self)||/coach|mentor|beobachter|supervisor|observer/i.test(assignment))return null;
    const people=RefProScheduleData.officials(row);
    if(new Set(people.map(p=>key(p.name))).size!==people.length)return null;
    let matches=people.filter(p=>samePerson(p.name,self));
    // A surname is normally sufficient. If the report has two people with the
    // same surname, a single exact full name may distinguish them, but never
    // guess from an initial or an unknown first name.
    if(matches.length>1&&!nameParts(self).short){
      const exact=matches.filter(p=>key(p.name)===key(self));
      if(exact.length===1&&matches.every(p=>p===exact[0]||
        !nameParts(p.name).short&&!sameKnownPerson(p.name,self)))matches=exact;
    }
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
  const excludedStatus=status=>['Abgesagt','Abgelehnt','Verschoben','Angefragt','Abgebrochen'].includes(status);
  // Build one orientation per exact unordered full name, then group solely by
  // the resolved surname. This also handles unfamiliar names in reverse order.
  function identityResolver(games,me){
    const names=games.filter(g=>!excludedStatus(g.status)).flatMap(g=>parse(g.colleagues).map(p=>p.name));
    if(me)names.unshift(me);
    const known=new Set(), canonical=new Map();
    for(const name of names){
      const parts=words(name),a=key(parts[0]),b=key(parts.at(-1));
      if(parts.length===1 || parts.length===2 && (
        /^\p{L}\.?$/u.test(parts[0]) || /^\p{L}\.?$/u.test(parts.at(-1)) ||
        givenHints.has(a)!==givenHints.has(b) ||
        /^[\p{Lu}\p{M}-]+$/u.test(parts[0])!==/^[\p{Lu}\p{M}-]+$/u.test(parts.at(-1))
      ))known.add(nameParts(name).surname);
    }
    for(const name of names){
      const part=nameParts(name,known),k=key(name);
      if(!part.surname||!k)continue;
      const before=canonical.get(k);
      if(!before || known.has(part.surname)&&!known.has(before.surname))canonical.set(k,part);
    }
    return name=>canonical.get(key(name))||nameParts(name,known);
  }
  // Names are labels only: all counts and role filters use the surname key.
  // Consult the full personal game pool for labels even when a league is selected.
  function ranking(games,me,role='',identityGames=games){
    const stats=new Map(),seen=new Set(),identities=new Map();
    const resolve=identityResolver([...identityGames,...games],me);
    for(const g of identityGames){
      if(excludedStatus(g.status))continue;
      for(const p of parse(g.colleagues)){
        const part=resolve(p.name);
        if(!part.surname)continue;
        const entry=identities.get(part.surname)||{surname:part.display,full:new Map()};
        if(!part.short)entry.full.set(part.given,part.fullDisplay);
        identities.set(part.surname,entry);
      }
    }
    const label=name=>{
      const part=resolve(name),entry=identities.get(part.surname);
      const full=[...(entry?.full||[])].sort((a,b)=>b[0].length-a[0].length);
      // An unambiguous prefix (Alex/Alexander) can use the longer display name.
      return full.length && full.every(([given])=>given.length>=2&&full[0][0].startsWith(given))
        ?full[0][1]:entry?.surname||part.display;
    };
    for(const g of games){
      if(excludedStatus(g.status))continue;
      const official = globalThis.RefProFees?.isDel2(g) ? '' : g.officialKey17 || g.officialId15 && 'deb-online.live:'+g.officialId15;
      const id=official||g.calendarUid||g.id;
      if(!id||seen.has(id))continue;
      const members=new Map();
      for(const p of parse(g.colleagues)){
        if(sameKnownPerson(p.name,me,resolve))continue;
        const k=resolve(p.name).surname;
        if(!k)continue;
        const previous=members.get(k);
        if(!previous)members.set(k,p);
        else if(previous.conflict)continue;
        else if(previous.role==='offen')members.set(k,p);
        else if(p.role!=='offen'&&previous.role!==p.role)
          members.set(k,{...previous,role:'offen',conflict:true});
      }
      if(members.size)seen.add(id);
      for(const [k,p] of members){
        if(role&&role!==p.role)continue;
        const row=stats.get(k)||{name:label(p.name),count:0,HSR:0,LSR:0,offen:0,games:[]};
        row.count++;row[p.role]++;row.games.push({game:g,role:p.role});stats.set(k,row);
      }
    }
    return [...stats.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'de'));
  }
  let filter='';
  function details(index){
    const row=ranking(RefProStatistics.completed(),db.profile.name,filter,db.games)[index];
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
    const rows=ranking(games,db.profile.name,filter,db.games);
    const resolve=identityResolver(db.games,db.profile.name);
    const assigned=games.filter(g=>parse(g.colleagues).some(p=>!sameKnownPerson(p.name,db.profile.name,resolve)));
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
  return {key,surnameKey,samePerson,ownOfficial,teammates,ownRole,calendar,ranking,parse,panel,details,reset:()=>{filter=""},select:value=>{filter=value;render();document.querySelector('.rp181-crew')?.scrollIntoView()}};
})();
