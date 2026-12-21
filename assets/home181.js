globalThis.RefProHome=(()=>{
  // Persist positions by stable numeric IDs, independently for each surface.
  const surfaces={
    home181:{id:'rp181-home',title:'Übersicht anpassen',grid:'grid',
      labels:['Absolvierte Spiele','Spielhonorare','Überschuss nach Kosten','Persönliche Fahrtkosten']},
    stats181:{id:'rp181-stats',title:'Kennzahlen anpassen',grid:'rp18-kpis',
      labels:['Absolvierte Spiele','Zukünftige Einsätze','Honorar · absolviert','Fahrtkosten · kalkuliert',
        'Sonstige Aufwendungen','Überschuss · kalkulatorisch','Ø Honorar je Spiel','Ø Spiel-Überschuss','Gefahrene Kilometer']}
  };
  function settings(profile,key='home181'){
    const pref=profile[key]||{};
    const ids=surfaces[key].labels.map((_,i)=>i);
    const valid=values=>Array.isArray(values)?values.filter(id=>ids.includes(id)):[];
    return {order:[...new Set([...valid(pref.order),...ids])],hidden:[...new Set(valid(pref.hidden))]};
  }
  function panel(cards,key='home181'){
    const {order,hidden}=settings(db.profile,key);
    const {labels,id,title,grid}=surfaces[key];
    const visible=order.filter(i=>!hidden.includes(i)).map(i=>cards[i]).join('');
    return (visible?'<div class="'+grid+'">'+visible+'</div>':'')+
      '<details id="'+id+'"><summary>'+title+'</summary>'+
      order.map((i,pos)=>'<div class="row spread"><label><input type="checkbox" style="width:auto" '+(hidden.includes(i)?'':'checked')+
        ' onchange="RefProHome.change('+i+',0,\''+key+'\')"> '+labels[i]+'</label><div>'+
        [-1,1].map(dir=>'<button type="button" class="secondary" aria-label="'+labels[i]+(dir<0?' nach oben':' nach unten')+
        '" '+(order[pos+dir]===undefined?'disabled':'')+' onclick="RefProHome.change('+i+','+dir+',\''+key+'\')">'+(dir<0?'↑':'↓')+'</button>').join('')+
        '</div></div>').join('')+
      '<button type="button" class="secondary" onclick="RefProHome.change(null,0,\''+key+'\')">Standard wiederherstellen</button></details>';
  }
  function change(i,dir,key='home181'){
    if(!Object.hasOwn(surfaces,key)||![-1,0,1].includes(dir))return;
    const old=db.profile[key],p=settings(db.profile,key),pos=p.order.indexOf(i);
    if(i===null)db.profile[key]=settings({},key);
    else{
      if(pos<0||p.order[pos+dir]===undefined)return;
      if(dir)[p.order[pos],p.order[pos+dir]]=[p.order[pos+dir],i];
      else p.hidden=p.hidden.includes(i)?p.hidden.filter(id=>id!==i):[...p.hidden,i];
      db.profile[key]=p;
    }
    if(save()===false)db.profile[key]=old;
    render();
    const menu=document.getElementById(surfaces[key].id);
    if(menu){
      menu.open=true;
      const row=menu.querySelectorAll('.row')[settings(db.profile,key).order.indexOf(i)];
      const target=dir?row?.querySelectorAll('button')[dir===1?1:0]:row?.querySelector('input');
      (target&&!target.disabled?target:row?.querySelector('input')||menu.querySelector('summary')).focus({preventScroll:true});
    }
  }
  return {panel,change,settings};
})();

