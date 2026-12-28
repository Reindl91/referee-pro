globalThis.RP17History = (() => {
  const isImported = game => Boolean(game.historyImport17 || game.excelId);
  const allowed = () => RP17Beta.has('excelImport');
  const quote = value => esc(JSON.stringify(value));
  const pageSize = 12;
  const {inspect,apply,undo:revert,localKey,windowFor} = RefProHistoryMatch;
  let run, running, owner, pausedUser, nextRun = 0, nextRequest = 0;
  const archive = new Map(), refreshed = new Map();
  const messages = {
    ambiguous:'Mehrere mögliche Begegnungen',
    review:'Spielplan verfügbar · wahrscheinliche Begegnung bitte prüfen',
    duplicate:'Offizielles Spiel bereits in einem anderen Eintrag vorhanden',
    queued:'Spielplanabruf vorgemerkt',
    error:'Technischer Abruffehler · RefPro versucht es erneut',
    unavailable:'Für diesen Termin fehlen offizielle Spielplandaten',
    missing:'Keine passende Begegnung im geprüften Spielplan'
  };

  function open() {
    if (!allowed()) return;
    run = running?.user===RP17.uid && !running.stopped ? running : {user:RP17.uid,results:[],page:0};
    show('<h2>Spieldaten vervollständigen</h2><p>RefPro prüft gespeicherte Spielpläne und merkt fehlende Wettbewerbe vor.</p>' +
      '<p data-history-progress role="status"></p><div class="row"><button type="button" data-history-start>Prüfung starten</button>' +
      '<button class="secondary" type="button" data-history-stop hidden>Prüfung anhalten</button>' +
      '<button class="secondary" type="button" onclick="closeModal()">Schließen</button></div><div data-history-results></div>');
    $('[data-history-start]').onclick = () => { pausedUser=null; start(run); };
    $('[data-history-stop]').onclick = () => { run.stopped = true; pausedUser=RP17.uid; };
    if (run.running) {
      $('[data-history-progress]').textContent='Historischer Spielplan wird gesucht …';
      $('[data-history-start]').disabled=true;
      $('[data-history-stop]').hidden=false;
    }
  }

  const current = job => run === job && job.user === RP17.uid && $('#modal').open && $('[data-history-progress]');
  const canWork = job=>job.user===RP17.uid && !job.stopped && (current(job) || job.background && RP17.viewReady() && !document.hidden);
  const index = () => RefProOfficial.historyIndex(owner===RP17.uid ? archive : null);

  async function loadArchive(job,games) {
    if (globalThis.RefProConfig?.officialOnline===false) return;
    if (!RP17.active() || !navigator.onLine || Date.now()<nextRequest) return;
    const now=Date.now(), known=index(), unique=new Map();
    const remote=new WeakMap();
    for (const game of games) {
      if (game.date>today() || !localKey(game) && !['unavailable','queued','error','review'].includes(inspect(game,known,central15,remote).state)) continue;
      const hint=windowFor(game);
      if (hint && (refreshed.get(hint.key) ?? 0)<=now) unique.set(hint.key,hint);
    }
    const batch=[...unique.values()].slice(0,8);
    if (!batch.length) return;
    nextRequest=now+60_000;
    if (current(job)) $('[data-history-progress]').textContent='Historischer Spielplan wird gesucht …';
    try {
      const answer=await RefProAuth.service('deb/history',{windows:batch.map(({key,...fields})=>fields)},'POST',{cacheOnly:true});
      if (job.user!==RP17.uid) return;
      const returned=Array.isArray(answer.windows) ? answer.windows : [];
      for (const {key} of batch) {
        const found=returned.find(row=>row.key===key);
        const state=['queued','error','available','unavailable'].includes(found?.state) ? found.state : 'unavailable';
        const games=RefProScheduleData.feed({games:found?.games ?? []})?.games ?? [];
        archive.set(key,{...found,state,games});
        refreshed.set(key,now + (state==='queued' || state==='error' ? 120_000 : 60*60_000));
      }
      if (Number.isFinite(answer.nextAt)) job.nextAt=answer.nextAt;
    } catch (error) {
      if (job.user!==RP17.uid) return;
      const state=error.status===404 || error.code==='DEB_ACCESS_DISABLED' || error.code==='DEB_SCHEDULE_UNCONFIGURED' ? 'unavailable' : 'error';
      for (const {key} of batch) {
        if (!archive.get(key)?.games.length) archive.set(key,{state,games:[]});
        refreshed.set(key,now+300_000);
      }
    }
  }

  function needsArchive(game){
    if (!RefProSchedule.supportsDeb(game)) return false;
    if (!localKey(game))return isImported(game);
    return !game.officialRecheck17 && !['Abgesagt','Abgelehnt','Verschoben','Abgebrochen'].includes(game.status) &&
      game.date<new Date(Date.now()-120*86400000).toISOString().slice(0,10) &&
      (!game.resultManual15&&!RefProSchedule.complete(game) || !game.crewManual181&&!game.colleagues) &&
      Boolean(windowFor(game));
  }

  function resume() {
    if (!allowed() || !RP17.active() || document.hidden || !navigator.onLine || running ||
        pausedUser===RP17.uid || Date.now()<nextRun || !db.games.some(needsArchive)) return;
    if (current(run ?? {})) start(run);
    else if (RP17.viewReady()) start({user:RP17.uid,background:true});
  }

  function persist(games) {
    const previous = db.games;
    db.games = previous.map(game=>games.get(game.id) ?? game);
    if (save()) return true;
    db.games = previous;
    return false;
  }

  async function start(job) {
    if (!allowed() || !canWork(job) || running) return;
    if (owner!==job.user) {
      owner=job.user;
      archive.clear();
      refreshed.clear();
      nextRequest=0;
    }
    nextRun=Date.now()+60_000;
    running=job;
    job.running=true;
    job.stopped = false;
    job.page = 0;
    job.results = [];
    job.examined = 0;
    job.supplemented = 0;
    job.matched = 0;
    job.failed = false;
    const imports = db.games.filter(needsArchive);
    const ids = imports.map(game=>game.id);
    if (current(job)) {
      $('[data-history-start]').disabled = true;
      $('[data-history-stop]').hidden = false;
      $('[data-history-progress]').textContent = 'Gespeicherte Spielpläne werden geladen …';
      $('[data-history-results]').replaceChildren();
    }
    try {
      if (!imports.length) return;
      await RefProOfficial.load();
      if (canWork(job)) await loadArchive(job,imports);
      const schedules = index();
      const content = central15;
      if(!canWork(job)||!allowed())return;
      const supplements=new Map(),claimed=new Set(),duplicates=new Set();
      for(const g of db.games){
        const key=localKey(g);
        if(!key)continue;
        if(claimed.has(key))duplicates.add(key);
        claimed.add(key);
      }
      for(const g of db.games){
        if(!localKey(g)||!needsArchive(g)||duplicates.has(localKey(g)))continue;
        const next=RefProHistoryMatch.supplement(g,schedules,content);
        if(next!==g)supplements.set(g.id,next);
      }
      if(supplements.size && !persist(supplements)){job.failed=true;return}
      job.supplemented=supplements.size;
      const remote = new WeakMap();
      const proposed = new Map();
      const indexed = new Map(db.games.map(game=>[game.id,game]));
      for (let offset=0; offset<ids.length && canWork(job); offset+=25) {
        for (const id of ids.slice(offset,offset+25)) {
          const game = indexed.get(id);
          if (!game || localKey(game)) continue;
          job.examined++;
          const answer = inspect(game,schedules,content,remote);
          if (answer.state==='matched') {
            const key = answer.row.key;
            proposed.set(key,[...(proposed.get(key) ?? []),{game:structuredClone(game),answer}]);
          } else job.results.push({id,state:answer.state,choices:answer.choices});
        }
        if (current(job)) $('[data-history-progress]').textContent = job.examined + ' von ' + ids.length + ' Spielen geprüft …';
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      if (!canWork(job)) return;
      const candidates = [...proposed.values()];
      for (let offset=0; offset<candidates.length && canWork(job); offset+=25) {
        const claims = new Map(db.games.flatMap(game=>localKey(game) ? [[localKey(game),game.id]] : []));
        const latest = new Map(db.games.map(game=>[game.id,game]));
        const changes = new Map();
        for (const matches of candidates.slice(offset,offset+25)) {
          for (const {game,answer} of matches) {
            const id = game.id, previous = latest.get(id);
            if (!previous || localKey(previous)) continue;
            const key = answer.row.key;
            if (matches.length > 1 || claims.has(key))
              job.results.push({id,state:'duplicate',choices:answer.choices});
            else if (!RefProData.equal(previous,game))
              job.results.push({id,state:'review',choices:answer.choices});
            else {
              changes.set(id,apply(previous,answer.row,content));
              claims.set(key,id);
            }
          }
        }
        if (changes.size && !persist(changes)) {
          job.failed = true;
          break;
        }
        job.matched += changes.size;
        if (current(job)) $('[data-history-progress]').textContent = job.matched + ' Zuordnungen gespeichert …';
        await new Promise(resolve=>setTimeout(resolve,0));
      }
    } catch {
      job.failed = true;
    } finally {
      running=null;
      job.running = false;
      if (current(job)) {
        $('[data-history-start]').disabled = false;
        $('[data-history-start]').textContent = 'Erneut prüfen';
        $('[data-history-stop]').hidden = true;
        results();
      }
      if (job.user===RP17.uid && (job.matched||job.supplemented)) render();
    }
  }

  function results() {
    if (!run || !current(run) || run.running) return;
    const totals = state => run.results.filter(row=>row.state===state).length;
    const review = totals('review') + totals('ambiguous') + totals('duplicate');
    const unavailable = totals('unavailable'), missing = totals('missing');
    const queued=totals('queued'), errors=totals('error');
    $('[data-history-progress]').textContent = (run.failed ? 'Prüfung unterbrochen. Du kannst sie erneut starten. ' : run.stopped ? 'Prüfung angehalten. ' : '') +
      run.examined + ' geprüft · ' + run.matched + ' zugeordnet · ' + (run.supplemented?run.supplemented+' ergänzt · ':'') + review + ' zu prüfen · ' +
      unavailable + ' ohne verfügbare Spielplandaten · ' + missing + ' ohne Treffer.' +
      (queued ? ' ' + queued + ' vorgemerkt. RefPro prüft automatisch weiter, solange die App geöffnet ist.' : '') +
      (errors ? ' ' + errors + ' mit technischem Abruffehler.' : '') +
      (queued && run.nextAt>Date.now() ? ' Nächster Abruf ab ' + new Date(run.nextAt).toLocaleString('de-DE') + '.' : '');
    const pages = Math.ceil(run.results.length/pageSize);
    run.page = Math.max(0,Math.min(run.page,pages-1));
    const page = run.results.slice(run.page*pageSize,(run.page+1)*pageSize);
    $('[data-history-results]').innerHTML = page.map(item=>{
      const game = db.games.find(row=>row.id===item.id);
      if (!game) return '';
      const label = [date(game.date),game.time,game.number && 'Nr. '+game.number,
        game.home && 'Heim: '+game.home,game.away && 'Gast: '+game.away,
        game.venue||game.city,game.league||game.competitionAge17].filter(Boolean).join(' · ');
      const options = (item.choices ?? []).map(row=>{
        const claimed = db.games.find(other=>other.id!==game.id && localKey(other)===row.key);
        const description = [RefProOfficial.label(row),row.status==='Beendet' && Number.isFinite(row.hs) && Number.isFinite(row.as)
          && 'Endstand '+row.hs+':'+row.as].filter(Boolean).join(' · ');
        return '<article class="rp17-import-review">' + RefProClubs.title(row,central15,'import') + '<p>' + esc(description) + '</p>' +
          (claimed ? '<button type="button" class="secondary" onclick="RP17Features.gameDetails(' + quote(claimed.id) +
            ')">Vorhandenes Spiel öffnen</button>' : '<button type="button" class="secondary" onclick="RP17History.choose(' +
            quote(item.id) + ',' + quote(row.key) + ')">Zuordnen</button>') + '</article>';
      }).join('');
      return '<details class="rp17-import-sheet"><summary>' + esc(label) + '</summary><p>' + esc(messages[item.state]) + '</p>' + options + '</details>';
    }).join('') + (pages > 1 ? '<div class="row"><button type="button" class="secondary" onclick="RP17History.page(-1)"' +
      (!run.page ? ' disabled' : '') + '>Zurück</button><span>Seite ' + (run.page+1) + ' von ' + pages +
      '</span><button type="button" class="secondary" onclick="RP17History.page(1)"' + (run.page+1===pages ? ' disabled' : '') +
      '>Weiter</button></div>' : '');
  }

  function choose(id,key) {
    if (!allowed() || !current(run) || run.running) return;
    const game = db.games.find(row=>row.id===id);
    if (!game || localKey(game)) return;
    const answer = inspect(game,index(),central15);
    const row = answer.choices?.find(match=>match.key===key);
    if (!row || db.games.some(other=>other.id!==id && localKey(other)===key)) return;
    if (!persist(new Map([[id,apply(game,row,central15)]]))) return;
    run.results = run.results.filter(item=>item.id!==id);
    run.matched++;
    results();
    render();
  }

  function undo(id) {
    if (!allowed()) return;
    const game = db.games.find(item=>item.id===id);
    if (!game?.historyOfficial17 || !RP17Dialog.confirmDiscard()) return;
    if (persist(new Map([[id,revert(game)]]))) RP17Features.gameDetails(id);
  }

  function page(delta) { if (current(run)) { run.page+=delta; results(); } }

  return {isImported,open,choose,undo,page,index,resume};
})();
