globalThis.RefProOfficial = (() => {
  const cacheKey = './data/official-schedule-cache';
  const notice = 'Kein freigegebener aktueller Spielplan erreichbar. Die Zuordnung wird beim nächsten Abgleich erneut versucht.';
  let snapshot, cacheTask, fetchTask, nextRead = 0, lastRead = 0, message = '', serial = 0;
  let priorityTask, priorityKey = '', priorityAt = 0;
  let prepared, reviews = new Map();
  const fee = () => ({today:today(), quote:autoFee, locked:RefProAssignments.locked});
  const review = (game, row) => RefProSchedule.apply(game, row, central15, fee());
  const isComplete = RefProSchedule.complete;

  function current() {
    if (prepared?.revision === serial && prepared?.content === central15) return prepared.index;
    const central = central15?.schedule17 && RefProScheduleData.feed(central15.schedule17);
    const currentSnapshot = snapshot?.read > Date.now() - 7 * 86400_000 ? snapshot : null;
    const source = currentSnapshot ? {...currentSnapshot.data,
      coverage:currentSnapshot.stale ? null : currentSnapshot.data.coverage, officialRolling:!currentSnapshot.stale && currentSnapshot.data.officialRolling} : null;
    const index = RefProSchedule.index([central && {...central, officialRolling:false}, source]);
    prepared = {revision:serial, content:central15, index};
    return index;
  }

  async function cacheRead() {
    if (!cacheTask) cacheTask = (async () => {
      try {
        const cache = await caches.open('rp17-public-schedule-v1');
        const response = await cache.match(cacheKey);
        if (response) {
          const saved = await response.json();
          const data = RefProScheduleData.feed(saved.data);
          if (data && Number.isFinite(saved.read) && saved.read > Date.now() - 7 * 86400_000) {
            snapshot = {...saved, data};
            snapshot.stale = snapshot.stale || saved.next <= Date.now();
            nextRead = saved.policyVersion === 2 ? saved.next : 0;
            serial++;
          } else await cache.delete(cacheKey);
        }
        return cache;
      } catch { return null; }
    })();
    return cacheTask;
  }

  async function load(retry = false) {
    const cache = await cacheRead();
    if (fetchTask) return fetchTask;
    const now = Date.now();
    const retryAllowed = retry && now - lastRead >= 60_000;
    if (!RP17.active() || !navigator.onLine || now < nextRead && !retryAllowed) return;
    lastRead = now;
    fetchTask = (async () => {
      try {
        const value = await RefProAuth.service('deb/feed', undefined, 'GET', {schedule:true, etag:snapshot?.etag});
        const data = value.data ? RefProScheduleData.feed(value.data) : snapshot?.data;
        if (!data) throw Error('Der Spielplanfeed lieferte keine verwertbaren Daten.');
        nextRead = Date.now() + Math.max(300, value.refresh || 21_600) * 1000;
        snapshot = {data, etag:value.etag, read:value.stale ? snapshot?.read || Date.now() : Date.now(), next:nextRead, stale:value.stale, policyVersion:2};
        message = value.stale ? 'Der zuletzt gespeicherte Spielplan ist verfügbar. Der aktuelle Abruf wird später wiederholt.' : '';
        await cache?.put(cacheKey, new Response(JSON.stringify(snapshot))).catch(() => {});
      } catch (error) {
        nextRead = Date.now() + Math.max(300, error.retryAfter || 3600) * 1000;
        if (snapshot) snapshot.stale = true;
        message = error.message || notice;
      } finally { serial++; fetchTask = null; }
    })();
    return fetchTask;
  }

  function prioritize(games) {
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

  function candidates(game) {
    const answer = RefProSchedule.match(game, current(), central15);
    if (answer.state === 'matched' && db.games.some(row => row.id !== game.id &&
      (row.officialKey17 === answer.row.key || row.officialId15 === answer.row.id && !row.officialKey17))) {
      return {state:'duplicate', row:answer.row};
    }
    return answer;
  }

  function scheduleRows(rows) {
    return rows.map(game => ({game, answer:candidates(game)}));
  }

  function label(row) {
    const date = row.date?.split('-').reverse().join('.');
    return [row.home + ' – ' + row.away, [row.org, row.league, row.age, row.division, row.phase].filter(Boolean).join(' · '),
      [date,row.time].filter(Boolean).join(', '), row.venue || row.city, row.number && 'Nr. ' + row.number]
      .filter(Boolean).join(' · ');
  }

  function select(gameId, key) {
    const game = db.games.find(row => row.id === gameId);
    if (!game) return;
    const answer = candidates(game);
    const choice = answer.choices?.find(row => row.key === key);
    if (!choice) return;
    if (db.games.some(row => row.id !== gameId && (row.officialKey17 === key || row.officialId15 === choice.id && !row.officialKey17))) {
      alert('Dieses offizielle Spiel ist bereits einem anderen Eintrag zugeordnet.');
      return;
    }
    const before = db.games;
    db.games = before.map(row => row.id === gameId ? review(row, choice) : row);
    if (!save()) { db.games = before; return; }
    reviews.delete(gameId);
    editGame(gameId);
  }

  function status(game) {
    if (!game.officialId15 && !(game.calendarUid || game.uid || game.officialPending17) ||
        game.historyImport17 || ['Abgesagt','Abgelehnt'].includes(game.status)) return '';
    if (game.officialId15) {
      if (game.resultManual15) return 'Ergebnis manuell gepflegt';
      const checked = Date.parse(game.result15?.checked || '');
      const source = snapshot?.data.sourceStates?.find(row => row.url === game.deb16?.scheduleSource);
      const time = isComplete(game) ? checked : Math.max(checked || 0, (source?.resultsChecked ?? 0));
      const when = time > 0 ? new Intl.DateTimeFormat('de-DE',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Berlin'}).format(time) : '';
      const waiting = game.date <= today() && !isComplete(game);
      const state = waiting && (source?.resultError || message) ? 'Ergebnisabruf gestört' : waiting ? 'Ergebnis ausstehend' : 'Offiziell zugeordnet';
      return when ? state + ' · Geprüft am ' + when : state;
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
    const metadata = game.deb16 ?? {};
    const choices = reviews.get(game.id) ?? candidates(game).choices;
    const links = [[RefProScheduleData.url(metadata.scheduleSource, 'schedule'), 'Offizieller Spielplan']].filter(([url]) => url);
    if (!game.officialId15 && !game.calendarUid && !game.officialPending17 && !choices?.length) return '';
    return '<section class="rp17-navigation"><h3>Offizielle Spielzuordnung</h3>' +
      (game.officialId15 ? '<p>' + esc([metadata.org, game.officialLeague17, metadata.age, metadata.division, metadata.phase,
        metadata.number ? 'Spielnummer ' + metadata.number : ''].filter(Boolean).join(' · ')) + '</p>' + links.map(([url, name]) =>
        '<a class="btn secondary" target="_blank" rel="noopener noreferrer" href="' + esc(url) + '">' + name + '</a>').join(' ') :
        '<p>' + (choices?.length ? 'Wähle die passende Einteilung aus dem offiziellen Spielplan.' : esc(status(game) || 'Spielplanabruf ausstehend')) + '</p>' +
        (!choices?.length && message ? '<p class="muted">Der offizielle Abgleich wird später erneut versucht.</p>' : '')) +
      (choices ?? []).map(row => '<button type="button" class="secondary" onclick="RefProOfficial.select(' +
        esc(JSON.stringify(game.id)) + ',' + esc(JSON.stringify(row.key)) + ')">' + esc(label(row)) + '</button>').join('') + '</section>';
  }

  async function sync(reprice = false) {
    const before = db;
    const eligible = game => (game.officialId15 && ((!isComplete(game) || !game.resultManual15 &&
      !RefProScheduleData.url(game.result15?.source || game.deb16?.source, 'report')) && game.date <= today() || !game.deb16?.org)) ||
      !game.officialId15 && !game.historyImport17 && game.date && game.home && game.away;
    if (!before.games.some(eligible)) {
      const repriced = reprice ? RefProAssignments.reprice() : 0;
      return repriced ? repriced + ' Honorare aktualisiert.' : 'Keine offenen Ergebnisse zum Abgleich.';
    }
    await prioritize(before.games);
    await load(reprice);
    if (before !== db) return '';
    let changed = 0, pending = 0, ambiguous = 0;
    const originals = db.games;
    const claims = new Set(originals.flatMap(game => [game.officialKey17, game.officialId15 && 'deb-online.live:' + game.officialId15]).filter(Boolean));
    const updated = originals.map(game => {
      if (!eligible(game) || ['Abgesagt', 'Abgelehnt'].includes(game.status) && !game.officialId15) return game;
      const answer = candidates(game);
      if (answer.state === 'review') { reviews.set(game.id, answer.choices); if (answer.ambiguous) ambiguous++; }
      else reviews.delete(game.id);
      if (answer.state !== 'matched' || !game.officialId15 && claims.has(answer.row.key)) { pending++; return game; }
      claims.add(answer.row.key);
      const next = review(game, answer.row);
      if (!RefProData.equal(game, next)) { changed++; return next; }
      return game;
    });
    if (changed) {
      db.games = updated;
      if (!save()) { db.games = originals; return 'Die neuen Spielinformationen konnten nicht gespeichert werden.'; }
    }
    const repriced = reprice ? RefProAssignments.reprice() : 0;
    return changed + ' Spiele aktualisiert.' + (repriced ? ' ' + repriced + ' weitere Honorare neu berechnet.' : '') + (ambiguous ? ' ' + ambiguous + ' Zuordnungen zur Auswahl.' : '') +
      (pending ? ' ' + pending + ' Spielzuordnungen oder Ergebnisse warten auf Abgleich.' : '') +
      (pending && message ? ' Der Abruf wird später erneut versucht.' : '');
  }
  return {load, prioritize, due:() => Date.now() >= nextRead, candidates, select, details, status, sync, review, label};
})();
