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