// The navigation shell only reads the workspace. All editing stays in the existing flows.
globalThis.RefProShell = (() => {
  const tabs=[['Home','⌂'],['Spiele','▦'],['Finanzen','€'],['Statistik','▥'],['Mehr','☰']];
  const attr=value=>esc(JSON.stringify(value));
  function nav(current){
    const active=tabs.some(([id])=>id===current)?current:'Mehr';
    return tabs.map(([name,icon])=>`<button type="button" ${active===name?'class="active" aria-current="page"':''} onclick="RefProShell.open(${attr(name)})"><span aria-hidden="true">${icon}</span>${name}</button>`).join('');
  }
  function open(name){
    go(name);
    if(tab===name)window.scrollTo(0,0);
  }
  function more(){
    const entries=[['Profil','◎','Mein Profil','Persönliche Einstellungen und Verbände'],
      ...(RP17Beta.has('coaching')?[['Coaching','▤','Meine Coachingberichte','Berichte und Rückmeldungen']]:[]),
      ['Regelwerk','▧','Regelwerk & Dokumente','Regelbücher, SpD, Zusatzmeldungen und Kontakte']];
    return `<h1>Mehr</h1><p class="muted">Meine Unterlagen und Einstellungen</p><section class="card">
      ${entries.map(([key,icon,label,detail])=>`<button class="menu19" onclick="RefProShell.open(${attr(key)})"><span aria-hidden="true">${icon}</span><span><b>${label}</b><small>${detail}</small></span><span aria-hidden="true">›</span></button>`).join('')}
      <button class="menu19" onclick="RefProShell.account()"><span aria-hidden="true">↻</span><span><b>Synchronisierung</b><small>Gerät und Cloud</small></span><span aria-hidden="true">›</span></button>
    </section>`;
  }
  function account(){
    open('Profil');
    const el=document.querySelector('[data-settings-group="account"]');
    if(el){el.open=true;el.scrollIntoView()}
  }
  function progress(label,n,total){
    return `<div class="row spread"><span class="muted">${label}</span><b>${n} / ${total}</b></div><progress class="rp19-progress" aria-label="${label}" value="${n}" max="${total||1}"></progress>`;
  }
  function past(){
    gameTab14='past';open('Spiele');
  }
  function home(next,done,cards){
    const recent=done.slice().sort((a,b)=>(b.date+(b.time||'')).localeCompare(a.date+(a.time||''))).slice(0,3);
    const imports=db.games.filter(g=>active14(g)&&g.date<today()&&(g.historyImport17||g.excelId));
    const name=RefProProfile.firstName(db.profile);
    return `<h1>${name?'Servus, '+esc(name)+'!':'Übersicht'}</h1>
      <p class="muted">Deine persönliche Schiedsrichterzentrale</p>
      <div class="dash19"><div>
        ${next?gameCard(next,'home'):'<section class="card hero19"><h2>Nächster Einsatz</h2><p>Noch kein anstehender Einsatz.</p></section>'}
        <div class="row spread"><h2>Letzte Spiele</h2><button class="stat-link" onclick="RefProShell.past()">Alle Spiele ›</button></div>
        <div class="card">${recent.map(g=>`<button class="mini19" onclick="RP17Features.gameDetails(${attr(g.id)})"><span>${RefProClubs.title(g,central15,'home')}</span><b>${Number.isInteger(g.result15?.hs)&&Number.isInteger(g.result15?.as)?g.result15.hs+' : '+g.result15.as:'–'}</b><small>${esc([date(g.date),g.league].filter(Boolean).join(' · '))}</small></button>`).join('')||'<span class="muted">Noch keine abgeschlossenen Spiele.</span>'}</div>
        <button onclick="RefProGameLink.add()">+ Spiel hinzufügen</button></div>
        <div><div class="row spread"><h2>Meine Saison</h2><small>${esc(season)}</small></div>
        ${RefProHome.panel(cards)}
        <h2>Datenabgleich</h2><div class="card"><h3>Historische Spiele</h3>
        ${imports.length?progress('Zuordnungen',imports.filter(g=>g.officialId15).length,imports.length)+progress('Mit Besetzung',imports.filter(g=>RefProCrew.parse(g.colleagues).length).length,imports.length):'<p>Noch keine vergangenen Tabellenimporte.</p>'}
        <p class="muted">Ergebnisse und Schiedsrichterteams werden getrennt ergänzt.</p>
        <button class="stat-link" onclick="RefProShell.past()">Vergangene Spiele ansehen ›</button></div></div></div>`;
  }
  function facts(g){
    const p=RefProTime.plan(g,db.profile);
    return '<div class="facts19">'+[['Abfahrt',RefProTime.clock(p.departure)],['Ankunft Halle',RefProTime.clock(p.arrival)],['Honorar',hasNum(g.fee)?money(g.fee):'Offen']].map(([label,v])=>`<div><small>${label}</small><b>${esc(v||'–')}</b></div>`).join('')+'</div>';
  }
  function leaguePicker(){
    const list=[...new Set(games().map(g=>g.league).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'de',{numeric:true}));
    return `<select id="rp19-league" aria-label="Spiele nach Liga" onchange="filterGames()"><option value="">Alle Ligen</option>${list.map(v=>`<option>${esc(v)}</option>`).join('')}</select>`;
  }
  return {nav,more,account,open,home,past,facts,progress,leaguePicker};
})();
