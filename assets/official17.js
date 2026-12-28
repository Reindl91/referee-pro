globalThis.RefProOfficial = (() => {
  const paused = () => globalThis.RefProConfig?.officialOnline === false;
  const cacheKey = './data/official-schedule-cache';
  const notice = 'Kein freigegebener aktueller Spielplan erreichbar. Die Zuordnung wird beim nächsten Abgleich erneut versucht.';
  let snapshot, cacheTask, readTask, fetchTask, nextCache = 0, nextRead = 0, message = '', serial = 0;
  let priorityTask, priorityKey = '', priorityAt = 0;
  let prepared;
  const fee = () => ({today:today(), quote:autoFee, locked:RefProAssignments.locked, checked:snapshot?.checked});
  const review = (game, row) => RefProSchedule.apply(game, row, central15, fee());
  const isComplete = RefProSchedule.complete;

  function current(history) {
    if (paused()) return RefProSchedule.cachedIndex(null,null,false);
    if (history?.size) {
      const archive = [...history.values()].flatMap(window=>window.games);
      const central = central15?.schedule17 && RefProScheduleData.feed(central15.schedule17);
      const recent = snapshot?.read > Date.now() - 7 * 86400_000 ? snapshot : null;
      return {...RefProSchedule.index([
        {games:archive}, central, recent && {...recent.data,stale:recent.stale}
      ]),historyWindows:history};
    }
    if (prepared?.revision === serial && prepared?.content === central15) return prepared.index;
    const central = central15?.schedule17 && RefProScheduleData.feed(central15.schedule17);
    const currentSnapshot = snapshot?.read > Date.now() - 7 * 86400_000 ? snapshot : null;
    const index = RefProSchedule.cachedIndex(currentSnapshot?.data, central, currentSnapshot?.stale);
    prepared = {revision:serial, content:central15, index};
    return index;
  }

  async function cacheRead() {
    if (paused()) return;
    if (!cacheTask) cacheTask = (async () => {
      try {
        const cache = await caches.open('rp17-public-schedule-v1');
        const response = await cache.match(cacheKey);
        if (response) {
          const saved = await response.json();
          const data = RefProScheduleData.feed(saved.data);
          if (data && Number.isFinite(saved.read) && saved.read > Date.now() - 7 * 86400_000) {
            snapshot = {...saved, data};
            nextRead = saved.next || 0;
            serial++;
          } else await cache.delete(cacheKey);
        }
        return cache;
      } catch { return null; }
    })();
    return cacheTask;
  }

  async function remember(value, cache) {
    if (value.checked && snapshot?.checked > value.checked) return;
    const data = value.data ? RefProScheduleData.feed(value.data) : snapshot?.data;
    if (!data) return;
    const changed = !snapshot || (value.etag && value.etag !== snapshot.etag) ||
      (!value.etag && value.data && !RefProData.equal(data, snapshot.data)) || value.stale !== snapshot.stale;
    snapshot = {data, etag:value.etag, read:Date.now(), checked:value.checked,
      next:nextRead, stale:value.stale};
    message = value.stale ? 'Der gespeicherte Spielplan ist verfügbar. Der externe Abruf wird später wiederholt.' : '';
    if (changed) {
      serial++;
      await cache?.put(cacheKey, new Response(JSON.stringify(snapshot))).catch(() => {});
    }
    return changed;
  }

  async function load(force = false) {
    if (paused()) return;
    const cache = await cacheRead();
    if (readTask) return readTask;
    if (!RP17.active() || !navigator.onLine || Date.now() < nextCache - (force ? 270_000 : 0)) return;
    nextCache = Date.now() + 5 * 60_000;
    readTask = (async () => {
      try {
        const value = await RefProAuth.service('deb/feed?cache=only', undefined, 'GET', {cacheOnly:true, schedule:true, etag:snapshot?.etag});
        await remember(value, cache);
      } catch (error) {
        if (!snapshot && (error.status !== 503 || error.code)) message = notice;
      } finally { readTask = null; }
    })();
    return readTask;
  }

  async function refresh(games) {
    if (paused()) return;
    const cache = await cacheRead();
    if (fetchTask || !RP17.active() || !navigator.onLine || Date.now() < nextRead) return fetchTask;
    nextRead = Date.now() + 5 * 60_000;
    fetchTask = (async () => {
      try {
        await prioritize(games);
        const value = await RefProAuth.service('deb/feed', undefined, 'GET', {schedule:true, etag:snapshot?.etag});
        nextRead = Date.now() + Math.max(300, value.refresh || 21_600) * 1000;
        if (await remember(value, cache)) setTimeout(() => RP17Features.syncOfficial(), 0);
      } catch (error) {
        nextRead = Date.now() + Math.max(300, error.retryAfter || 3600) * 1000;
        message = error.message || notice;
      } finally { fetchTask = null; }
    })();
    return fetchTask;
  }

  function prioritize(games) {
    if (paused()) return;
    if (!RP17.active() || !navigator.onLine || priorityTask) return priorityTask;
    const hints = RefProSchedule.priorityTargets(games, snapshot?.stale ? [] : snapshot?.data.sourceStates ?? [], central15);
    const key = hints.urls.length || hints.resultUrls.length ? JSON.stringify(hints) : '';
    if (!key || key === priorityKey && Date.now() - priorityAt < 3600_000) return;
    priorityKey = key;
    priorityAt = Date.now();
    priorityTask = RefProAuth.service('deb/priorities', hints).catch(() => {
      priorityAt = Date.now() - 55 * 60_000;
    }).finally(() => { priorityTask = null; });
    return priorityTask;
  }

  function byLink(link) {
    const index = current();
    const rows = (index.byOfficialId.get(link.id) ?? []).filter(row => RefProScheduleData.linkMatches(link,row));
    return rows.length === 1 && !index.conflicts.has(rows[0].key) ? rows[0] : null;
  }

  function candidates(game) {
    if (!RefProSchedule.supportsDeb(game)) return {state:'manual'};
    const link = RefProScheduleData.gameLink(game.officialCalendarLink17);
    const row = link && byLink(link);
    if (row && !game.officialId15) return {state:RefProSchedule.claimed(row,game.id,db.games) ? 'duplicate' : 'matched',row};
    return RefProSchedule.available(game, db.games, current(), central15);
  }

  function publishedLinks() {
    const plan=central15?.schedule17;
    if(!RP17.active() || typeof plan?.rights!=='string' || !plan.rights.trim())return null;
    return RefProSchedule.index([RefProScheduleData.feed(plan)]);
  }

  async function lookup(link,readOnly){
    if (paused() && globalThis.RefProConfig?.linkLookup181!==true) return {state:'paused'};
    if (!navigator.onLine) return {state:'offline'};
    try{
      const payload=readOnly?{url:link.url,readOnly:true}:{url:link.url};
      const result=await RefProAuth.service('deb/game-link',payload,'POST',{cacheOnly:true});
      if(result.state!=='matched')return {state:result.state};
      const game=result.game && RefProScheduleData.row(result.game);
      if(!game || !RefProScheduleData.linkMatches(link,game))return {state:'conflict'};
      return {state:'matched',game:{...game,report:RefProScheduleData.gameLink(game.report)?.url||link.url},checked:result.checked};
    }catch(error){
      if(error.status===403 || error.code==='DEB_ACCESS_DISABLED')return {state:'paused'};
      throw error;
    }
  }

  async function linkGame(link,readOnly=false) {
    const account=RP17.uid;
    if(!RP17.active())return {state:'login'};
    if(!paused())await cacheRead();
    if(!RP17.active()||account!==RP17.uid)return {state:'login'};
    const index=paused()?publishedLinks():current();
    const rows=index?.byOfficialId.get(link.id)||[];
    if(index?.conflicts.has('deb-online.live:'+link.id)||rows.length>1)return {state:'conflict'};
    if(rows.length)return RefProScheduleData.linkMatches(link,rows[0])?
      {state:'matched',game:rows[0],checked:snapshot?.checked}:{state:'conflict'};
    return lookup(link,readOnly);
  }

  // While the bulk feed is disabled, only follow explicitly imported games. Never
  // resume pre-release jobs, read an arbitrary URL or apply a response after logout.
  let nextLinkedRead=0;
  const lastLookup=new Map();
  async function syncLinked(explicit=false,specificId){
    if(!RP17.active()||!(RP17.canAssign()||explicit))return '';
    const account=RP17.uid, now=Date.now(), index=publishedLinks();
    const targets=db.games.filter(g=>RefProSchedule.supportsDeb(g) && (!specificId||g.id===specificId) && g.linkImport17?.lookup181===true && g.officialId15 &&
      !g.officialRecheck17 && !g.resultManual15 && !['Abgesagt','Abgelehnt'].includes(g.status));
    const key=g=>account+'|'+g.officialKey17;
    const changed=new Map();
    const due=[];
    for(const g of targets){
      const link=RefProScheduleData.gameLink(g.deb16?.source);
      if(!link||link.id!==g.officialId15||index?.conflicts.has(g.officialKey17))continue;
      const local=index?.byKey.get(g.officialKey17);
      if(local && RefProScheduleData.linkMatches(link,local))changed.set(g,{game:local});
      else if(!isComplete(g) && (explicit || RefProScheduleData.resultDue(g,lastLookup.get(key(g)),now)<=now ||
        (!g.time && g.date<=RefProScheduleData.berlinDay(now) && now-(lastLookup.get(key(g))||0)>3600000)))due.push({g,link});
    }
    let status='';
    if(due.length && navigator.onLine && globalThis.RefProConfig?.linkLookup181===true && (explicit||now>=nextLinkedRead)){
      const {g,link}=due.sort((a,b)=>(lastLookup.get(key(a.g))||0)-(lastLookup.get(key(b.g))||0))[0];
      nextLinkedRead=now+300000;
      lastLookup.set(key(g),now);
      const result=await lookup(link,false);
      if(lastLookup.size>500)lastLookup.delete(lastLookup.keys().next().value);
      if(result.state==='matched')changed.set(g,result);
      else if(result.state==='paused')status='Der Online-Spielplan ist gesperrt.';
      else status='Noch kein neuer Spielstand verfügbar.';
    }
    if(!RP17.active()||account!==RP17.uid||!(RP17.canAssign()||explicit))return '';
    let count=0;
    const games=db.games.map(g=>{
      const hit=changed.get(g);
      if(!hit||g.resultManual15||g.officialRecheck17||RefProSchedule.claimed(hit.game,g.id,db.games))return g;
      const next=RefProSchedule.apply(g,hit.game,central15,{...fee(),checked:hit.checked});
      if(!RefProData.equal(g,next))count++;
      return next;
    });
    if(count&&!saveGames(games,now))return 'Änderungen konnten nicht gespeichert werden.';
    return status || count+' verknüpfte Spiele aktualisiert.';
  }

  function label(row) {
    const date = row.date?.split('-').reverse().join('.');
    return [row.home + ' – ' + row.away, [row.org, row.league, row.age, row.division, row.phase].filter(Boolean).join(' · '),
      [date,row.time].filter(Boolean).join(', '), row.venue || row.city, row.number && 'Nr. ' + row.number]
      .filter(Boolean).join(' · ');
  }

  function saveGames(games, checked) {
    const originals = db.games, previous = db.officialAssignmentChecked17;
    db.games = games;
    if (checked) db.officialAssignmentChecked17 = checked;
    if (save()) return true;
    db.games = originals;
    if (previous === undefined) delete db.officialAssignmentChecked17;
    else db.officialAssignmentChecked17 = previous;
    return false;
  }

  function showSaved(gameId, edit) {
    if (edit) editGame(gameId);
    else RP17Features.gameDetails(gameId);
  }

  function select(gameId, key) {
    const game = db.games.find(row => row.id === gameId);
    if (!game || !RP17Dialog.confirmDiscard()) return;
    const answer = candidates(game);
    const choice = (answer.choices ?? (answer.state === 'matched' ? [answer.row] : [])).find(row => row.key === key);
    if (!choice) return;
    if (RefProSchedule.claimed(choice, gameId, db.games)) {
      alert('Dieses offizielle Spiel ist bereits einem anderen Eintrag zugeordnet.');
      return;
    }
    if (saveGames(db.games.map(row => row.id === gameId ? {...review(row, choice),officialSelection17:'manual'} : row), Date.now()))
      showSaved(gameId, Boolean($('#rp17-game-form')));
  }

  async function retry(gameId, button) {
    const target = db.games.find(game=>game.id===gameId);
    if (!target || !RefProSchedule.supportsDeb(target)) return;
    if ($('#modal').open && !RP17Dialog.confirmDiscard()) return;
    if ($('#modal').open) RP17Dialog.reset();
    const edit = Boolean($('#rp17-game-form')), modal = $('#modal').open;
    button.disabled = true;
    const account = RP17.uid;
    await cacheRead();
    const saved = db.games.find(row => row.id === gameId);
    if (saved && candidates(saved).state !== 'matched') await load(true);
    if (account !== RP17.uid || !button.isConnected) return;
    button.disabled = false;
    const game = db.games.find(row => row.id === gameId);
    if (!game || game.officialId15 || modal && !RP17Dialog.confirmDiscard()) return;
    const answer = candidates(game);
    if (answer.state === 'matched' && !saveGames(db.games.map(row => row.id === gameId ? review(row, answer.row) : row), Date.now())) return;
    showSaved(gameId, edit);
  }

  const canRetry = game => RefProSchedule.openAssignment(game) && !game.resultManual15;
  const retryButton = game => canRetry(game) ?
    '<button type="button" class="secondary" onclick="RefProOfficial.retry(' + esc(JSON.stringify(game.id)) +
      ',this)">Spiel erneut zuordnen</button>' : '';

  function status(game) {
    if (!RefProSchedule.supportsDeb(game)) return '';
    if (!game.officialId15 && !RefProSchedule.openAssignment(game) || ['Abgesagt','Abgelehnt'].includes(game.status)) return '';
    if (game.officialId15) {
      if (game.officialRecheck17) return 'Terminänderung · offizieller Abgleich ausstehend';
      if (game.resultManual15) return 'Ergebnis manuell gepflegt';
      const checked = Date.parse(game.result15?.checked || '');
      const source = snapshot?.data.sourceStates?.find(row => row.url === game.deb16?.scheduleSource);
      const time = isComplete(game) ? checked : Math.max(checked || 0, (source?.resultsChecked ?? 0));
      const when = time > 0 ? new Intl.DateTimeFormat('de-DE',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Berlin'}).format(time) : '';
      if (isComplete(game)) return when ? 'Endergebnis · Geprüft am '+when : 'Endergebnis';
      if (['Abgesagt','Verschoben','Abgebrochen'].includes(game.result15?.status)) return game.result15.status;
      const duration=globalThis.RefProTime?.plan(game,db.profile);
      const minutes=duration?.end!=null && duration?.start!=null ? duration.end-duration.start : undefined;
      const phase=RefProScheduleData.resultPhase(game,Date.now(),minutes);
      if (phase==='before') return 'Spiel noch nicht begonnen';
      if (phase==='unknown') return 'Offiziell zugeordnet · Spielbeginn nicht bekannt';
      if (phase==='playing') return game.result15?.status==='Läuft' ? 'Spiel läuft' : 'Spiel läuft voraussichtlich';
      const end=RefProScheduleData.expectedEndAt(game,minutes);
      const failed=source?.resultError && source.resultErrorAt>0 &&
        (!Number.isFinite(end) || source.resultErrorAt>=end);
      const state=failed ? 'Ergebnisabruf gestört · erneuter Versuch folgt' : 'Ergebnis ausstehend';
      const attempt=failed ? source.resultErrorAt : time;
      const timestamp=attempt>0 ? new Intl.DateTimeFormat('de-DE',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Berlin'}).format(attempt) : '';
      return timestamp ? state+' · Geprüft am '+timestamp : state;
    }
    const answer = candidates(game);
    if (answer.state === 'review') return answer.ambiguous ? 'Mehrdeutige Zuordnung · Auswahl erforderlich' : 'Spielzuordnung bitte prüfen';
    if (answer.state === 'duplicate') return 'Begegnung bereits einem anderen Einsatz zugeordnet';
    if (answer.state === 'unmatched') return 'Keine Begegnung im geprüften Spielplan';
    if (answer.state === 'error' || message && answer.state === 'pending') return 'Spielplanabruf gestört · erneuter Versuch folgt';
    if (answer.state === 'matched') return 'Spielzuordnung verfügbar';
    return 'Spielplanabruf ausstehend';
  }

  function details(game) {
    if (!RefProSchedule.supportsDeb(game)) return '';
    const metadata = game.deb16 ?? {};
    const choices = candidates(game).choices;
    const links = [[RefProScheduleData.url(metadata.scheduleSource, 'schedule'), 'Offizieller Spielplan']].filter(([url]) => url);
    if (!game.officialId15 && !game.calendarUid && !game.officialPending17 && !choices?.length && !canRetry(game)) return '';
    return '<section class="rp17-navigation"><h3>Offizielle Spielzuordnung</h3>' +
      (game.officialId15 ? '<p>' + esc([metadata.org, game.officialLeague17, metadata.age, metadata.division, metadata.phase,
      metadata.number ? 'Spielnummer ' + metadata.number : '',metadata.officialStatus].filter(Boolean).join(' · ')) + '</p>' + links.map(([url, name]) =>
        '<a class="btn secondary" target="_blank" rel="noopener noreferrer" href="' + esc(url) + '">' + name + '</a>').join(' ') :
        '<p>' + (choices?.length ? 'Wähle die passende Einteilung aus dem offiziellen Spielplan.' : esc(status(game) || 'Spielplanabruf ausstehend')) + '</p>' +
        (!choices?.length && message ? '<p class="muted">Der offizielle Abgleich wird später erneut versucht.</p>' : '')) +
      (choices ?? []).map(row => '<button type="button" class="secondary" onclick="RefProOfficial.select(' +
        esc(JSON.stringify(game.id)) + ',' + esc(JSON.stringify(row.key)) + ')">' + esc(label(row)) + '</button>').join('') + retryButton(game) +
      (game.historyOfficial17 ? '<button type="button" class="secondary" onclick="RP17History.undo(' + esc(JSON.stringify(game.id)) +
        ')">Offizielle Zuordnung rückgängig machen</button>' : '') + '</section>';
  }

  const correctionWindow = game => {
    if(!RefProSchedule.supportsDeb(game) || !game.officialId15 || game.resultManual15 || !isComplete(game))return false;
    const age=Date.now()-RefProScheduleData.startAt(game);
    return age>=0 && age<8*86400_000;
  };
  const eligible = game => RefProSchedule.supportsDeb(game) && (game.officialId15 ?
    ((!isComplete(game) || !game.resultManual15 && !RefProScheduleData.url(game.result15?.source || game.deb16?.source,'report')) &&
      ['playing','awaiting'].includes(RefProScheduleData.resultPhase(game)) || !game.deb16?.org || game.officialRecheck17) : RefProSchedule.openAssignment(game));

  function reconcile(reprice, explicit = false) {
    if (!RP17.canAssign() && !explicit) return '';
    const originals = db.games;
    let changed = 0, pending = 0, ambiguous = 0;
    const updated = [];
    for (const game of originals) {
      if (!RefProSchedule.supportsDeb(game)) { updated.push(game); continue; }
      let next = game;
      if (game.officialId15 && !game.crewManual181 && !game.officialRecheck17 && !eligible(game) && !game.linkImport17) {
        if(current().byOfficialId.get(game.officialId15)?.some(row=>row.officials?.length)){
          const cached=candidates(game);
          if (cached.state==='matched') next=RefProSchedule.crew(game,cached.row);
        }
      }
      if (eligible(game) || game.linkImport17 || correctionWindow(game)) {
        const answer = candidates(game);
        if (answer.state === 'matched' && !RefProSchedule.claimed(answer.row, game.id, updated)) {
          const past=game.date<today() || game.status==='Absolviert' || game.paid || game.historyImport17;
          if(past){
            // Preserve personal, billing, travel and attendance fields on automatic backfill.
            const source=current().sourceStates.get(answer.row.scheduleSource);
            const checked=snapshot?.stale ? 0 : source ? source.resultsChecked : snapshot?.checked;
            const candidate=RefProSchedule.apply(game,answer.row,central15,{checked});
            next={...game};
            for(const field of ['officialId15','officialKey17','officialPending17','officialLeague17','deb16','result15','colleagues','crewSource181','officialRole181']){
              if(candidate[field]!==undefined)next[field]=candidate[field];
            }
            if(!candidate.officialRecheck17)delete next.officialRecheck17;
          }else next = review(game, answer.row);
        }
        else if (eligible(game)) {
          pending++;
          if (answer.ambiguous) ambiguous++;
        }
      }
      if (!RefProData.equal(game, next)) changed++;
      updated.push(next);
    }
    const now = Date.now();
    const checked = changed || current().byKey.size && originals.some(eligible) && now - (db.officialAssignmentChecked17 || 0) >= 300_000 ? now : 0;
    if (checked && !saveGames(changed ? updated : originals, checked)) return 'Die neuen Spielinformationen konnten nicht gespeichert werden.';
    const repriced = reprice ? RefProAssignments.reprice() : 0;
    return changed + ' Spiele aktualisiert.' + (repriced ? ' ' + repriced + ' weitere Honorare neu berechnet.' : '') + (ambiguous ? ' ' + ambiguous + ' Zuordnungen zur Auswahl.' : '') +
      (pending ? ' ' + pending + ' Spielzuordnungen oder Ergebnisse warten auf Abgleich.' : '') +
      (pending && message ? ' Der Abruf wird später erneut versucht.' : '');
  }

  async function sync(reprice = false, explicit = false, specificId) {
    if (paused()) return syncLinked(explicit,specificId);
    const account = RP17.uid;
    await cacheRead();
    if (!RP17.active() || account !== RP17.uid) return '';
    // Submit early hints even when a scheduled match has not started yet.
    prioritize(db.games)?.catch(()=>{});
    const hasLinkGames = db.games.some(game => RefProSchedule.supportsDeb(game) && game.linkImport17);
    if (!db.games.some(eligible) && !db.games.some(correctionWindow) && !hasLinkGames) {
      const repriced = reprice && (RP17.canAssign() || explicit) ? RefProAssignments.reprice() : 0;
      return repriced ? repriced + ' Honorare aktualisiert.' : 'Keine offenen Ergebnisse zum Abgleich.';
    }
    // Match immediately on the device, even while the next Worker fetch is pending.
    let summary = reconcile(false, explicit);
    if (hasLinkGames || db.games.some(eligible) || db.games.some(correctionWindow)) {
      await load();
      if (!RP17.active() || account !== RP17.uid) return summary;
      if (RP17.canAssign() || explicit) {
        const newer = reconcile(reprice, explicit);
        if (!summary || !newer.startsWith('0 Spiele aktualisiert.')) summary = newer;
      }
    } else if (reprice) summary = reconcile(true, explicit);
    // Keep result/schedule polling independent of local assignment and account commits.
    if (db.games.some(eligible)) refresh(db.games).catch(() => {});
    return summary;
  }
  return {load, historyIndex:current, prioritize, candidates, select, details, status, sync, review, label, linkGame, retry, retryButton};
})();
