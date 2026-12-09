globalThis.RefProOfficial = (() => {
  const cacheKey = './data/official-schedule-cache';
  const notice = 'Kein freigegebener aktueller Spielplan erreichbar. Die Zuordnung wird beim nächsten Abgleich erneut versucht.';
  let snapshot, cacheTask, fetchTask, nextRead = 0, message = '', serial = 0;
  let prepared, reviews = new Map();
  const fee = () => ({today:today(), quote:autoFee});
  const review = (game, row) => RefProSchedule.apply(game, row, central15, fee());
  const isComplete = RefProSchedule.complete;

  function current() {
    if (prepared?.revision === serial && prepared?.content === central15) return prepared.index;
    const central = central15?.schedule17 && RefProScheduleData.feed(central15.schedule17);
    const currentSnapshot = snapshot?.read > Date.now() - 7 * 86400_000 ? snapshot : null;
    const source = currentSnapshot ? {...currentSnapshot.data, coverage:currentSnapshot.stale ? null : currentSnapshot.data.coverage} : null;
    const index = RefProSchedule.index([central, source]);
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
            nextRead = saved.next;
            serial++;
          } else await cache.delete(cacheKey);
        }
        return cache;
      } catch { return null; }
    })();
    return cacheTask;
  }

  async function load() {
    const cache = await cacheRead();
    if (fetchTask) return fetchTask;
    if (!RP17.active() || !navigator.onLine || Date.now() < nextRead) return;
    fetchTask = (async () => {
      try {
        const value = await RefProAuth.service('deb/feed', undefined, 'GET', {schedule:true, etag:snapshot?.etag});
        const data = value.data ? RefProScheduleData.feed(value.data) : snapshot?.data;
        if (!data) throw Error('Der Spielplanfeed lieferte keine verwertbaren Daten.');
        nextRead = Date.now() + Math.max(900, value.refresh || 21_600) * 1000;
        snapshot = {data, etag:value.etag, read:value.stale ? snapshot?.read || Date.now() : Date.now(), next:nextRead, stale:value.stale};
        message = value.stale ? 'Der zuletzt gespeicherte Spielplan ist verfügbar. Der aktuelle Abruf wird später wiederholt.' : '';
        await cache?.put(cacheKey, new Response(JSON.stringify(snapshot))).catch(() => {});
      } catch (error) {
        nextRead = Date.now() + Math.max(900, error.retryAfter || 3600) * 1000;
        if (snapshot) snapshot.stale = true;
        message = error.message || notice;
      } finally { serial++; fetchTask = null; }
    })();
    return fetchTask;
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
    return [row.league, row.age, row.division, row.phase, row.time, row.venue || row.city, row.number && 'Nr. ' + row.number]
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

  function details(game) {
    const metadata = game.deb16 ?? {};
    const choices = reviews.get(game.id) ?? candidates(game).choices;
    const links = [[RefProScheduleData.url(metadata.source, 'report'), 'Offizieller Spielbericht'],
      [RefProScheduleData.url(metadata.scheduleSource, 'schedule'), 'Offizieller Spielplan']].filter(([url]) => url);
    if (!game.officialId15 && !game.calendarUid && !game.officialPending17 && !choices?.length) return '';
    return '<section class="rp17-navigation"><h3>Offizielle Spielzuordnung</h3>' +
      (game.officialId15 ? '<p>' + esc([metadata.org, game.officialLeague17, metadata.age, metadata.division, metadata.phase,
        metadata.number ? 'Spielnummer ' + metadata.number : ''].filter(Boolean).join(' · ')) + '</p>' + links.map(([url, name]) =>
        '<a class="btn secondary" target="_blank" rel="noopener noreferrer" href="' + esc(url) + '">' + name + '</a>').join(' ') :
        '<p>' + (choices?.length ? 'Wähle die passende Einteilung aus dem offiziellen Spielplan.' : 'Dieses Spiel wartet auf einen eindeutigen Spielplantreffer.') + '</p>') +
      (choices ?? []).map(row => '<button type="button" class="secondary" onclick="RefProOfficial.select(' +
        esc(JSON.stringify(game.id)) + ',' + esc(JSON.stringify(row.key)) + ')">' + esc(label(row)) + '</button>').join('') + feeFields(game) + '</section>';
  }

  function feeFields(game) {
    if (!game.officialLeague17 || game.date < today() || RefProFees.protectedFee(game)) return '';
    const assignment = inferAssignment(game);
    const missingRole = !assignment.role || assignment.role === 'Schiedsrichter' && Number(assignment.system) >= 3;
    const missingSystem = !assignment.system;
    if (!missingRole && !missingSystem) return '';
    return '<form onsubmit="RefProOfficial.saveAssignment(event,' + esc(JSON.stringify(game.id)) + ')">' +
      '<p>Für den regulären Honorarvorschlag fehlen Angaben zur Besetzung.</p>' +
      (missingRole ? '<label>Funktion<select name="role" required><option value="">Bitte wählen</option><option>Hauptschiedsrichter</option><option>Linienrichter</option><option>Schiedsrichter</option></select></label>' : '') +
      (missingSystem ? '<label>Schiedsrichtersystem<select name="system" required><option value="">Bitte wählen</option>' +
        [1,2,3,4].map(number => '<option value="' + number + '">' + number + 'er-System</option>').join('') + '</select></label>' : '') +
      '<button class="secondary">Reguläres Honorar vorschlagen</button></form>';
  }

  function saveAssignment(event, id) {
    event.preventDefault();
    const before = db.games;
    const game = before.find(row => row.id === id);
    if (!game || RefProFees.protectedFee(game) || game.date < today()) return;
    const fields = new FormData(event.currentTarget);
    const updated = {...game, role:fields.get('role') || game.role, system:fields.get('system') || game.system};
    const proposed = autoFee({...updated, tariff:''});
    db.games = before.map(row => row.id === id ? {...updated, ...(proposed.fee == null ? {} : proposed)} : row);
    if (!save()) { db.games = before; return; }
    if (proposed.fee == null) alert('Für diese Besetzung liegt kein eindeutiger bestätigter Satz vor. Prüfe Funktion und System oder trage das Honorar manuell ein.');
    editGame(id);
  }

  async function sync() {
    const before = db;
    const eligible = game => (game.officialId15 && (!isComplete(game) && game.date <= today() || !game.deb16?.org)) ||
      !game.officialId15 && game.date && game.home && game.away;
    if (!before.games.some(eligible)) return 'Keine offenen Ergebnisse zum Abgleich.';
    await load();
    if (before !== db) return '';
    let changed = 0, pending = 0, ambiguous = 0;
    const originals = db.games;
    const claims = new Set(originals.flatMap(game => [game.officialKey17, game.officialId15 && 'deb-online.live:' + game.officialId15]).filter(Boolean));
    const updated = originals.map(game => {
      if (!eligible(game) || ['Abgesagt', 'Abgelehnt'].includes(game.status) && !game.officialId15) return game;
      const answer = candidates(game);
      if (answer.state === 'review') { reviews.set(game.id, answer.choices); ambiguous++; }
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
    return changed + ' Spiele aktualisiert.' + (ambiguous ? ' ' + ambiguous + ' Zuordnungen zur Auswahl.' : '') +
      (pending ? ' ' + pending + ' Spielzuordnungen oder Ergebnisse warten auf Abgleich.' : '') + (pending && message ? ' ' + message : '');
  }
  return {load, candidates, select, details, saveAssignment, sync, review, label};
})();
