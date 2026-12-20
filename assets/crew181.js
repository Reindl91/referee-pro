globalThis.RefProCrew=(()=>{
  const key=name=>String(name||'').toLowerCase().replace(/ä/g,'ae').replace(/ö/g,'oe').replace(/ü/g,'ue').replace(/ß/g,'ss')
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
  function calendar(description,self){
    const officials=[];
    for(const line of description.split(/\r?\n/)){
      const m=/^\s*(HSR|LR|LSR|Hauptschiedsrichter|Linienrichter)\s*[12]?\s*:\s*(.+)$/i.exec(line);
      if(!m)continue;
      for(const name of m[2].split(/[;\/]/))officials.push({role:m[1],name});
    }
    const members=new Map();
    for(const p of RefProScheduleData.officials({officials})){
      if(key(p.name)!==key(self))members.set(key(p.name),p.role+' '+p.name);
    }
    return members.size?{colleagues:[...members.values()].join('; ')}:{};
  }
  function parse(value){
    if(typeof value!=='string')return [];
    return value.split(/[;\n/]| +& +|,(?=\s*(?:HSR|LSR|LR)\b)/i).flatMap(part=>{
      const match=part.trim().match(/^(?:(HSR|LR|LSR|Hauptschiedsrichter|Linienrichter)\s*:?\s+)?(.+?)(?:\s+\((HSR|LR|LSR)\))?$/i);
      if(!match)return [];
      const name=match[2].trim().replace(/^([^,]+),\s*([^,]+)$/,'$2 $1').replace(/\s+/g,' ');
      if(!/^\p{L}[\p{L} .’'-]{1,89}$/u.test(name)||/^(offen|unbekannt|tba|nn|n\.n\.)$/i.test(name))return [];
      const type=match[1]||match[3];
      return [{name,role:type?(/^h/i.test(type)?'HSR':'LSR'):'offen'}];
    });
  }
  function ranking(games,me,role=''){
    const stats=new Map(),self=key(me),seen=new Set();
    for(const g of games){
      if(['Abgesagt','Abgelehnt','Verschoben','Angefragt'].includes(g.status))continue;
      const id=g.officialKey17||g.officialId15&&'deb-online.live:'+g.officialId15||g.calendarUid||g.id;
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
        const row=stats.get(k)||{name:p.name,count:0,HSR:0,LSR:0,offen:0};
        row.count++;row[p.role]++;stats.set(k,row);
      }
    }
    return [...stats.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'de'));
  }
  let filter='';
  function panel(done){
    const rows=ranking(done.map(x=>x.game),db.profile.name,filter);
    const options=[['','Alle Funktionen'],['HSR','Hauptschiedsrichter'],['LSR','Linienrichter'],['offen','Ohne Funktion']];
    return '<section class="card rp181-crew"><h2>Gemeinsame Einsätze</h2><p class="muted">Es gelten die Saison- und Spielklassenfilter oben. Jedes absolvierte Spiel zählt einmal pro Person.</p>'+
      '<label>Funktion des Kollegen<select onchange="RefProCrew.select(this.value)">'+options.map(([id,text])=>'<option value="'+id+'" '+(id===filter?'selected':'')+'>'+text+'</option>').join('')+'</select></label>'+
      (rows.length?'<ol>'+rows.map(r=>'<li><b>'+esc(r.name)+'</b> · '+r.count+' ×<br><small>'+[r.HSR?'HSR '+r.HSR:'',r.LSR?'LSR '+r.LSR:'',r.offen?'ohne Angabe '+r.offen:''].filter(Boolean).join(' · ')+'</small></li>').join('')+'</ol>':
      '<p>Noch keine passenden Einsätze. Trenne unter „Kollegen“ mehrere Namen mit Semikolon.</p>')+'</section>';
  }
  return {key,teammates,calendar,ranking,parse,panel,select:value=>{filter=value;render();document.querySelector('.rp181-crew')?.scrollIntoView()}};
})();
