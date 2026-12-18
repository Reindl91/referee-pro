globalThis.RefProStatistics = (() => {
  const {gameFinance, round} = RefProData;
  const sum = (rows, get) => round(rows.reduce((total,row) => total + (get(row) ?? 0), 0));
  const dimensions = {season:'Saison', month:'Monat', org:'Verband', league:'Spielklasse', role:'Funktion', system:'Spielsystem', age:'Altersklasse'};
  const classify = game => ({season:game.season || '', month:game.date?.slice(0,7) || '',
    org:game.deb16?.org || game.association || RefProFees.context(game)?.org || '',
    league:RefProFees.context(game)?.competition || game.league || '',
    role:RefProFees.roleFrom(game.role) || game.role || '', system:RefProFees.systemFrom(game.system) || game.system || '',
    age:RefProClubs.statisticsAge(game) || ''});
  const matches = (entry, filters) => Object.entries(filters).every(([key,value]) => !value || String(entry[key]) === value);

  function finance(rows, expenses = []) {
    const confirmed = rows.filter(row => row.gross !== null && (row.game.feeConfirmed || row.game.paid));
    const fee = sum(rows,row => row.gross), receipts = sum(rows,row => row.reimbursement);
    const costRecorded = sum(rows,row => row.recordedTravel) + sum(expenses.filter(e => e.importTravelExpense17),e => Number(e.amount) || 0);
    const costEstimated = sum(rows.filter(row => row.recordedTravel === null),row => row.calculatedTravel);
    const other = sum(rows,row => row.other) + sum(expenses.filter(e => !e.importTravelExpense17),e => Number(e.amount) || 0);
    const confirmedFee = sum(confirmed,row => row.gross);
    const paidFee = sum(rows.filter(row => row.game.paid === true || row.game.paymentState === 'Bezahlt'),row => row.gross);
    const known = rows.filter(row => row.gross !== null), complete = rows.filter(row => row.net !== null);
    const completeIds = new Set(complete.map(row => row.game.id));
    const gameExpenses = sum(expenses.filter(e => completeIds.has(e.gameId)),e => Number(e.amount) || 0);
    const surplus = round(fee + receipts - costRecorded - costEstimated - other);
    const surplusRecorded = round(confirmedFee + receipts - costRecorded - other);
    const time = rows.length && rows.every(row => row.hours > 0 && row.net !== null) ? sum(rows,row => row.hours) : null;
    return {fee, confirmedFee, costRecorded:round(costRecorded), costEstimated, other:round(other), receipts,
      surplus, surplusRecorded, paidFee, confirmedCount:confirmed.length, missingFees:rows.length-known.length,
      missingTravel:rows.filter(row => row.travel === null).length,
      km:sum(rows,row => row.km), minutes:sum(rows,row => row.minutes),
      missingKm:rows.filter(row => row.km === null).length, missingMinutes:rows.filter(row => row.minutes === null).length,
      averageFee:known.length ? round(fee/known.length) : null,
      averageSurplus:complete.length ? round((sum(complete,row => row.net) - gameExpenses)/complete.length) : null,
      hourly:time ? round(surplus/time) : null};
  }

  function rowsBy(rows, expenses, key) {
    const groups = new Map(), bucket = label => {
      if (!groups.has(label)) groups.set(label, {label, done:[], future:[], expenses:[]});
      return groups.get(label);
    };
    for (const row of rows) bucket(row.classification[key] || 'Nicht erfasst')[row.state].push(row);
    const gameGroups = new Map(rows.filter(row => row.state === 'done').map(row => [row.game.id,row.classification[key] || 'Nicht erfasst']));
    for (const item of expenses) {
      const label = key === 'month' ? item.date?.slice(0,7) || 'Nicht erfasst' :
        key === 'season' ? item.season || 'Nicht erfasst' : gameGroups.get(item.gameId);
      if (label) bucket(label).expenses.push(item);
    }
    return [...groups.values()].map(item => ({...item, actual:finance(item.done,item.expenses), planned:finance(item.future)}));
  }

  function calculate({games, expenses, filters = {}, classifyGame = classify, stateOf, defaultRate, profile}) {
    const entries = games.map(game => ({game, state:stateOf(game), classification:classifyGame(game)}))
      .filter(row => ['done','future'].includes(row.state));
    const rows = entries.filter(row => matches(row.classification, filters)).map(row => ({...gameFinance(row.game,defaultRate),...row}));
    const included = new Set(rows.filter(row => row.state === 'done').map(row => row.game.id));
    const sportFilter = Object.keys(dimensions).some(key => !['month','season'].includes(key) && filters[key]);
    const personal = expenses.filter(item => (!filters.season || item.season === filters.season) &&
      (!filters.month || item.date?.startsWith(filters.month)) &&
      (item.gameId ? included.has(item.gameId) : !sportFilter));
    const done = rows.filter(row => row.state === 'done'), future = rows.filter(row => row.state === 'future');
    return {rows, done, future, personal, sportFilter, actual:finance(done,personal), planned:finance(future),
      timing:globalThis.RefProTime && {actual:RefProTime.summarize(done,profile,true,personal),
        estimated:RefProTime.summarize(done,profile,false,personal), planned:RefProTime.summarize(future,profile,false)},
      months:rowsBy(rows,personal,'month').sort((a,b) => a.label.localeCompare(b.label)),
      options:Object.fromEntries(Object.keys(dimensions).map(key => {
        const other = {...filters}; delete other[key];
        const values = entries.filter(row => matches(row.classification,other)).map(row => row.classification[key]).filter(Boolean);
        if (key === 'season' || key === 'month') for (const expense of expenses) {
          if (key === 'season' && expense.season) values.push(expense.season);
          if (key === 'month' && expense.date && (!other.season || expense.season === other.season)) values.push(expense.date.slice(0,7));
        }
        return [key,[...new Set(values)].sort((a,b) => a.localeCompare(b,'de',{numeric:true}))];
      }))};
  }

  const normalized = name => String(name || '').normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase('de');
  function partners(game,profile) {
    const manual = String(game.colleagues || '').trim();
    const entries = manual ? manual.split(/[;\n]+/).map(entry => {
      const match = /^(HSR|LSR)\s*[: ]\s*(.+)$/i.exec(entry.trim());
      return match ? {role:match[1],name:match[2]} : {name:entry};
    }) : game.officials181;
    const self = normalized(profile?.name);
    return RefProScheduleData.crew(entries).filter(person => normalized(person.name)!==self);
  }
  function ranking(games,profile) {
    const people = new Map(), seen = new Set();
    for (const game of [...games].sort((a,b)=>String(b.date).localeCompare(String(a.date)))) {
      const key = game.officialKey17 || game.officialId15 || game.id;
      if (seen.has(key)) continue;
      const crew = partners(game,profile);
      if (crew.length) seen.add(key);
      for (const person of crew) {
        const id = person.id ? 'id:'+person.id : 'name:'+normalized(person.name);
        if (!people.has(id)) people.set(id,{...person,matches:[]});
        people.get(id).matches.push({game,role:person.role});
      }
    }
    return [...people.values()].sort((a,b)=>b.matches.length-a.matches.length || a.name.localeCompare(b.name,'de'));
  }
  if (typeof document === 'undefined') return {calculate, finance, ranking};
  function crewPanel(done) {
    const rows = ranking(done.map(r=>r.game),db.profile);
    return '<section class="card"><h2>Gemeinsame Einsätze</h2>' +
      (rows.length ? rows.map(({name,id,matches},i)=>{
        const count = role=>matches.filter(m=>m.role===role).length;
        return '<details><summary>'+ (i+1)+'. '+esc(name)+(id?' · '+esc(id):'')+' · '+matches.length+
          ' Spiele · zuletzt '+esc(matches[0].game.date)+'</summary><p>'+count('HSR')+' HSR · '+count('LSR')+' LSR · '+count('')+' ohne Rolle</p>'+
          matches.map(({game:g,role})=>'<button type="button" class="secondary" onclick="editGame('+esc(JSON.stringify(g.id))+')">'+
            esc([g.date,g.season,g.league,g.home+' – '+g.away,role].filter(Boolean).join(' · '))+'</button>').join('')+'</details>';
      }).join('') : '<p>Noch keine Kollegen für diese Auswahl.</p>')+'</section>';
  }
  function widgetOrder(key,labels) {
    const stored = db.ui17?.[key];
    return [...new Set([...(Array.isArray(stored)?stored:[]),...Object.keys(labels)])].filter(k=>Object.hasOwn(labels,k));
  }
  function widgets(key,items) {
    const order=widgetOrder(key,items);
    const hidden=Array.isArray(db.ui17?.[key+'Hidden']) ? db.ui17[key+'Hidden'] : [];
    return '<details class="card"><summary>Ansicht anpassen</summary>'+order.map((k,i)=>
      `<div class="row"><label><input type="checkbox" style="width:auto" ${hidden.includes(k)?'':'checked'} onchange="RefProStatistics.configure('${key}','${k}',0)"> ${esc(items[k][0])}</label>`+
      (i?`<button type="button" class="secondary" aria-label="${esc(items[k][0])} nach oben" onclick="RefProStatistics.configure('${key}','${k}',-1)">↑</button>`:'')+'</div>').join('')+
      '</details><div class="'+(key==='home181'?'grid':'')+'">'+order.filter(k=>!hidden.includes(k)).map(k=>items[k][1]).join('')+'</div>';
  }
  function configure(key,k,move) {
    const names=key==='home181'?['games','fees','net','cost']:['crew','time','months'];
    const order=widgetOrder(key,Object.fromEntries(names.map(n=>[n,true])));
    const hidden=new Set(Array.isArray(db.ui17?.[key+'Hidden'])?db.ui17[key+'Hidden']:[]);
    const i=order.indexOf(k);
    if(move && i>0) [order[i-1],order[i]]=[order[i],order[i-1]];
    if(!move) hidden.has(k)?hidden.delete(k):hidden.add(k);
    const previous=db.ui17;
    db.ui17={...previous,[key]:order,[key+'Hidden']:[...hidden]};
    if(!save()) db.ui17=previous;
    render();
    const settings=document.querySelector('#main details:has(input[onchange*="RefProStatistics.configure"])');
    if(settings) settings.open=true;
  }
  const filters = {};
  let group = 'league';
  const selection = () => calculate({games:db.games,expenses:db.expenses || [],filters,
    stateOf:game => active14(game) ? state12(game) : '',defaultRate:db.profile.cost,profile:db.profile});
  const visibleGames = games => games.filter(game => matches(classify(game),filters));
  const amount = value => value == null ? '—' : money(value);
  const monthFormat = new Intl.DateTimeFormat('de-DE',{month:'short',year:'numeric',timeZone:'UTC'});
  const monthLabel = value => /^\d{4}-\d{2}$/.test(value) ? monthFormat.format(new Date(value + '-01T12:00:00Z')) : value;
  const number = value => Number(value).toLocaleString('de-DE',{maximumFractionDigits:1});
  const button = (label,value,part) => `<button type="button" class="rp18-kpi" onclick="RefProStatistics.details('${part}')"><span>${label}</span><strong>${esc(value)}</strong></button>`;
  const table = (heads, rows) => '<div class="stat-table"><table><thead><tr>' + heads.map(h => '<th scope="col">'+esc(h)+'</th>').join('') +
    '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map((value,i) => '<td>' + (i ? esc(value) : value) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
  function details(part, key) {
    const current = selection();
    const rows = part === 'month' ? current.rows.filter(row => (row.classification.month || 'Nicht erfasst') === key) :
      part === 'group' ? current.rows.filter(row => (row.classification[group] || 'Nicht erfasst') === key) : current[part];
    const associatedIds = new Set(rows.map(row => row.game.id));
    const expenses = part === 'done' ? current.personal : part === 'month' ? current.personal.filter(e => (e.date?.slice(0,7) || 'Nicht erfasst') === key) :
      part === 'group' ? current.personal.filter(e => associatedIds.has(e.gameId)) : [];
    show('<h2>' + esc((part === 'month' ? monthLabel(key) : key) || (part === 'done' ? 'Absolvierte Spiele' : 'Zukünftige Einsätze')) + '</h2>' +
      (rows.length ? table(['Begegnung','Honorar','Fahrtkosten','Spiel-Überschuss'], rows.map(row => [
        `<button class="stat-link" onclick="RP17Features.gameDetails(${esc(JSON.stringify(row.game.id))})">${esc(date(row.game.date) + ' · ' + ([row.game.home,row.game.away].filter(Boolean).join(' – ') || row.game.venue || 'Spiel'))}</button>`,
        amount(row.gross), amount(row.travel), amount(row.net)])) : '<p>Keine Spiele in dieser Auswahl.</p>') +
      (expenses.length ? '<h3>Weitere Belege</h3><ul>' + expenses.map(item => `<li>${esc(item.title)} · ${esc(amount(item.amount))}</li>`).join('') + '</ul>' : '') +
      '<button class="secondary" onclick="closeModal()">Schließen</button>');
  }
  function select(key, value) {
    if (key === 'group') group = value;
    else filters[key] = value;
    render();
  }
  function timeSection(timing, months, rows, personal) {
    if (!timing || !rows.length) return '';
    const format = value => value == null ? '—' : RefProTime.duration(value);
    function cells(row) {
      return [format(row.total),format(row.average),format(row.travel),format(row.arena),
        amount(row.grossHourly),amount(row.netHourly),row.missing];
    }
    const labels = ['Zeitraum','Abwesend','Ø pro Spiel','Fahrt','Stadion','Honorar / Std.','Überschuss / Std.','Zeit offen'];
    const monthly = months.map(item => [esc(monthLabel(item.label)),format(RefProTime.summarize(item.done,db.profile,true).total),
      format(RefProTime.summarize(item.done,db.profile).total),format(RefProTime.summarize(item.future,db.profile).total)]);
    const leagues = rowsBy(rows,personal,'league').sort((a,b) => RefProFees.compareClasses(a.label,b.label));
    return '<section class="card rp18-statistics"><details><summary>Zeitaufwand und Stundenverdienst</summary>' +
      table(labels, [['Erfasst · absolviert',...cells(timing.actual)],['Geschätzt · absolviert',...cells(timing.estimated)],
        ['Geplant · bevorstehend',...cells(timing.planned)]]) +
      '<p class="muted">Stundenverdienste verwenden nur Einsätze mit vollständiger Zeit- und Betragsgrundlage. Beim Überschuss zählen kalkulatorische Fahrtkosten und spielbezogene Ausgaben.</p>' +
      '<h3>Abwesenheit je Monat</h3>' + table(['Monat','Erfasst','Geschätzt','Geplant'],monthly) +
      '<h3>Ø Abwesenheit je Spielklasse</h3>' + table(['Spielklasse','Erfasst','Geschätzt','Geplant'],leagues.map(item =>
        [esc(item.label),format(RefProTime.summarize(item.done,db.profile,true).average),
          format(RefProTime.summarize(item.done,db.profile).average),format(RefProTime.summarize(item.future,db.profile).average)])) +
      '</details></section>';
  }

  function panel() {
    const {done,future,actual,planned,options,months,rows,personal,sportFilter,timing} = selection();
    const opts = (list,selected) => list.map(([value,label]) => `<option value="${esc(value)}"${String(value)===selected?' selected':''}>${esc(label)}</option>`).join('');
    const input = (key,label,list) => `<label>${label}<select aria-label="${label}" onchange="RefProStatistics.select('${key}',this.value)">${opts([['','Alle'],...list.map(v=>[v,key === 'month' ? monthLabel(v) : v])],filters[key])}</select></label>`;
    const unit = (value,missing,count, suffix) => missing === count ? '—' : number(value) + suffix;
    const bars = months.length ? (() => {
      const max = Math.max(1,...months.flatMap(m=>[m.actual.fee + m.actual.receipts,m.actual.costRecorded + m.actual.costEstimated + m.actual.other,Math.abs(m.actual.surplus)]));
      return '<div class="rp18-chart">' + months.map(item => {
        const {actual:a,label} = item;
        const metrics = [['Einnahmen',a.fee+a.receipts],['Kosten',a.costRecorded+a.costEstimated+a.other],['Überschuss',a.surplus]];
        return `<button type="button" class="rp18-chart-row" onclick="RefProStatistics.details('month',${esc(JSON.stringify(label))})"><b>${esc(monthLabel(label))}</b>` +
          metrics.map(([name,value],i)=>`<span class="rp18-chart-value"><span>${name}</span><i class="rp18-bar rp18-bar-${i}${value<0?' rp18-bar-negative':''}" style="--size:${100*Math.abs(value)/max}%" aria-hidden="true"></i><strong>${esc(money(value))}</strong></span>`).join('') +
          (item.future.length ? `<small>${item.future.length} geplant · ${esc(amount(item.planned.fee))} bekannte Honorare</small>` : '') + '</button>';
      }).join('') + '</div>';
    })() : '<p>Für diese Auswahl gibt es noch keine Monatswerte.</p>';
    const grouped = rowsBy(rows,personal,group).sort((a,b) => b.done.length-a.done.length || a.label.localeCompare(b.label,'de'));
    return '<section class="card rp18-statistics" aria-label="Saisonübersicht"><h2>Saisonübersicht</h2>' +
      '<div class="rp17-fields rp18-stat-filters">' + Object.entries(dimensions).filter(([key])=>key!=='system').map(([key,label])=>input(key,label,options[key])).join('') + '</div>' +
      '<div class="rp18-kpis">' + button('Absolvierte Spiele',done.length,'done') + button('Zukünftige Einsätze',future.length,'future') +
      button('Honorar · absolviert',actual.missingFees === done.length ? '—' : amount(actual.fee),'done') + button('Fahrtkosten · kalkuliert',amount(actual.costEstimated),'done') +
      button('Sonstige Aufwendungen',amount(actual.other),'done') + button('Überschuss · kalkulatorisch',done.length || personal.length ? amount(actual.surplus) : '—','done') +
      button('Ø Honorar je Spiel',amount(actual.averageFee),'done') + button('Ø Spiel-Überschuss',amount(actual.averageSurplus),'done') +
      button('Gefahrene Kilometer',unit(actual.km,actual.missingKm,done.length,' km'),'done') + '</div>' +
      '<p class="muted">' + esc(`${money(actual.confirmedFee)} bestätigte Honorare · ${done.length-actual.confirmedCount} ohne bestätigten Betrag · ${money(actual.costRecorded)} erfasste Fahrtkosten`) + '</p>' +
      (actual.missingFees || actual.missingTravel ? `<p class="muted">Teilsumme · ${actual.missingFees} Honorare und ${actual.missingTravel} Fahrten ohne Betrag.</p>` : '') +
      (sportFilter ? '<p class="muted">Bei Sportfiltern zählen nur zugeordnete Einzelaufwendungen.</p>' : '') +
      '<details><summary>Bestätigte Beträge</summary><p>Bestätigte Honorare plus Erstattungen abzüglich erfasster Ausgaben · ' +
      esc(amount(actual.surplusRecorded)) + '.</p><p>Als bezahlt markierte Honorare · ' + esc(amount(actual.paidFee)) + '.</p></details>' +
      (future.length ? `<p><button class="stat-link" onclick="RefProStatistics.details('future')">Prognose öffnen</button> · ${esc(amount(planned.fee))} bekannte Honorare · ${planned.missingFees} offen</p>` : '') + '</section>' +
      widgets('stats181',{crew:['Gemeinsame Einsätze',crewPanel(done)],time:['Zeitaufwand',timeSection(timing,months,rows,personal)],
        months:['Monatsverlauf','<section class="card rp18-statistics"><h2>Monatsverlauf</h2>' + bars + '</section>']}) +
      '<section class="card rp18-statistics"><h2>Einsätze vergleichen</h2><label>Auswertung nach<select onchange="RefProStatistics.select(\'group\',this.value)">' +
      opts(Object.entries(dimensions),group) + '</select></label>' + (grouped.length ? table(['Gruppe','Spiele','Geplant','Ø Honorar','Ø Überschuss'],grouped.map(row=>[
        `<button class="stat-link" onclick="RefProStatistics.details('group',${esc(JSON.stringify(row.label))})">${esc(row.label)}</button>`, row.done.length, row.future.length,
        amount(row.actual.averageFee), amount(row.actual.averageSurplus)])) : '<p>In dieser Auswahl liegen keine Einsätze vor.</p>') +
      '</section>';
  }
  return {widgets,configure,calculate,panel,select,details,visibleGames,exportRows:() => selection().rows.map(row => row.game),exportExpenses:() => selection().personal,exportSeason:() => filters.season || ''};
})();
